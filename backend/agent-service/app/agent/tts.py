"""
Đọc câu trả lời bằng giọng AI (edge-tts, dịch vụ không chính thức của Microsoft Edge).

UAT2 Gemini P1-2: dịch vụ đôi khi đóng kết nối mà không trả âm thanh với một số đoạn văn cố định
("Hello ba con", câu không dấu, câu có emoji / dấu markdown), lặp lại vẫn lỗi y như cũ. Chỉ cần đổi rất nhẹ
(giọng còn lại, tốc độ -5%, bỏ dấu chấm cuối) là dịch vụ trả âm thanh. Vì vậy:
1. Làm sạch văn bản trước: bỏ markdown, emoji, ký hiệu; cắt ở ranh giới câu nếu quá dài.
2. Thử lần lượt vài cách gần như không nghe ra khác biệt; vẫn hỏng thì báo TtsUnavailable (endpoint trả 503).

Bản sửa fix/tts-long: câu trả lời thật (~1300 ký tự, có markdown, ⛔, 🌿) vẫn 503 sau ~45 giây vì cả bài là một
lần gọi, dịch vụ từ chối thì cả bài phải làm lại. Nay cắt văn bản đã làm sạch thành các đoạn ~200-300 ký tự theo
câu, đọc song song tối đa TTS_PARALLEL đoạn, mỗi đoạn có chuỗi thử ngắn riêng với giới hạn thời gian từng lần thử,
rồi nối các MP3 theo thứ tự. Đoạn nào hết cách thử vẫn hỏng thì báo 503 cho cả bài, KHÔNG trả âm thanh bị thiếu
câu: câu bị mất có thể chính là câu cảnh báo (⛔ không phun, chưa kịp cách ly). Đoạn đọc được thì giữ trong bộ nhớ
đệm (LRU), nên bấm nghe lại chỉ phải làm lại các đoạn hỏng, nghe lại cả bài thì gần như ngay lập tức.

Bản sửa fix/tts-prod-slow. Đo ngày 15/12/2026: hai giọng tiếng Việt bị từ chối phần lớn các lần gọi kể cả khi chỉ mở
MỘT kết nối, trong khi giọng khác gọi xen kẽ cùng lúc vẫn chạy, nên lỗi không phải do ta mở nhiều kết nối. Vì vậy:
- edge-tts 7.4 tự thử lại ngầm 3 lần nên một lần từ chối ~3 giây thành ~12 giây: tắt đi, để vòng thử ở đây quyết định.
- Thử quay vòng tới hạn chót thay vì bỏ cuộc sau 4 cách.
- stream_speech trả từng đoạn theo đúng thứ tự ngay khi có, nên người nghe không phải chờ cả bài.
- TTS_BACKUP_VOICE: giọng dự phòng khi giọng tiếng Việt đang hỏng.

Đo ngày 19/12/2026 trên máy chủ thật: giọng Việt hỏng 9/12 lần gọi (mỗi lần mất ~3 giây), Ava và Emma được 12/12,
nhưng Ava tạo tiếng chậm hơn Emma 2-3 lần. Người dùng
phải chờ tới ~20 giây mới nghe được. Vì vậy:
- Giọng chính chưa có tiếng sau TTS_BACKUP_AFTER_S giây thì gọi luôn giọng dự phòng, giọng nào có tiếng trước thì dùng.
- prepare_speech: web báo trước khi câu trả lời vừa xong, máy chủ đọc sẵn các đoạn đầu để lúc bấm là có tiếng ngay.

UAT 22/12/2026: đang nghe thì đổi giọng vì từng đoạn dùng giọng nào có tiếng trước. Nay cả bài MỘT giọng: chỉ dùng giọng
chính khi mọi đoạn đã có đủ trong TTS_ONE_VOICE_WAIT_S giây, không thì cả bài đọc bằng giọng dự phòng. Chọn xong mới phát.
"""

from __future__ import annotations

import asyncio
import base64
import logging
import os
import hashlib
import re
import threading
import time
import unicodedata
import weakref
from collections import OrderedDict
from typing import Any, AsyncIterator, Callable, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

