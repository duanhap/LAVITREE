"""
Unit & contract tests for TASK-14 Persistent STM, Context Compaction & Farmer LTM.
Follows conftest.py isolation (`TEST_ENV`) with zero network dependencies.
"""

from __future__ import annotations

import os
import sys
from typing import Any, Dict, List, Optional
from unittest.mock import patch

import pytest
from fastapi import HTTPException

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

TEST_ENV = {
    "PERSISTENT_MEMORY_ENABLED": "true",
    "AGENT_COMPACT_MAX_TURNS": "6",
    "AGENT_COMPACT_MAX_TOKENS": "3000",
    "AGENT_KEEP_RECENT_TURNS": "3",
}

from app.agent.auth import UserContext, validate_conversation_owner
from app.agent.guardrails import PHI_WARNING_TITLE
from app.agent.guardrails import answer_body
from app.agent.memory import (
    ConversationDeletedError,
    ShortTermMemory,
    compact_turns_to_summary,
    estimate_tokens,
    extract_user_id_from_owner,
    stm_memory,
)
from app.agent.react_agent import ReActAgent
from app.agent.resilience import circuit_breaker
from app.mcp.server import mcp_server
from app.mcp.tools import (
    get_authenticated_user_id,
    lookup_farmer_history,
    reset_authenticated_user_id,
    set_authenticated_user_id,
)
from app.observability.prompt_registry import PromptRegistry


