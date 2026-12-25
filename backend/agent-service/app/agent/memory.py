"""
TASK-14: Persistent Short-Term Memory (STM), Context Compaction & RAM Fallback
(adapted from DAY17 Memory).

- Guests (`owner_id` None or `"guest:..."`): strictly In-Memory Rolling Window
  (K=3 turns, TTL=1h, LRU cap=1000) — zero PostgreSQL noise.
- Authenticated Users (`owner_id = "user:<uuid>"`):
  1. Hydrates session history & compacted summary from Core API PostgreSQL on RAM miss
     (survives container restarts & device switches).
  2. Automatically compacts older turns into a structured summary when turn count
     > `AGENT_COMPACT_MAX_TURNS` (default 6) OR estimated tokens > `AGENT_COMPACT_MAX_TOKENS`
     (default 3000), while preserving safety-critical PHI facts (`harvest_days_left`,
     `disease_code`, `location`, warned chemicals).
  3. Gracefully falls back to RAM cache if Core API is unreachable (never blocks chat).
"""

from __future__ import annotations

import logging
import os
import re
import threading
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.agent.harvest_text import HARVEST_WORDS, extract_harvest_days_from_text
from app.errors import ConversationDeletedError

logger = logging.getLogger("agent.memory")

_HARVEST_SUMMARY_RE = re.compile(
    r"(?<!\w)(\d+)\s*(ngày|ngay|tuần|tuan)(?!\w)[^.,;!?\n]{0,20}?(?<!\w)(?:" + HARVEST_WORDS + r")(?!\w)"
    r"|(?<!\w)(?:" + HARVEST_WORDS + r")(?!\w)[^.,;!?\n]{0,20}?(?<!\w)(\d+)\s*(ngày|ngay|tuần|tuan)(?!\w)",
    re.IGNORECASE,
)
_MEDICINE_SIGNAL_RE = re.compile(
    r"\b(ridomil|antracol|score|aliette|mancozeb|metalaxyl|propineb|azoxystrobin|trichoderma|bacillus|paraquat|chlorpyrifos|glyphosate|vôi bột)\b",
    re.IGNORECASE,
)


_VN_TZ = timezone(timedelta(hours=7))
_HARVEST_LINE_RE = re.compile(r"^(- Ràng buộc thu hoạch \(PHI\): còn )\d+( ngày thu hoạch)", re.MULTILINE)
_HARVEST_WHOLE_LINE_RE = re.compile(r"^- Ràng buộc thu hoạch \(PHI\):.*\n?", re.MULTILINE)
_COMPACTED_COUNT_RE = re.compile(r"^- Số lượt đã nén: (\d+)$", re.MULTILINE)


def _today_vn() -> date:
    return datetime.fromtimestamp(time.time(), _VN_TZ).date()


def _compacted_turn_count(summary: Optional[str]) -> int:
    match = _COMPACTED_COUNT_RE.search(summary or "")
    return int(match.group(1)) if match else 0


def is_persistent_memory_enabled() -> bool:
    raw = os.getenv("PERSISTENT_MEMORY_ENABLED", "true").strip().lower()
    return raw in ("1", "true", "yes", "on")


def compact_turn_threshold() -> int:
    try:
        return max(2, int(os.getenv("AGENT_COMPACT_MAX_TURNS", "6")))
    except ValueError:
        return 6


def compact_token_threshold() -> int:
    try:
        return max(200, int(os.getenv("AGENT_COMPACT_MAX_TOKENS", "3000")))
    except ValueError:
        return 3000


def keep_recent_turns_count() -> int:
    try:
        return max(1, int(os.getenv("AGENT_KEEP_RECENT_TURNS", "3")))
    except ValueError:
        return 3


def estimate_tokens(text: str) -> int:
    """Fast Vietnamese-aware token estimate (~3.2 chars/token)."""
    if not text:
        return 0
    return max(1, int(len(text) / 3.2))


def extract_user_id_from_owner(owner_id: Optional[str]) -> Optional[str]:
    """Return authenticated user UUID string if owner_id is 'user:<id>', else None (Guest)."""
    if not owner_id or not owner_id.startswith("user:"):
        return None
    uid = owner_id[5:].strip()
    return uid if uid else None