VOICES = ("vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural")
DEFAULT_VOICE = VOICES[0]
# Trần ký tự nhận vào (trước đây 5000). Câu trả lời của Lavi thường dưới 2000 ký tự sau khi làm sạch.
TTS_MAX_INPUT_CHARS = 3000
# Đọc theo đoạn nên đọc được cả bài (trước đây chỉ 2000 ký tự đầu)
TTS_MAX_SPEAK_CHARS = TTS_MAX_INPUT_CHARS
# Khi dịch vụ từ chối, nó im lặng ~12-20 giây rồi mới đóng kết nối; khi nhận, âm thanh đầu tiên thường về trong 1-2 giây.
# Đoạn ngắn nên chỉ chờ âm thanh đầu tiên một lúc ngắn rồi thử cách khác, và giới hạn cả lần thử lẫn cả bài.
# Lần bị từ chối tự đóng sau ~3 giây; lần được nhận thường có âm thanh sau 1-7 giây.
TTS_FIRST_AUDIO_TIMEOUT_S = float(os.getenv("TTS_FIRST_AUDIO_TIMEOUT_S", "15"))
TTS_ATTEMPT_TIMEOUT_S = float(os.getenv("TTS_ATTEMPT_TIMEOUT_S", "18"))
# Chưa xong sau ngần này giây thì chạy thêm một cách thử song song cho cùng đoạn
TTS_HEDGE_DELAY_S = float(os.getenv("TTS_HEDGE_DELAY_S", "2.5"))
# Giọng chính chưa có tiếng sau ngần này giây (hoặc hỏng sớm hơn) thì gọi thêm giọng dự phòng
TTS_BACKUP_AFTER_S = float(os.getenv("TTS_BACKUP_AFTER_S", "0.5"))
# Số đoạn đầu đọc sẵn khi câu trả lời vừa xong
TTS_PREPARE_CHUNKS = 2
TTS_INFLIGHT_PER_CHUNK = max(1, int(os.getenv("TTS_INFLIGHT_PER_CHUNK", "2")))
TTS_TOTAL_BUDGET_S = float(os.getenv("TTS_TOTAL_BUDGET_S", "25"))
# Trả từng đoạn: người nghe đã có âm thanh trong lúc chờ, nên được thử lâu hơn
TTS_STREAM_BUDGET_S = float(os.getenv("TTS_STREAM_BUDGET_S", "60"))
# Đang chờ đoạn kế tiếp thì gửi một dòng giữ kết nối (nginx đóng sau 60 giây im lặng)
TTS_PING_S = 10.0
# Đã thử hết một vòng mà vẫn hỏng thì nghỉ một chút trước mỗi lần thử, để không dồn dập vào dịch vụ đang hỏng
TTS_RETRY_PAUSE_S = float(os.getenv("TTS_RETRY_PAUSE_S", "1"))
# Trần kết nối tới dịch vụ giọng đọc của cả tiến trình, dù bao nhiêu người cùng bấm nghe
TTS_MAX_CONNECTIONS = max(1, int(os.getenv("TTS_MAX_CONNECTIONS", "16")))
# Giọng dự phòng "nữ,nam"; trống = dùng mặc định, "off" = tắt. Vẫn là giọng AI của Microsoft, không phải giọng trình duyệt.
# CHỈ dùng giọng đã nghe thử bằng tiếng Việt: tên "Multilingual" không bảo đảm. Đo 15/12/2026 bằng cách cho máy chép lại:
# Ava / Emma / Brian (tài liệu Microsoft ghi có vi-VN) đọc đúng; Vivienne / Remy (fr-FR) đọc chữ Việt thành tiếng Pháp vô nghĩa,
# người nghe mất cả câu "cách ly 7 ngày".
# Đo 19/12/2026 trên máy chủ thật, đoạn 150 ký tự: Emma xong sau 4-7 giây, Ava 11-18 giây, nên giọng nữ dự phòng là Emma.
DEFAULT_BACKUP_VOICES = "en-US-EmmaMultilingualNeural,en-US-BrianMultilingualNeural"
TTS_BACKUP_VOICE = os.getenv("TTS_BACKUP_VOICE", "").strip() or DEFAULT_BACKUP_VOICES
# Chờ giọng chính đọc xong CẢ bài tối đa ngần này giây; quá hạn (hoặc hỏng TTS_ONE_VOICE_MAX_FAILS lần) thì cả bài dùng giọng dự phòng
TTS_ONE_VOICE_WAIT_S = float(os.getenv("TTS_ONE_VOICE_WAIT_S", "6"))
TTS_ONE_VOICE_MAX_FAILS = 2
# Giọng chính hỏng liên tiếp ngần này lần thì coi là đang hỏng trong TTS_VOICE_DOWN_S giây: dùng thẳng giọng dự phòng
TTS_VOICE_DOWN_AFTER = 3
TTS_VOICE_DOWN_S = 300.0
TTS_PARALLEL = max(1, int(os.getenv("TTS_PARALLEL", "4")))
TTS_CHUNK_TARGET = 160
TTS_CHUNK_MAX = 240
TTS_FIRST_CHUNK_MIN, TTS_FIRST_CHUNK_MAX = 20, 110
TTS_CACHE_MAX_BYTES = int(os.getenv("TTS_CACHE_MAX_BYTES", str(24 * 1024 * 1024)))
# Văn bản không dấu ("Hello ba con", "Thuoc Ridomil ... cach ly 7 ngay"): giọng tiếng Việt thường bị từ chối
ASCII_FALLBACK_VOICE = "en-US-AriaNeural"
_RATE_RE = re.compile(r"^[+-]\d{1,2}%$")