class FakeCoreMemoryBackend:
    """In-memory fake simulating Core API ChatHistoryController internal endpoints."""

    def __init__(self, fail_mode: bool = False):
        self.fail_mode = fail_mode
        self.sessions: Dict[str, Dict[str, Any]] = {}
        self.diagnoses_by_user: Dict[str, List[Dict[str, Any]]] = {}
        self.profiles_by_user: Dict[str, Dict[str, Any]] = {}
        self.append_calls: int = 0
        self.fetch_calls: int = 0

    def fetch_chat_session(
        self,
        conversation_id: str,
        user_id: Optional[str] = None,
        recent_messages: int = 20,
    ) -> Optional[Dict[str, Any]]:
        self.fetch_calls += 1
        if self.fail_mode:
            raise ConnectionError("Simulated Core API outage")
        sess = self.sessions.get(conversation_id)
        if not sess:
            return None
        if user_id and sess["user_id"] != user_id:
            raise PermissionError("Conversation belongs to another user.")
        return {
            **sess,
            "messages": list(sess["messages"][-recent_messages:]),
        }

    def append_chat_turn(
        self,
        conversation_id: str,
        user_id: str,
        user_message: str,
        agent_response: str,
        title: Optional[str] = None,
        summary: Optional[str] = None,
        disease_code: Optional[str] = None,
        location: Optional[str] = None,
        harvest_days_left: Optional[int] = None,
        assistant_metadata: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        self.append_calls += 1
        if self.fail_mode:
            raise ConnectionError("Simulated Core API outage")
        existing = self.sessions.get(conversation_id)
        if existing and existing["user_id"] != user_id:
            raise PermissionError("Cannot write to another user's session.")
        if not existing:
            existing = {
                "conversation_id": conversation_id,
                "user_id": user_id,
                "title": title or user_message[:60],
                "summary": summary,
                "disease_code": disease_code,
                "location": location,
                "harvest_days_left": harvest_days_left,
                "turn_count": 0,
                "messages": [],
            }
            self.sessions[conversation_id] = existing
        else:
            if summary is not None:
                existing["summary"] = summary
            if disease_code:
                existing["disease_code"] = disease_code
            if location:
                existing["location"] = location
            if harvest_days_left is not None:
                existing["harvest_days_left"] = harvest_days_left

        existing["messages"].append({"role": "user", "content": user_message})
        existing["messages"].append({"role": "assistant", "content": agent_response, "metadata": assistant_metadata})
        existing["turn_count"] += 1
        return {"conversation_id": conversation_id, "turn_count": existing["turn_count"], "has_summary": bool(existing["summary"])}

    def fetch_farmer_diagnosis_history(self, user_id: str, limit: int = 5) -> List[Dict[str, Any]]:
        if self.fail_mode:
            raise ConnectionError("Simulated Core API outage")
        return list(self.diagnoses_by_user.get(user_id, []))[:limit]

    def fetch_farmer_profile(self, user_id: str) -> Optional[Dict[str, Any]]:
        if self.fail_mode:
            raise ConnectionError("Simulated Core API outage")
        return self.profiles_by_user.get(user_id)


class TestPersistentMemoryAndCompaction:
    def test_guest_stays_in_ram_and_never_writes_db(self):
        fake_db = FakeCoreMemoryBackend()
        mem = ShortTermMemory(max_turns=3, core_client_factory=lambda: fake_db)

        for i in range(4):
            res = mem.record_turn(
                conversation_id="conv-guest-1",
                user_message=f"Câu hỏi khách {i}",
                agent_response=f"Trả lời khách {i}",
                owner_id="guest:127.0.0.1",
            )
            assert res["persisted"] is False

        assert fake_db.append_calls == 0
        assert len(mem.get_history("conv-guest-1")) == 6  # Rolling window K=3

    def test_authenticated_user_persists_and_hydrates_after_restart(self):
        fake_db = FakeCoreMemoryBackend()
        mem_before_restart = ShortTermMemory(max_turns=3, core_client_factory=lambda: fake_db)
        user_a = "11111111-1111-1111-1111-111111111111"

        for i in range(1, 5):
            res = mem_before_restart.record_turn(
                conversation_id="conv-user-a-1",
                user_message=f"Lượt {i}: Cà chua bị mốc sương ở Đà Lạt",
                agent_response=f"Phản hồi {i}: Nên tỉa lá bệnh.",
                owner_id=f"user:{user_a}",
                disease_code="Tomato___Late_blight",
                location="Đà Lạt",
                harvest_days_left=15,
            )
            assert res["persisted"] is True
        assert fake_db.append_calls == 4

        # Simulate container restart (fresh ShortTermMemory instance with empty RAM)
        mem_after_restart = ShortTermMemory(max_turns=3, core_client_factory=lambda: fake_db)
        ctx = mem_after_restart.get_session_context("conv-user-a-1", owner_id=f"user:{user_a}")
        assert ctx["hydrated_from_db"] is True
        assert len(ctx["history"]) == 8  # 4 turns * 2 messages
        assert ctx["disease_code"] == "Tomato___Late_blight"
        assert ctx["location"] == "Đà Lạt"
        assert ctx["harvest_days_left"] == 15

    def test_context_compaction_triggers_over_6_turns_and_preserves_phi_harvest_days(self):
        fake_db = FakeCoreMemoryBackend()
        mem = ShortTermMemory(max_turns=3, core_client_factory=lambda: fake_db)
        user_a = "22222222-2222-2222-2222-222222222222"
        conv_id = "conv-long-phi"

        # Turn 1 declares harvest_days_left = 2 (near harvest!)
        mem.record_turn(
            conv_id,
            "Cà chua bị mốc sương, còn 2 ngày nữa là thu hoạch rồi.",
            "Còn 2 ngày thu hoạch nên không phun hóa học, chỉ tỉa lá hoặc dùng Trichoderma.",
            owner_id=f"user:{user_a}",
            disease_code="Tomato___Late_blight",
            location="Hà Nam",
            harvest_days_left=2,
        )

        # Turns 2..7 do NOT repeat harvest_days_left
        compacted_triggered = False
        for i in range(2, 8):
            res = mem.record_turn(
                conv_id,
                f"Câu hỏi tiếp theo lượt {i} về tỉa lá và tưới nước?",
                f"Hướng dẫn canh tác lượt {i}: giữ luống thoát nước tốt.",
                owner_id=f"user:{user_a}",
                harvest_days_left=None,
            )
            if res["compacted"]:
                compacted_triggered = True

        assert compacted_triggered is True
        ctx = mem.get_session_context(conv_id, owner_id=f"user:{user_a}")
        assert len(ctx["history"]) == 6  # Kept 3 recent turns verbatim
        assert ctx["summary"] is not None
        assert "[TÓM TẮT NGỮ CẢNH ĐÃ NÉN]" in ctx["summary"]
        assert "còn 2 ngày thu hoạch" in ctx["summary"]
        assert ctx["harvest_days_left"] == 2
        # Verify persisted summary in Core DB also retains harvest_days_left=2
        assert fake_db.sessions[conv_id]["harvest_days_left"] == 2
        assert "còn 2 ngày thu hoạch" in fake_db.sessions[conv_id]["summary"]

    def test_token_threshold_triggers_compaction(self, monkeypatch):
        monkeypatch.setenv("AGENT_COMPACT_MAX_TOKENS", "250")
        monkeypatch.setenv("AGENT_COMPACT_MAX_TURNS", "20")
        monkeypatch.setenv("AGENT_KEEP_RECENT_TURNS", "2")
        fake_db = FakeCoreMemoryBackend()
        mem = ShortTermMemory(max_turns=3, core_client_factory=lambda: fake_db)
        user_a = "33333333-3333-3333-3333-333333333333"

        long_text = "Mô tả chi tiết tình trạng lá cà chua bị đốm nâu vòng đồng tâm. " * 25
        assert estimate_tokens(long_text) > 250

        res = None
        for i in range(4):
            res = mem.record_turn(
                "conv-token-compact",
                f"Lượt {i}: {long_text}",
                f"Phản hồi {i}: {long_text}",
                owner_id=f"user:{user_a}",
            )
        assert res is not None and res["compacted"] is True
        assert len(mem.get_history("conv-token-compact")) == 4  # Kept 2 recent turns

    def test_core_outage_falls_back_gracefully_to_ram(self):
        fake_down_db = FakeCoreMemoryBackend(fail_mode=True)
        mem = ShortTermMemory(max_turns=3, core_client_factory=lambda: fake_down_db)
        user_a = "44444444-4444-4444-4444-444444444444"

        res = mem.record_turn(
            "conv-outage-1",
            "Vườn cà chua bị héo lá",
            "Nên kiểm tra độ ẩm đất và rễ cây.",
            owner_id=f"user:{user_a}",
        )
        assert res["persisted"] is False
        ctx = mem.get_session_context("conv-outage-1", owner_id=f"user:{user_a}")
        assert len(ctx["history"]) == 2

    def test_cross_restart_anti_idor_blocks_other_user(self):
        fake_db = FakeCoreMemoryBackend()
        user_a = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
        user_b = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
        fake_db.append_chat_turn(
            conversation_id="conv-secret-a",
            user_id=user_a,
            user_message="Bí mật vườn A",
            agent_response="Phác đồ riêng cho A",
        )

        # Wipe RAM and point global stm_memory's core client to fake_db
        stm_memory.clear("conv-secret-a")
        prev_factory = stm_memory._core_client_factory
        stm_memory._core_client_factory = lambda: fake_db
        try:
            ctx_b = UserContext(user_id=user_b, email="b@example.com", role="FARMER", is_guest=False, client_ip="1.1.1.1")
            with pytest.raises(HTTPException) as exc_info:
                validate_conversation_owner("conv-secret-a", ctx_b)
            assert exc_info.value.status_code == 403

            # Admin is still permitted for technical oversight
            ctx_admin = UserContext(user_id="admin-id", email="admin@lavitree.vn", role="ADMIN", is_guest=False, client_ip="1.1.1.1")
            validate_conversation_owner("conv-secret-a", ctx_admin)

            # Real owner A succeeds and hydrates RAM
            ctx_a = UserContext(user_id=user_a, email="a@example.com", role="FARMER", is_guest=False, client_ip="1.1.1.1")
            validate_conversation_owner("conv-secret-a", ctx_a)
            assert stm_memory.get_owner("conv-secret-a") == f"user:{user_a}"
        finally:
            stm_memory._core_client_factory = prev_factory
            stm_memory.clear("conv-secret-a")


class TestFarmerLtmToolAndReActIntegration:
    def test_lookup_farmer_history_schema_has_no_user_id_and_rejects_injection(self):
        tool_def = mcp_server.get_tool("lookup_farmer_history")
        assert tool_def is not None
        assert "user_id" not in tool_def.inputSchema.properties

        # Prompt injection trying to pass another user_id must be rejected with INVALID_INPUT
        resp = mcp_server.call_tool("lookup_farmer_history", {"user_id": "victim-user-id", "limit": 5})
        assert resp.is_error is True
        assert resp.error_code == "INVALID_INPUT"

    def test_lookup_farmer_history_guest_vs_authenticated_user(self):
        fake_db = FakeCoreMemoryBackend()
        user_a = "55555555-5555-5555-5555-555555555555"
        fake_db.diagnoses_by_user[user_a] = [
            {
                "diagnosis_id": "diag-001",
                "diagnosed_at": "2026-11-30T08:00:00Z",
                "class_code": "Tomato___Late_blight",
                "disease_name": "Bệnh mốc sương cà chua",
                "plant_name": "Cà chua",
                "confidence": 0.94,
                "is_uncertain": False,
                "recovery_status": "Đang theo dõi",
                "notes": "Vết bệnh ở lá gốc",
                "requires_expert": False,
            }
        ]
        fake_db.profiles_by_user[user_a] = {
            "exists": True,
            "default_location": "Đà Lạt",
            "primary_crops": ["Cà chua", "Khoai tây"],
            "is_vietgap": True,
            "is_organic": False,
            "farm_notes": "Nhà kính 1000m2",
        }

        # 1. Guest call -> is_authenticated=False, no Core API call
        tok_guest = set_authenticated_user_id(None)
        try:
            guest_res = lookup_farmer_history(limit=5, include_profile=True)
            assert guest_res["is_authenticated"] is False
            assert guest_res["total_diagnoses"] == 0
            assert guest_res["profile"] is None
        finally:
            reset_authenticated_user_id(tok_guest)

        # 2. Authenticated user A -> strictly returns user A's diagnoses & profile
        tok_user = set_authenticated_user_id(user_a)
        try:
            with patch("app.mcp.tools.CoreApiClient", return_value=fake_db):
                auth_res = lookup_farmer_history(limit=5, include_profile=True)
            assert auth_res["is_authenticated"] is True
            assert auth_res["total_diagnoses"] == 1
            assert auth_res["records"][0]["class_code"] == "Tomato___Late_blight"
            assert auth_res["profile"]["default_location"] == "Đà Lạt"
            assert auth_res["profile"]["is_vietgap"] is True
        finally:
            reset_authenticated_user_id(tok_user)
        assert get_authenticated_user_id() is None

    def test_react_agent_inherits_compacted_harvest_days_and_blocks_phi_violation(self):
        fake_db = FakeCoreMemoryBackend()
        user_a = "66666666-6666-6666-6666-666666666666"
        conv_id = "conv-react-compacted-phi"

        prev_factory = stm_memory._core_client_factory
        stm_memory._core_client_factory = lambda: fake_db
        circuit_breaker.reset()
        try:
            # Pre-seed a compacted persistent session with harvest_days_left = 2 in DB (RAM empty!)
            fake_db.sessions[conv_id] = {
                "conversation_id": conv_id,
                "user_id": user_a,
                "title": "Mốc sương cà chua",
                "summary": "[TÓM TẮT NGỮ CẢNH ĐÃ NÉN]\n- Ràng buộc thu hoạch (PHI): còn 2 ngày thu hoạch.",
                "disease_code": "Tomato___Late_blight",
                "location": "Đà Lạt",
                "harvest_days_left": 2,
                "turn_count": 7,
                "messages": [
                    {"role": "user", "content": "Cắt tỉa lá già xong rồi"},
                    {"role": "assistant", "content": "Rất tốt, tiếp tục giữ vườn thoáng."},
                ],
            }

            class _Part:
                def __init__(self, text):
                    self.function_call = None
                    self.text = text

            class _Resp:
                candidates = [type("C", (), {"content": type("Content", (), {"parts": [_Part("Bạn phun Ridomil Gold 50g/16L nhé!")]})()})()]

            agent = ReActAgent(max_iterations=3)
            with patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
                 patch("app.agent.react_agent.gemini_client.call_react_turn", return_value=_Resp()):
                # Turn 8 passes harvest_days_left=None -> must inherit 2 days from compacted persistent session!
                ans = agent.run(
                    message="Giờ tôi phun thuốc gì cho nhanh hết bệnh?",
                    conversation_id=conv_id,
                    disease_code=None,
                    harvest_days_left=None,
                    owner_id=f"user:{user_a}",
                )

            assert "Ridomil" not in answer_body(ans.final_answer)
            assert PHI_WARNING_TITLE in ans.final_answer
            assert ans.guardrail_triggered == "HARVEST_BEFORE_PHI_VIOLATION"
            assert get_authenticated_user_id() is None  # ContextVar cleaned up!
        finally:
            stm_memory._core_client_factory = prev_factory
            stm_memory.clear(conv_id)

    def test_prompt_registry_v1_2_unified_and_rollback_intact(self):
        reg = PromptRegistry()
        assert reg.active_version_id() == "v1.8"
        active_content = reg.get_active().content
        assert "lookup_farmer_history" in active_content
        assert "[TÓM TẮT NGỮ CẢNH ĐÃ NÉN]" in active_content
        assert "resolved_usage" in active_content
        assert "DISEASE" in active_content and "PLANT" in active_content
        assert "propose_care_plan_change" in active_content
        # Rollback về v1.2, v1.1 (TASK-32) và v1.0 (Baseline) đều nguyên vẹn
        reg.set_active("v1.2")
        assert reg.get_active().version == "v1.2"
        assert "lookup_farmer_history" in reg.get_active().content
        reg.set_active("v1.1")
        assert reg.get_active().version == "v1.1"
        assert "resolved_usage" in reg.get_active().content
        reg.set_active("v1.0")
        assert reg.get_active().version == "v1.0"
        assert extract_user_id_from_owner("user:abc-123") == "abc-123"
        assert extract_user_id_from_owner("guest:127.0.0.1") is None


class TestTask14Regressions:
    """Các lỗi phát hiện khi rà soát TASK-14 (nhớ sai, lộ phiên, ghi lại nội dung đã xóa)."""

    USER = "66666666-6666-6666-6666-666666666666"
    OWNER = f"user:{USER}"

    @pytest.fixture()
    def core(self, monkeypatch):
        fake = FakeCoreMemoryBackend()
        monkeypatch.setattr(stm_memory, "_core_client_factory", lambda: fake)
        stm_memory.clear("conv-reg")
        yield fake
        stm_memory.clear("conv-reg")

    @staticmethod
    def _ctx(user_id, role="FARMER"):
        return UserContext(
            user_id=user_id, email=None, role=role if user_id else "GUEST", is_guest=not user_id, client_ip="9.9.9.9"
        )

    def test_harvest_days_count_down_in_context_and_summary(self, monkeypatch):
        import app.agent.memory as memory_module

        mem = ShortTermMemory(max_turns=3, ttl_seconds=10**9, core_client_factory=FakeCoreMemoryBackend)
        for i in range(7):
            mem.record_turn("c", f"câu {i}", "ok", owner_id=self.OWNER, harvest_days_left=20 if i == 0 else None)
        real_time = memory_module.time.time
        monkeypatch.setattr(memory_module.time, "time", lambda: real_time() + 18 * 86400)
        ctx = mem.get_session_context("c", self.OWNER)
        assert ctx["harvest_days_left"] == 2
        assert "còn 2 ngày thu hoạch" in ctx["summary"]
        monkeypatch.setattr(memory_module.time, "time", lambda: real_time() + 40 * 86400)
        assert mem.get_session_context("c", self.OWNER)["harvest_days_left"] == 0

    def test_hydrate_does_not_repeat_compacted_turns(self):
        fake = FakeCoreMemoryBackend()
        mem = ShortTermMemory(max_turns=3, core_client_factory=lambda: fake)
        for i in range(8):
            mem.record_turn("c", f"câu {i}", "ok", owner_id=self.OWNER)
        ctx = ShortTermMemory(core_client_factory=lambda: fake).get_session_context("c", self.OWNER)
        assert [h["content"] for h in ctx["history"] if h["role"] == "user"] == ["câu 4", "câu 5", "câu 6", "câu 7"]
        assert "câu 3" in ctx["summary"] and "câu 4" not in ctx["summary"]

    def test_compacted_count_accumulates(self):
        mem = ShortTermMemory(max_turns=3, core_client_factory=FakeCoreMemoryBackend)
        for i in range(11):
            mem.record_turn("c", f"câu {i}", "ok", owner_id=self.OWNER)
        assert "- Số lượt đã nén: 8" in mem.get_session_context("c", self.OWNER)["summary"]

    def test_guest_cannot_squat_user_conversation(self, core):
        core.append_chat_turn("conv-reg", self.USER, "câu hỏi", "trả lời")
        with pytest.raises(HTTPException) as exc:
            validate_conversation_owner("conv-reg", self._ctx(None))
        assert exc.value.status_code == 403
        validate_conversation_owner("conv-reg", self._ctx(self.USER))
        assert len(stm_memory.get_history("conv-reg")) == 2

    def test_owner_recovers_session_squatted_while_core_was_down(self, core):
        core.append_chat_turn("conv-reg", self.USER, "câu hỏi", "trả lời")
        core.fail_mode = True
        validate_conversation_owner("conv-reg", self._ctx(None))
        stm_memory.record_turn("conv-reg", "khách", "ok", owner_id=self._ctx(None).owner_key)
        core.fail_mode = False
        validate_conversation_owner("conv-reg", self._ctx(self.USER))
        assert [h["content"] for h in stm_memory.get_history("conv-reg")] == ["câu hỏi", "trả lời"]

    def test_other_user_cannot_take_over_ram_session(self, core):
        stm_memory.record_turn("conv-reg", "câu hỏi", "trả lời", owner_id=self.OWNER)
        for ctx in (self._ctx("77777777-7777-7777-7777-777777777777"), self._ctx(None)):
            with pytest.raises(HTTPException) as exc:
                validate_conversation_owner("conv-reg", ctx)
            assert exc.value.status_code == 403
        assert stm_memory.get_owner("conv-reg") == self.OWNER

    @pytest.mark.parametrize("owner_in_ram", [True, False])
    def test_admin_neither_reads_nor_pollutes_owner_session(self, core, owner_in_ram):
        stm_memory.record_turn("conv-reg", "bí mật", "trả lời", owner_id=self.OWNER)
        if not owner_in_ram:
            stm_memory.clear("conv-reg")
        admin = self._ctx("88888888-8888-8888-8888-888888888888", "ADMIN")
        validate_conversation_owner("conv-reg", admin)
        assert stm_memory.get_session_context("conv-reg", admin.owner_key)["history"] == []
        stm_memory.record_turn("conv-reg", "admin hỏi", "ok", owner_id=admin.owner_key)
        validate_conversation_owner("conv-reg", self._ctx(self.USER))
        history = stm_memory.get_session_context("conv-reg", self.OWNER)["history"]
        assert [h["content"] for h in history] == ["bí mật", "trả lời"]

    def test_deleted_conversation_is_never_written_back(self, core, monkeypatch):
        stm_memory.record_turn("conv-reg", "bí mật", "ok", owner_id=self.OWNER)

        def gone(*_args, **_kwargs):
            raise ConversationDeletedError()

        monkeypatch.setattr(core, "append_chat_turn", gone)
        monkeypatch.setattr(core, "fetch_chat_session", gone)
        assert stm_memory.record_turn("conv-reg", "tiếp", "ok", owner_id=self.OWNER)["persisted"] is False
        assert stm_memory.get_history("conv-reg") == []
        assert stm_memory.get_session_context("conv-reg", self.OWNER)["history"] == []
        for ctx in (self._ctx(self.USER), self._ctx(None)):
            with pytest.raises(HTTPException) as exc:
                validate_conversation_owner("conv-reg", ctx)
            assert exc.value.status_code == 410

    @pytest.mark.parametrize("method", ["fetch", "append"])
    def test_client_maps_410(self, monkeypatch, method):
        import httpx
        import app.mcp.client as client_module

        transport = httpx.MockTransport(lambda request: httpx.Response(410))
        monkeypatch.setattr(client_module, "_shared_client", httpx.Client(transport=transport))
        client = client_module.CoreApiClient(base_url="http://core.test")
        with pytest.raises(ConversationDeletedError):
            if method == "fetch":
                client.fetch_chat_session("c", "u")
            else:
                client.append_chat_turn("c", "u", "a", "b")

    def test_owner_check_runs_off_event_loop(self, monkeypatch):
        import threading
        from fastapi.testclient import TestClient
        import app.main as main_module

        loop_thread, check_thread = [], []

        def fake_user(_req):
            loop_thread.append(threading.get_ident())
            return self._ctx(None)

        def fake_check(*_args):
            check_thread.append(threading.get_ident())
            raise HTTPException(status_code=410, detail="đã bị xóa")

        monkeypatch.setattr(main_module, "get_user_context", fake_user)
        monkeypatch.setattr(main_module, "validate_conversation_owner", fake_check)
        resp = TestClient(main_module.app).post("/api/v1/agent/chat", json={"message": "xin chào"})
        assert resp.status_code == 410
        assert check_thread[0] != loop_thread[0]