# Các khoảng ở màn khám lá (web: harvestRule.ts) gửi lên bằng cận dưới: "1–2 tuần" là 7. Giá trị: số ngày lớn nhất của khoảng.
_HARVEST_RANGE_END = {0: 7, 7: 14, 14: 28, 30: 3650}


def refines_harvest_range(known_days: Optional[int], said_days: Optional[int]) -> bool:
    """
    Đang biết một khoảng ("1–2 tuần", gửi lên là 7) mà người dùng nói rõ số ngày nằm trong khoảng đó ("10 ngày nữa hái"):
    hai điều không trái nhau, tính theo số người dùng nói. Ngoài khoảng thì vẫn lấy số nhỏ hơn.
    """
    if known_days is None or said_days is None or known_days not in _HARVEST_RANGE_END:
        return False
    return known_days < said_days <= _HARVEST_RANGE_END[known_days]


def _extract_min_harvest_days_from_text(text: str) -> Optional[int]:
    candidates: List[int] = []
    for m in _HARVEST_SUMMARY_RE.finditer(text or ""):
        num_str = m.group(1) or m.group(3)
        unit = (m.group(2) or m.group(4) or "").lower()
        if num_str and num_str.isdigit():
            val = int(num_str)
            candidates.append(val * 7 if unit in ("tuần", "tuan") else val)
    return min(candidates) if candidates else None


@dataclass
class ConversationTurn:
    user_message: str
    agent_response: str
    timestamp: float = field(default_factory=time.time)


def compact_turns_to_summary(
    existing_summary: Optional[str],
    turns_to_compact: List[ConversationTurn],
    harvest_days_left: Optional[int] = None,
    disease_code: Optional[str] = None,
    location: Optional[str] = None,
    harvest_unknown: bool = False,
) -> Tuple[str, Optional[int]]:
    """
    Deterministic Context Compaction (DAY17) designed specifically for agricultural safety:
    - Guarantees `harvest_days_left` (conservative minimum across explicit value & text) is NEVER lost.
    - Preserves `disease_code`, `location`, mentioned medicines / PHI warnings, and concise turn digests.
    Returns `(new_summary, resolved_min_harvest_days)`.
    """
    min_harvest: Optional[int] = harvest_days_left
    if existing_summary:
        prev_days = _extract_min_harvest_days_from_text(existing_summary)
        if prev_days is not None:
            min_harvest = prev_days if min_harvest is None else min(min_harvest, prev_days)

    medicines_seen: List[str] = []
    phi_warning_seen = bool(existing_summary and ("PHI" in existing_summary or "NGUY CƠ TỒN DƯ" in existing_summary))
    digests: List[str] = []

    for idx, turn in enumerate(turns_to_compact, start=1):
        combined = f"{turn.user_message}\n{turn.agent_response}"
        found_days = _extract_min_harvest_days_from_text(turn.user_message)
        if found_days is not None:
            min_harvest = found_days if min_harvest is None else min(min_harvest, found_days)

        if "NGUY CƠ TỒN DƯ" in turn.agent_response or "PHI" in turn.agent_response:
            phi_warning_seen = True

        for med_match in _MEDICINE_SIGNAL_RE.findall(combined):
            med_norm = med_match.strip()
            if med_norm.lower() not in {m.lower() for m in medicines_seen}:
                medicines_seen.append(med_norm)

        u_short = " ".join(turn.user_message.split())[:110]
        a_short = " ".join(turn.agent_response.split())[:130]
        digests.append(f"- Lượt cũ {idx}: Hỏi '{u_short}' -> Đáp '{a_short}'")

    if harvest_unknown:
        # Người dùng đã nói chưa biết ngày hái: số ngày nói ở các lượt cũ hơn không còn đúng
        min_harvest = None

    # Ghi số lượt đã nén ngay đầu để không bị cắt ở giới hạn độ dài; dùng khi nạp lại để khỏi lặp lượt
    compacted_count = _compacted_turn_count(existing_summary) + len(turns_to_compact)
    lines: List[str] = ["[TÓM TẮT NGỮ CẢNH ĐÃ NÉN]", f"- Số lượt đã nén: {compacted_count}"]
    if disease_code:
        lines.append(f"- Mã bệnh đang theo dõi: {disease_code}")
    if location:
        lines.append(f"- Địa phương vườn: {location}")
    if min_harvest is not None:
        lines.append(f"- Ràng buộc thu hoạch (PHI): còn {min_harvest} ngày thu hoạch (bảo toàn mức bảo thủ nhất).")
    if medicines_seen:
        lines.append(f"- Thuốc/chế phẩm đã nhắc: {', '.join(medicines_seen[:8])}")
    if phi_warning_seen:
        lines.append("- Lưu ý an toàn: Đã kích hoạt cảnh báo thời gian cách ly PHI trước đó.")

    # Preserve previous non-header digest bullets if any (bounded to avoid unbounded growth)
    prev_bullets: List[str] = []
    if existing_summary:
        for raw_line in existing_summary.splitlines():
            stripped = raw_line.strip()
            if stripped.startswith("- Lượt cũ"):
                prev_bullets.append(stripped)

    all_bullets = (prev_bullets + digests)[-6:]
    lines.extend(all_bullets)
    return "\n".join(lines)[:1400], min_harvest