class TtsUnavailable(Exception):
    """Mọi cách thử đều không nhận được âm thanh."""


def normalize_voice(voice: Optional[str]) -> str:
    return voice if voice in VOICES else DEFAULT_VOICE


def backup_voice(voice: str) -> Optional[str]:
    if TTS_BACKUP_VOICE.strip().lower() in ("", "off", "none", "0", "false"):
        return None
    names = [v.strip() for v in TTS_BACKUP_VOICE.split(",") if v.strip()]
    if not names:
        return None
    return names[1] if voice == VOICES[1] and len(names) > 1 else names[0]


class _VoiceHealth:
    """Nhớ giọng nào đang hỏng liên tiếp, để các đoạn sau và lần bấm sau không phải chờ lại từ đầu."""

    def __init__(self) -> None:
        self._fails: Dict[str, int] = {}
        self._down_until: Dict[str, float] = {}

    def failed(self, voice: str) -> None:
        self._fails[voice] = self._fails.get(voice, 0) + 1
        if self._fails[voice] >= TTS_VOICE_DOWN_AFTER:
            self._down_until[voice] = time.monotonic() + TTS_VOICE_DOWN_S

    def lost_to_backup(self, voice: str) -> None:
        """Giọng dự phòng có tiếng trước: các đoạn sau dùng thẳng giọng dự phòng cho đều giọng."""
        self._down_until.setdefault(voice, time.monotonic() + TTS_VOICE_DOWN_S)

    def worked(self, voice: str) -> None:
        # Đang coi là hỏng thì một lần may mắn chưa đủ để đổi lại, kẻo giọng đổi qua đổi lại
        self._fails.pop(voice, None)

    def is_down(self, voice: str) -> bool:
        until = self._down_until.get(voice)
        if until is not None and time.monotonic() >= until:
            # Hết hạn: cho giọng chính một cơ hội mới
            self._fails.pop(voice, None)
            self._down_until.pop(voice, None)
            return False
        return until is not None

    def clear(self) -> None:
        self._fails.clear()
        self._down_until.clear()


voice_health = _VoiceHealth()
_connection_slots: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]" = weakref.WeakKeyDictionary()


def _connection_slot() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    if loop not in _connection_slots:
        _connection_slots[loop] = asyncio.Semaphore(TTS_MAX_CONNECTIONS)
    return _connection_slots[loop]


def normalize_rate(rate: Optional[str]) -> str:
    return rate if rate and _RATE_RE.match(rate) else "+0%"