class InactivitySession:
    def __init__(
        self,
        conversation_id: str,
        max_turns: int = 3,
        ttl_seconds: int = 3600,
        owner_id: Optional[str] = None,
    ):
        self.conversation_id = conversation_id
        self.max_turns = max_turns
        self.ttl_seconds = ttl_seconds
        self.owner_id = owner_id
        self.turns: List[ConversationTurn] = []
        self.summary: Optional[str] = None
        self.disease_code: Optional[str] = None
        self.location: Optional[str] = None
        self._harvest_date: Optional[date] = None
        self.hydrated_from_db: bool = False
        self.last_accessed_at = time.time()

    @property
    def harvest_days_left(self) -> Optional[int]:
        """Lưu NGÀY thu hoạch rồi tính lại số ngày, để "còn 20 ngày" tự giảm theo thời gian."""
        if self._harvest_date is None:
            return None
        return max(0, (self._harvest_date - _today_vn()).days)

    @harvest_days_left.setter
    def harvest_days_left(self, days: Optional[int]) -> None:
        self._harvest_date = None if days is None else _today_vn() + timedelta(days=max(0, min(int(days), 3650)))

    def current_summary(self) -> Optional[str]:
        """Bản tóm tắt với số ngày thu hoạch của hôm nay."""
        days = self.harvest_days_left
        if not self.summary or days is None:
            return self.summary
        return _HARVEST_LINE_RE.sub(rf"\g<1>{days}\g<2>", self.summary)

    def add_turn(self, user_message: str, agent_response: str) -> None:
        self.turns.append(ConversationTurn(user_message=user_message, agent_response=agent_response))
        if len(self.turns) > self.max_turns:
            self.turns = self.turns[-self.max_turns:]
        self.last_accessed_at = time.time()

    def estimated_tokens(self) -> int:
        total = estimate_tokens(self.summary or "")
        for t in self.turns:
            total += estimate_tokens(t.user_message) + estimate_tokens(t.agent_response)
        return total

    def get_turns(self) -> List[ConversationTurn]:
        self.last_accessed_at = time.time()
        return list(self.turns)

    def is_expired(self) -> bool:
        return (time.time() - self.last_accessed_at) > self.ttl_seconds