_DRAFT_TAG = re.compile(r"\[DRAFT_RECOMMENDATION\]", re.IGNORECASE)
_MD_IMAGE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
_MD_LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")
_URL = re.compile(r"https?://\S+")
_MD_SYMBOLS = re.compile(r"[#*`_~>|]+")
_LIST_DASH = re.compile(r"(?m)^\s*[-•+]\s+")
_UNIT_WORDS = {"g": "gam", "gr": "gam", "kg": "ki lô gam", "l": "lít", "ml": "mi li lít"}
_UNIT = re.compile(r"(\d)\s?(kg|gr|g|ml|l)(?!\w)", re.IGNORECASE)
_SENTENCE_END = re.compile(r"[.!?…](?=\s)")


def _is_speakable(ch: str) -> bool:
    if ch in "\n\t ":
        return True
    cat = unicodedata.category(ch)
    # Chữ, dấu thanh, số, dấu câu thường; bỏ emoji / ký hiệu (So, Sk, Sm…), ký tự điều khiển, biến thể emoji
    return cat[0] in ("L", "M", "N") or (cat[0] == "P") or ch in "%/+"


def clean_tts_text(text: str, max_chars: int = TTS_MAX_SPEAK_CHARS) -> str:
    """Văn bản đọc được: bỏ nhãn nháp, markdown, đường dẫn, emoji và ký hiệu; quá dài thì cắt ở cuối câu."""
    t = _DRAFT_TAG.sub(" ", text or "")
    t = re.sub(r"\s*°\s*C\b", " độ C", t)
    # Đơn vị viết tắt hay bị đọc sai ("30g" thành "30 giây"); "68WG" trong tên thuốc không bị đụng tới
    t = _UNIT.sub(lambda m: f"{m.group(1)} {_UNIT_WORDS[m.group(2).lower()]}", t)
    t = _MD_IMAGE.sub(" ", t)
    t = _MD_LINK.sub(r"\1", t)
    t = _URL.sub(" ", t)
    t = _LIST_DASH.sub("", t)
    t = _MD_SYMBOLS.sub(" ", t)
    t = "".join(ch if _is_speakable(ch) else " " for ch in t)
    # Dòng trống / xuống dòng thành ngắt câu để giọng đọc nghỉ
    lines = [re.sub(r"\s+", " ", line).strip() for line in t.splitlines()]
    parts: List[str] = []
    for line in lines:
        if not line or not re.search(r"\w", line):
            continue
        parts.append(line if line[-1] in ".!?…:;," else f"{line}.")
    t = " ".join(parts)
    if len(t) > max_chars:
        cut = t[:max_chars]
        ends = [m.end() for m in _SENTENCE_END.finditer(cut + " ")]
        t = cut[: ends[-1]] if ends and ends[-1] > max_chars // 2 else cut.rsplit(" ", 1)[0]
    return t.strip()


def _shift_rate(rate: str, delta: int) -> str:
    value = int(rate.rstrip("%"))
    return f"{max(-50, min(50, value + delta)):+d}%"


def split_tts_chunks(text: str, target: int = TTS_CHUNK_TARGET, hard_max: int = TTS_CHUNK_MAX) -> List[str]:
    """Cắt văn bản đã làm sạch thành các đoạn ~target ký tự (không quá hard_max), theo ranh giới câu.
    Câu quá dài thì cắt tiếp ở dấu phẩy / chấm phẩy, cuối cùng ở khoảng trắng."""
    sentences = [s.strip() for s in re.split(r"(?<=[.!?…:;])\s+", text) if s.strip()]
    pieces: List[str] = []
    for sentence in sentences:
        while len(sentence) > hard_max:
            window = sentence[:hard_max]
            cut = max(window.rfind(", "), window.rfind("; "))
            if cut < hard_max // 3:
                cut = window.rfind(" ")
            if cut <= 0:
                cut = hard_max - 1
            pieces.append(sentence[: cut + 1].strip())
            sentence = sentence[cut + 1:].strip()
        if sentence:
            pieces.append(sentence)
    chunks: List[str] = []
    buf = ""
    for piece in pieces:
        if buf and len(buf) + 1 + len(piece) > target and (len(buf) >= target // 2 or len(buf) + 1 + len(piece) > hard_max):
            chunks.append(buf)
            buf = piece
        else:
            buf = f"{buf} {piece}".strip()
    if buf:
        chunks.append(buf)
    return _short_start(chunks)


def _short_start(chunks: List[str]) -> List[str]:
    """Đoạn đầu chỉ còn câu đầu: dịch vụ tạo xong câu ngắn sớm hơn nhiều, người nghe có tiếng ngay trong lúc chờ phần sau."""
    if not chunks or len(chunks[0]) <= TTS_FIRST_CHUNK_MAX:
        return chunks
    for match in _SENTENCE_END.finditer(chunks[0]):
        end = match.end()
        if end > TTS_FIRST_CHUNK_MAX:
            break
        if end >= TTS_FIRST_CHUNK_MIN:
            return [chunks[0][:end].strip(), chunks[0][end:].strip()] + chunks[1:]
    return chunks


def tts_attempts(text: str, voice: str, rate: str) -> List[Tuple[str, str, str]]:
    """Các cách thử, khác nhau rất ít để người nghe không nhận ra: (văn bản, giọng, tốc độ).
    Giữ đúng giọng đã chọn trước (cả bài đọc chung một giọng); giọng còn lại chỉ là cách cuối."""
    other = VOICES[1] if voice == VOICES[0] else VOICES[0]
    trimmed = text.rstrip(".!?…:;, ") or text
    attempts = [(text, voice, rate)]
    if text.isascii():
        attempts.append((text, ASCII_FALLBACK_VOICE, rate))
    attempts += [
        (trimmed, voice, _shift_rate(rate, -5)),
        (f"{trimmed},", voice, rate),
        (text, other, rate),
    ]
    unique: List[Tuple[str, str, str]] = []
    for a in attempts:
        if a not in unique:
            unique.append(a)
    return unique


async def _synthesize_once(text: str, voice: str, rate: str, first_audio_timeout: float) -> bytes:
    import edge_tts

    audio = bytearray()
    # max_retries=0: không để thư viện tự thử lại ngầm (3 lần gọi, ngủ 1 + 2 giây)
    stream = edge_tts.Communicate(text, voice=voice, rate=rate, max_retries=0).stream()
    try:
        while True:
            # Chờ âm thanh đầu tiên một lúc ngắn; sau đó các mẩu về liên tục
            wait = first_audio_timeout if not audio else None
            try:
                chunk = await asyncio.wait_for(stream.__anext__(), timeout=wait)
            except StopAsyncIteration:
                break
            if chunk.get("type") == "audio":
                audio.extend(chunk["data"])
    finally:
        await stream.aclose()
    return bytes(audio)


class _AudioCache:
    """LRU trong bộ nhớ cho MP3 từng đoạn, khóa theo (băm văn bản, giọng, tốc độ), giới hạn theo tổng số byte."""

    def __init__(self, max_bytes: int):
        self.max_bytes = max_bytes
        self._data: "OrderedDict[str, bytes]" = OrderedDict()
        self._bytes = 0
        self._lock = threading.Lock()

    @staticmethod
    def key(text: str, voice: str, rate: str) -> str:
        return hashlib.sha256(f"{voice}|{rate}|{text}".encode("utf-8")).hexdigest()

    def get(self, key: str) -> Optional[bytes]:
        with self._lock:
            value = self._data.get(key)
            if value is not None:
                self._data.move_to_end(key)
            return value

    def put(self, key: str, value: bytes) -> None:
        if not value or len(value) > self.max_bytes:
            return
        with self._lock:
            old = self._data.pop(key, None)
            if old is not None:
                self._bytes -= len(old)
            self._data[key] = value
            self._bytes += len(value)
            while self._bytes > self.max_bytes and self._data:
                _, dropped = self._data.popitem(last=False)
                self._bytes -= len(dropped)

    def clear(self) -> None:
        with self._lock:
            self._data.clear()
            self._bytes = 0


audio_cache = _AudioCache(TTS_CACHE_MAX_BYTES)


async def _synthesize_chunk(
    chunk: str, voice: str, rate: str, deadline: float, on_fail: Optional[Callable[[], None]] = None
) -> Tuple[bytes, str]:
    """
    Một đoạn bằng một giọng. Chạy "đua": bắt đầu cách thử thứ nhất, sau TTS_HEDGE_DELAY_S giây chưa xong thì chạy thêm
    cách kế tiếp song song (tối đa TTS_INFLIGHT_PER_CHUNK lần cùng lúc), lần nào hỏng thì bắt đầu ngay cách kế tiếp. Hết
    các cách thì quay vòng lại, có nghỉ, tới hạn chót: dịch vụ thất thường nên cùng một câu thử lại vẫn có thể được.
    Chỉ khi tắt giọng dự phòng mới được nhảy sang giọng Việt còn lại (cách cuối).
    """
    cached = audio_cache.get(audio_cache.key(chunk, voice, rate))
    if cached:
        return cached, voice
    loop = asyncio.get_running_loop()
    attempts = tts_attempts(chunk, voice, rate)
    if voice not in VOICES or backup_voice(voice):
        attempts = [a for a in attempts if a[1] == voice]
    tried = 0
    running: Dict[asyncio.Task, Tuple[str, int]] = {}
    last_error = "no audio"
    next_start_at = loop.time()

    async def run(text: str, attempt_voice: str, attempt_rate: str) -> bytes:
        async with _connection_slot():
            limit = max(1.0, min(TTS_ATTEMPT_TIMEOUT_S, deadline - loop.time()))
            return await asyncio.wait_for(
                _synthesize_once(text, attempt_voice, attempt_rate, min(TTS_FIRST_AUDIO_TIMEOUT_S, limit)), timeout=limit
            )

    try:
        while loop.time() < deadline - 0.2:
            now = loop.time()
            can_start = len(running) < TTS_INFLIGHT_PER_CHUNK
            if can_start and now >= next_start_at:
                attempt = attempts[tried % len(attempts)]
                tried += 1
                running[asyncio.create_task(run(*attempt))] = (attempt[1], len(attempt[0]))
                next_start_at = now + TTS_HEDGE_DELAY_S
                continue
            wake = deadline - now
            if can_start:
                wake = min(wake, max(0.01, next_start_at - now))
            if not running:
                await asyncio.sleep(wake)
                continue
            done, _ = await asyncio.wait(list(running), timeout=wake, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                attempt_voice, n_chars = running.pop(task)
                error = task.exception()
                audio = b"" if error else task.result()
                if audio:
                    voice_health.worked(attempt_voice)
                    if attempt_voice == voice:
                        audio_cache.put(audio_cache.key(chunk, attempt_voice, rate), audio)
                    return audio, attempt_voice
                last_error = type(error).__name__ if error else "empty audio"
                logger.info(f"[TTS] chunk attempt failed ({attempt_voice}, {n_chars} chars): {last_error}")
                voice_health.failed(attempt_voice)
                if on_fail:
                    on_fail()
                # Hỏng thì thử cách kế tiếp ngay; đã hết một vòng thì nghỉ một chút
                next_start_at = loop.time() + (TTS_RETRY_PAUSE_S if tried >= len(attempts) else 0)
    finally:
        for task in running:
            task.cancel()
        if running:
            await asyncio.gather(*running, return_exceptions=True)
    raise TtsUnavailable(f"budget, last error {last_error}")


class SpeechJob:
    """Một lần bấm nghe: các đoạn theo thứ tự, đọc song song. Ném ValueError nếu không có gì để đọc."""

    def __init__(self, text: str, voice: Optional[str], rate: Optional[str], budget_s: float):
        clean = clean_tts_text(text)
        if not clean:
            raise ValueError("Không có nội dung đọc được")
        self.n_chars = len(clean)
        self.voice, self.rate = normalize_voice(voice), normalize_rate(rate)
        self.chunks = split_tts_chunks(clean)
        self.budget_s = budget_s
        self.tasks: Dict[Tuple[str, str], "asyncio.Task[Tuple[bytes, str]]"] = {}  # (giọng, đoạn)
        self.started = 0.0
        self.primary_fails = 0

    def _read_all(self, voice: str, changed: Optional[asyncio.Event] = None) -> List["asyncio.Task[Tuple[bytes, str]]"]:
        """Bắt đầu đọc mọi đoạn bằng một giọng. Đoạn trùng nhau (câu lặp lại) chỉ đọc một lần."""
        deadline = self.started + self.budget_s
        semaphore = asyncio.Semaphore(TTS_PARALLEL)

        def on_fail() -> None:
            if voice == self.voice:
                self.primary_fails += 1
            if changed:
                changed.set()

        async def run(chunk: str) -> Tuple[bytes, str]:
            async with semaphore:
                return await _synthesize_chunk(chunk, voice, self.rate, deadline, on_fail)

        for chunk in self.chunks:
            if (voice, chunk) not in self.tasks:
                task = self.tasks[voice, chunk] = asyncio.create_task(run(chunk))
                if changed:
                    task.add_done_callback(lambda _: changed.set())
        return [self.tasks[voice, chunk] for chunk in self.chunks]

    def _cached(self, voice: str, chunks: List[str]) -> bool:
        return all(audio_cache.get(audio_cache.key(c, voice, self.rate)) for c in chunks)

    async def choose_voice(self) -> str:
        """
        Chọn MỘT giọng cho cả bài rồi mới phát (UAT 22/12). Giọng chính thắng khi mọi đoạn đã xong; hỏng nhiều hoặc quá
        TTS_ONE_VOICE_WAIT_S giây thì lấy giọng dự phòng, vốn đã đọc song song nên không phải chờ lại từ đầu.
        """
        loop = asyncio.get_running_loop()
        self.started = loop.time()
        preparing = _preparing.get(audio_cache.key(self.chunks[0], self.voice, self.rate))
        if preparing is not None and preparing is not asyncio.current_task():
            await asyncio.wait([preparing], timeout=self.budget_s / 2)  # xong thì kết quả nằm trong bộ nhớ đệm
        backup = backup_voice(self.voice)
        if backup is None or self._cached(self.voice, self.chunks):
            self._read_all(self.voice)
            return self.voice
        first = self.chunks[:1]
        down = voice_health.is_down(self.voice)
        backup_ready = self._cached(backup, first) and (down or not self._cached(self.voice, first))
        if backup_ready or (down and not voice_health.is_down(backup)):
            self._read_all(backup)
            return backup

        changed = asyncio.Event()
        race_from = loop.time()
        primary = self._read_all(self.voice, changed)
        spare: List["asyncio.Task[Tuple[bytes, str]]"] = []
        while True:
            changed.clear()
            elapsed = loop.time() - race_from
            if all(t.done() and not t.exception() for t in primary):
                await self._cancel(backup)
                return self.voice
            dead = any(t.done() and t.exception() for t in primary)
            lost = dead or self.primary_fails >= TTS_ONE_VOICE_MAX_FAILS or elapsed >= TTS_ONE_VOICE_WAIT_S
            if not spare and (lost or elapsed >= TTS_BACKUP_AFTER_S):
                spare = self._read_all(backup, changed)
            if lost and spare[0].done():
                if not spare[0].exception():
                    voice_health.lost_to_backup(self.voice)
                    await self._cancel(self.voice)
                    return backup
                if dead:
                    raise spare[0].exception()
            until = TTS_BACKUP_AFTER_S if not spare else TTS_ONE_VOICE_WAIT_S if not lost else None
            try:
                await asyncio.wait_for(changed.wait(), None if until is None else max(0.001, until - elapsed))
            except asyncio.TimeoutError:
                pass

    async def _cancel(self, voice: Optional[str] = None) -> None:
        """Dừng phần đọc của một giọng (không nêu giọng: dừng hết)."""
        tasks = [t for (v, _), t in self.tasks.items() if voice in (None, v)]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    async def stop(self) -> None:
        await self._cancel()

    def log(self, ready: int, reason: Optional[str] = None) -> None:
        took = asyncio.get_running_loop().time() - self.started
        summary = f"{self.n_chars} chars, {ready}/{len(self.chunks)} chunks, {took:.1f}s"
        if reason:
            logger.warning(f"[TTS] failed: {summary}: {reason}")
        else:
            logger.info(f"[TTS] ok: {summary}")


async def synthesize_speech(text: str, voice: Optional[str] = None, rate: Optional[str] = None) -> Tuple[bytes, str]:
    """Trả về (mp3 cả bài, giọng đã đọc). Có đoạn hết cách thử mà vẫn hỏng thì ném TtsUnavailable (không trả bài thiếu câu)."""
    job = SpeechJob(text, voice, rate, TTS_TOTAL_BUDGET_S)
    try:
        used_voice = await job.choose_voice()
        # Đoạn đầu tiên hỏng là đủ để báo 503: hủy các đoạn còn lại, không chờ hết hạn chót
        parts = await asyncio.gather(*[job.tasks[used_voice, c] for c in job.chunks])
    except Exception as exc:
        reason = str(exc) or type(exc).__name__
        job.log(0, reason)
        raise TtsUnavailable(reason) from None
    finally:
        await job.stop()
    job.log(len(job.chunks))
    return b"".join(audio for audio, _ in parts), used_voice


# Bài đang được đọc sẵn: người dùng bấm nghe giữa chừng thì chờ phần đang làm, không làm lại từ đầu
_preparing: Dict[str, "asyncio.Task[Any]"] = {}


async def prepare_speech(job: SpeechJob) -> None:
    """Chọn giọng và đọc sẵn vài đoạn đầu vào bộ nhớ đệm. Hỏng thì thôi: lúc bấm nghe sẽ thử lại như thường."""
    key = audio_cache.key(job.chunks[0], job.voice, job.rate)
    if key in _preparing:
        return
    job.chunks = job.chunks[:TTS_PREPARE_CHUNKS]
    job.budget_s = TTS_TOTAL_BUDGET_S
    _preparing[key] = asyncio.current_task()
    ready = 0
    try:
        voice = await job.choose_voice()
        results = await asyncio.gather(*[job.tasks[voice, c] for c in job.chunks], return_exceptions=True)
        ready = sum(not isinstance(r, BaseException) for r in results)
    except TtsUnavailable:
        pass
    finally:
        _preparing.pop(key, None)
        await job.stop()
    logger.info(f"[TTS] prepared {ready}/{len(job.chunks)} chunks")


async def stream_speech(job: SpeechJob) -> AsyncIterator[Dict[str, Any]]:
    """
    Trả từng đoạn theo đúng thứ tự ngay khi có: start, chunk*, rồi end hoặc error. Không bao giờ bỏ qua một đoạn:
    đoạn nào hỏng hẳn thì dừng ở đó với error. Người nghe đóng kết nối thì các lần thử còn lại bị hủy.
    """
    ready = 0
    choosing = asyncio.create_task(job.choose_voice())
    try:
        yield {"type": "start", "chunks": len(job.chunks)}
        while not choosing.done():
            await asyncio.wait([choosing], timeout=TTS_PING_S)
            if not choosing.done():
                yield {"type": "ping"}
        if choosing.exception():
            job.log(ready, str(choosing.exception()) or type(choosing.exception()).__name__)
            yield {"type": "error"}
            return
        voice = choosing.result()
        for index, chunk in enumerate(job.chunks):
            task = job.tasks[voice, chunk]
            while not task.done():
                await asyncio.wait([task], timeout=TTS_PING_S)
                if not task.done():
                    yield {"type": "ping"}
            if task.exception():
                job.log(ready, str(task.exception()) or type(task.exception()).__name__)
                yield {"type": "error"}
                return
            audio, used_voice = task.result()
            ready += 1
            yield {"type": "chunk", "index": index, "voice": used_voice, "audio": base64.b64encode(audio).decode("ascii")}
        job.log(ready)
        yield {"type": "end"}
    finally:
        choosing.cancel()
        await asyncio.gather(choosing, return_exceptions=True)
        await job.stop()