class ShortTermMemory:
    """
    Bộ nhớ hội thoại đa tầng (TASK-14):
    - Khách vãng lai (Guest): In-Memory STM (Rolling Window K=3, TTL=1h, LRU max_sessions=1000).
    - Nông dân đã đăng nhập (`user:<uuid>`): đồng bộ Persistent STM với Core API PostgreSQL,
      tự động nén ngữ cảnh (Context Compaction) khi vượt ngưỡng lượt/token, fallback RAM nếu Core API lỗi.
    """

    def __init__(
        self,
        max_turns: int = 3,
        ttl_seconds: int = 3600,
        max_sessions: int = 1000,
        core_client_factory: Optional[Any] = None,
    ):
        self._max_turns = max_turns
        self._ttl_seconds = ttl_seconds
        self._max_sessions = max_sessions
        self._sessions: Dict[str, InactivitySession] = {}
        self._stale_harvest: Dict[tuple, date] = {}
        self._harvest_unknown: Dict[tuple, bool] = {}
        self._lock = threading.Lock()
        self._core_client_factory = core_client_factory

    def _get_core_client(self):
        if self._core_client_factory is not None:
            return self._core_client_factory()
        from app.mcp.client import CoreApiClient

        return CoreApiClient()

    def register_session(self, conversation_id: str, owner_id: str) -> bool:
        if not conversation_id or not owner_id:
            return False
        with self._lock:
            self._cleanup_expired_locked()
            if conversation_id in self._sessions:
                if self._sessions[conversation_id].owner_id is None:
                    self._sessions[conversation_id].owner_id = owner_id
                    return True
                return False

            if len(self._sessions) >= self._max_sessions:
                oldest_cid = min(self._sessions.keys(), key=lambda cid: self._sessions[cid].last_accessed_at)
                del self._sessions[oldest_cid]

            self._sessions[conversation_id] = InactivitySession(
                conversation_id=conversation_id,
                max_turns=self._max_turns,
                ttl_seconds=self._ttl_seconds,
                owner_id=owner_id,
            )
            return True

    def get_owner(self, conversation_id: str) -> Optional[str]:
        if not conversation_id:
            return None
        with self._lock:
            self._cleanup_expired_locked()
            session = self._sessions.get(conversation_id)
            return session.owner_id if session else None

    def get_owner_persistent(
        self,
        conversation_id: str,
        requester_user_id: Optional[str] = None,
    ) -> Optional[str]:
        """
        Kiểm tra chủ sở hữu cả trong RAM lẫn PostgreSQL (chống IDOR sau khi restart container).
        - Khách cũng được kiểm tra với Core để không chiếm mã phiên của user sau khi restart.
        - RAM ghi chủ khác nhưng Core xác nhận phiên thuộc người gọi -> tin Core.
        Ném PermissionError nếu phiên thuộc user khác, ConversationDeletedError nếu phiên đã bị xóa.
        """
        ram_owner = self.get_owner(conversation_id)
        if ram_owner is not None and (not requester_user_id or ram_owner == f"user:{requester_user_id}"):
            return ram_owner

        if not conversation_id or not is_persistent_memory_enabled():
            return ram_owner

        try:
            data = self._get_core_client().fetch_chat_session(
                conversation_id=conversation_id,
                user_id=requester_user_id,
                recent_messages=20 if requester_user_id else 2,
            )
        except ConversationDeletedError:
            self.clear(conversation_id)
            raise
        except PermissionError:
            raise
        except Exception as exc:
            logger.warning(f"[Memory] Core API owner check failed (fallback RAM): {type(exc).__name__}")
            return ram_owner

        if data and data.get("user_id"):
            owner_key = f"user:{data['user_id']}"
            if requester_user_id and owner_key == f"user:{requester_user_id}":
                self._hydrate_session_from_payload(conversation_id, owner_key, data)
            return owner_key
        return ram_owner

    def _hydrate_session_from_payload(
        self,
        conversation_id: str,
        owner_id: str,
        payload: Dict[str, Any],
    ) -> InactivitySession:
        raw_messages = payload.get("messages") or []
        turns: List[ConversationTurn] = []
        pending_user: Optional[str] = None
        for m in raw_messages:
            role = str(m.get("role", "")).lower()
            content = str(m.get("content", ""))
            if role == "user":
                pending_user = content
            elif role == "assistant" and pending_user is not None:
                turns.append(ConversationTurn(user_message=pending_user, agent_response=content))
                pending_user = None

        with self._lock:
            self._cleanup_expired_locked()
            if len(self._sessions) >= self._max_sessions and conversation_id not in self._sessions:
                oldest_cid = min(self._sessions.keys(), key=lambda cid: self._sessions[cid].last_accessed_at)
                del self._sessions[oldest_cid]

            session = self._sessions.get(conversation_id)
            # Phiên RAM của chủ khác (vd khách đăng ký trước) phải bị thay, không được trộn nội dung
            if session is None or session.owner_id not in (None, owner_id):
                session = InactivitySession(
                    conversation_id=conversation_id,
                    max_turns=max(self._max_turns, compact_turn_threshold() + 2),
                    ttl_seconds=self._ttl_seconds,
                    owner_id=owner_id,
                )
                self._sessions[conversation_id] = session

            session.owner_id = owner_id
            session.summary = payload.get("summary")
            session.disease_code = payload.get("disease_code")
            session.location = payload.get("location")
            if payload.get("harvest_days_left") is not None:
                session.harvest_days_left = int(payload["harvest_days_left"])
            keep = max(keep_recent_turns_count(), compact_turn_threshold())
            compacted_count = _compacted_turn_count(session.summary)
            turn_count = payload.get("turn_count")
            if compacted_count and isinstance(turn_count, int):
                # Lượt đã nằm trong tóm tắt thì không nạp nguyên văn lần nữa
                remaining = turn_count - compacted_count
                keep = min(keep, remaining) if remaining > 0 else keep_recent_turns_count()
            session.turns = turns[-keep:]
            session.hydrated_from_db = True
            session.last_accessed_at = time.time()
            return session

    def forget_harvest(self, conversation_id: str, owner_id: Optional[str], sent_days: Optional[int]) -> None:
        """Người dùng nói chưa biết ngày hái: bỏ ngày đang nhớ, và bỏ luôn con số cũ mà web còn gửi kèm ở các câu sau."""
        with self._lock:
            session = self._sessions.get(conversation_id)
            if session is not None and session.owner_id in (None, owner_id):
                session.harvest_days_left = None
                if session.summary:
                    session.summary = _HARVEST_WHOLE_LINE_RE.sub("", session.summary)
            key = (conversation_id, owner_id or "")
            self._harvest_unknown[key] = True
            if sent_days is not None:
                self._stale_harvest[key] = _today_vn() + timedelta(days=int(sent_days))
            for kept in (self._stale_harvest, self._harvest_unknown):
                while len(kept) > self._max_sessions:
                    kept.pop(next(iter(kept)))

    def harvest_known_again(self, conversation_id: str, owner_id: Optional[str]) -> None:
        with self._lock:
            self._harvest_unknown.pop((conversation_id, owner_id or ""), None)

    def said_harvest_unknown(self, conversation_id: str, owner_id: Optional[str]) -> bool:
        """Đã nói chưa biết ngày hái mà từ đó chưa báo ngày nào."""
        with self._lock:
            return self._harvest_unknown.get((conversation_id, owner_id or ""), False)

    def is_stale_harvest(self, conversation_id: str, owner_id: Optional[str], sent_days: int) -> bool:
        with self._lock:
            stale = self._stale_harvest.get((conversation_id, owner_id or ""))
        return stale is not None and stale == _today_vn() + timedelta(days=int(sent_days))

    def get_session_context(
        self,
        conversation_id: str,
        owner_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Trả về đầy đủ ngữ cảnh phiên hội thoại cho ReActAgent:
        `history`, `summary`, `harvest_days_left`, `disease_code`, `location`, `hydrated_from_db`.
        Nếu phiên của user đăng nhập chưa có trong RAM -> tự nạp từ PostgreSQL qua Core API.
        """
        empty: Dict[str, Any] = {
            "history": [],
            "summary": None,
            "harvest_days_left": None,
            "disease_code": None,
            "location": None,
            "hydrated_from_db": False,
        }
        if not conversation_id:
            return empty

        user_id = extract_user_id_from_owner(owner_id)
        needs_hydrate = False
        with self._lock:
            self._cleanup_expired_locked()
            session = self._sessions.get(conversation_id)
            if session is None or (user_id and not session.turns and not session.summary and not session.hydrated_from_db):
                needs_hydrate = bool(user_id and is_persistent_memory_enabled())

        if needs_hydrate and user_id:
            try:
                data = self._get_core_client().fetch_chat_session(
                    conversation_id=conversation_id,
                    user_id=user_id,
                )
                if data:
                    self._hydrate_session_from_payload(conversation_id, owner_id or f"user:{user_id}", data)
            except ConversationDeletedError:
                self.clear(conversation_id)
                return empty
            except PermissionError:
                # Admin mở phiên của người khác: vẫn hỏi được nhưng không đọc nội dung của chủ phiên
                logger.warning(f"[Memory] Session '{conversation_id}' belongs to another user; using empty context.")
                return empty
            except Exception as exc:
                logger.warning(f"[Memory] Could not hydrate persistent session '{conversation_id}' (fallback RAM): {type(exc).__name__}")

        with self._lock:
            session = self._sessions.get(conversation_id)
            if not session or (owner_id and session.owner_id not in (None, owner_id)):
                return empty
            history: List[Dict[str, str]] = []
            for t in session.get_turns():
                history.append({"role": "user", "content": t.user_message})
                history.append({"role": "assistant", "content": t.agent_response})
            return {
                "history": history,
                "summary": session.current_summary(),
                "harvest_days_left": session.harvest_days_left,
                "disease_code": session.disease_code,
                "location": session.location,
                "hydrated_from_db": session.hydrated_from_db,
            }

    def add_turn(
        self,
        conversation_id: str,
        user_message: str,
        agent_response: str,
        owner_id: Optional[str] = None,
    ) -> None:
        """Ghi lượt vào In-Memory STM (giữ nguyên tương thích tuyệt đối cho Guest & unit tests TASK-07)."""
        if not conversation_id:
            return
        with self._lock:
            self._cleanup_expired_locked()

            if len(self._sessions) >= self._max_sessions and conversation_id not in self._sessions:
                oldest_cid = min(self._sessions.keys(), key=lambda cid: self._sessions[cid].last_accessed_at)
                del self._sessions[oldest_cid]

            if conversation_id not in self._sessions:
                self._sessions[conversation_id] = InactivitySession(
                    conversation_id=conversation_id,
                    max_turns=self._max_turns,
                    ttl_seconds=self._ttl_seconds,
                    owner_id=owner_id,
                )
            elif owner_id and self._sessions[conversation_id].owner_id is None:
                self._sessions[conversation_id].owner_id = owner_id

            self._sessions[conversation_id].add_turn(user_message, agent_response)

    def record_turn(
        self,
        conversation_id: str,
        user_message: str,
        agent_response: str,
        owner_id: Optional[str] = None,
        disease_code: Optional[str] = None,
        location: Optional[str] = None,
        harvest_days_left: Optional[int] = None,
        assistant_metadata: Optional[Dict[str, Any]] = None,
        separate_lot: bool = False,
    ) -> Dict[str, Any]:
        """
        Ghi nhận 1 lượt hội thoại đầy đủ (TASK-14):
        1. Cập nhật RAM + theo dõi `harvest_days_left` bảo thủ.
        2. Tự động kích hoạt Context Compaction nếu vượt ngưỡng lượt/token.
        3. Đồng bộ bền vững sang PostgreSQL qua Core API nếu là user đã đăng nhập
           (fallback RAM mượt mà khi Core API gặp sự cố).
        """
        if not conversation_id:
            return {"compacted": False, "persisted": False}

        user_id = extract_user_id_from_owner(owner_id)
        compacted = False
        summary_to_save: Optional[str] = None
        resolved_harvest: Optional[int] = harvest_days_left
        resolved_disease: Optional[str] = disease_code
        resolved_location: Optional[str] = location

        max_turns_before_compact = compact_turn_threshold()
        max_tokens_before_compact = compact_token_threshold()
        keep_recent = keep_recent_turns_count()

        with self._lock:
            self._cleanup_expired_locked()
            if len(self._sessions) >= self._max_sessions and conversation_id not in self._sessions:
                oldest_cid = min(self._sessions.keys(), key=lambda cid: self._sessions[cid].last_accessed_at)
                del self._sessions[oldest_cid]

            session = self._sessions.get(conversation_id)
            if session is not None and owner_id and session.owner_id not in (None, owner_id):
                logger.warning(f"[Memory] Skip recording turn: session '{conversation_id}' belongs to another owner.")
                return {"compacted": False, "persisted": False, "summary": None, "harvest_days_left": harvest_days_left}
            if session is None:
                session = InactivitySession(
                    conversation_id=conversation_id,
                    max_turns=max(self._max_turns, max_turns_before_compact + 2),
                    ttl_seconds=self._ttl_seconds,
                    owner_id=owner_id,
                )
                self._sessions[conversation_id] = session
            elif owner_id and session.owner_id is None:
                session.owner_id = owner_id

            # Cập nhật ngữ cảnh bảo thủ (luôn giữ ngày thu hoạch nhỏ nhất để không mất ràng buộc PHI)
            # B2: dùng cùng bộ đọc với lượt chat (hiểu cả "1 tháng nữa", câu không dấu, "đầu tháng sau")
            # UAT Gemini P0-4: lượt hỏi về lô khác không được kéo ngày thu hoạch của cả cuộc trò chuyện xuống
            # (cũng không đẩy lên): giữ nguyên số ngày của lô đang theo dõi
            text_days = None if separate_lot else extract_harvest_days_from_text(user_message)
            for candidate in (() if separate_lot else (harvest_days_left, text_days)):
                if candidate is not None:
                    if (
                        session.harvest_days_left is None
                        or candidate < session.harvest_days_left
                        # "1–2 tuần" lưu là 7; người dùng nói rõ "10 ngày nữa" (và lượt này đã tính theo 10) thì giữ 10
                        or refines_harvest_range(session.harvest_days_left, candidate) and candidate == harvest_days_left
                    ):
                        session.harvest_days_left = candidate
            if disease_code:
                session.disease_code = disease_code
            if location:
                session.location = location

            # Cho phép tích lũy đủ lượt tới ngưỡng Compaction trước khi cắt
            session.turns.append(ConversationTurn(user_message=user_message, agent_response=agent_response))
            session.last_accessed_at = time.time()

            should_compact = (
                len(session.turns) > max_turns_before_compact
                or (len(session.turns) > keep_recent and session.estimated_tokens() > max_tokens_before_compact)
            )
            if should_compact:
                older_turns = session.turns[:-keep_recent]
                recent_turns = session.turns[-keep_recent:]
                new_summary, compacted_harvest = compact_turns_to_summary(
                    existing_summary=session.summary,
                    turns_to_compact=older_turns,
                    harvest_days_left=session.harvest_days_left,
                    disease_code=session.disease_code,
                    location=session.location,
                    harvest_unknown=self._harvest_unknown.get((conversation_id, owner_id or ""), False),
                )
                session.summary = new_summary
                session.harvest_days_left = compacted_harvest
                session.turns = recent_turns
                compacted = True
                logger.info(
                    f"[Memory] Context Compaction triggered for '{conversation_id}': "
                    f"folded {len(older_turns)} older turn(s), kept {len(recent_turns)} recent, "
                    f"harvest_days_left={session.harvest_days_left}."
                )
            elif not user_id and len(session.turns) > self._max_turns:
                # Guest giữ rolling window nhẹ trong RAM
                session.turns = session.turns[-self._max_turns:]

            summary_to_save = session.current_summary()
            resolved_harvest = session.harvest_days_left
            resolved_disease = session.disease_code
            resolved_location = session.location

        persisted = False
        if user_id and is_persistent_memory_enabled():
            try:
                self._get_core_client().append_chat_turn(
                    conversation_id=conversation_id,
                    user_id=user_id,
                    user_message=user_message,
                    agent_response=agent_response,
                    summary=summary_to_save,
                    disease_code=resolved_disease,
                    location=resolved_location,
                    harvest_days_left=resolved_harvest,
                    assistant_metadata=assistant_metadata,
                )
                persisted = True
            except (ConversationDeletedError, PermissionError) as exc:
                # Phiên đã xóa hoặc của người khác: bỏ luôn bản RAM để nội dung không bị ghi lại về sau
                self.clear(conversation_id)
                logger.warning(f"[Memory] Core API rejected turn for '{conversation_id}': {type(exc).__name__}")
            except Exception as exc:
                logger.warning(
                    f"[Memory] Failed to persist chat turn for '{conversation_id}' to Core API (kept in RAM): {type(exc).__name__}"
                )

        return {
            "compacted": compacted,
            "persisted": persisted,
            "summary": summary_to_save,
            "harvest_days_left": resolved_harvest,
        }

    def get_history(self, conversation_id: str) -> List[Dict[str, str]]:
        if not conversation_id:
            return []
        with self._lock:
            self._cleanup_expired_locked()
            session = self._sessions.get(conversation_id)
            if not session:
                return []
            history = []
            for t in session.get_turns():
                history.append({"role": "user", "content": t.user_message})
                history.append({"role": "assistant", "content": t.agent_response})
            return history

    def clear(self, conversation_id: str) -> None:
        with self._lock:
            if conversation_id in self._sessions:
                del self._sessions[conversation_id]

    def _cleanup_expired_locked(self) -> None:
        now = time.time()
        expired_ids = [
            cid for cid, s in self._sessions.items()
            if (now - s.last_accessed_at) > self._ttl_seconds
        ]
        for cid in expired_ids:
            del self._sessions[cid]


# Singleton instance toàn cục của bộ nhớ STM/Persistent Memory
stm_memory = ShortTermMemory(max_turns=3, ttl_seconds=3600, max_sessions=1000)
