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
"""

from __future__ import annotations

import asyncio
import logging
import os
import hashlib
import re
import threading
import unicodedata
from collections import OrderedDict
from typing import List, Optional, Tuple

logger = logging.getLogger(__name__)

VOICES = ("vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural")
DEFAULT_VOICE = VOICES[0]
# Trần ký tự nhận vào (trước đây 5000). Câu trả lời của Lavi thường dưới 2000 ký tự sau khi làm sạch.
TTS_MAX_INPUT_CHARS = 3000
# Đọc theo đoạn nên đọc được cả bài (trước đây chỉ 2000 ký tự đầu)
TTS_MAX_SPEAK_CHARS = TTS_MAX_INPUT_CHARS
# Khi dịch vụ từ chối, nó im lặng ~12-20 giây rồi mới đóng kết nối; khi nhận, âm thanh đầu tiên thường về trong 1-2 giây.
# Đoạn ngắn nên chỉ chờ âm thanh đầu tiên một lúc ngắn rồi thử cách khác, và giới hạn cả lần thử lẫn cả bài.
# Lần bị từ chối tự đóng sau ~12 giây; lần được nhận thường có âm thanh sau 1-7 giây.
TTS_FIRST_AUDIO_TIMEOUT_S = float(os.getenv("TTS_FIRST_AUDIO_TIMEOUT_S", "15"))
TTS_ATTEMPT_TIMEOUT_S = float(os.getenv("TTS_ATTEMPT_TIMEOUT_S", "18"))
# Chưa xong sau ngần này giây thì chạy thêm một cách thử song song cho cùng đoạn
TTS_HEDGE_DELAY_S = float(os.getenv("TTS_HEDGE_DELAY_S", "2.5"))
TTS_INFLIGHT_PER_CHUNK = max(1, int(os.getenv("TTS_INFLIGHT_PER_CHUNK", "3")))
TTS_TOTAL_BUDGET_S = float(os.getenv("TTS_TOTAL_BUDGET_S", "25"))
TTS_PARALLEL = max(1, int(os.getenv("TTS_PARALLEL", "4")))
TTS_CHUNK_TARGET = 160
TTS_CHUNK_MAX = 240
TTS_CACHE_MAX_BYTES = int(os.getenv("TTS_CACHE_MAX_BYTES", str(24 * 1024 * 1024)))
# Văn bản không dấu ("Hello ba con", "Thuoc Ridomil ... cach ly 7 ngay"): giọng tiếng Việt thường bị từ chối
ASCII_FALLBACK_VOICE = "en-US-AriaNeural"
_RATE_RE = re.compile(r"^[+-]\d{1,2}%$")


class TtsUnavailable(Exception):
    """Mọi cách thử đều không nhận được âm thanh."""


def normalize_voice(voice: Optional[str]) -> str:
    return voice if voice in VOICES else DEFAULT_VOICE


def normalize_rate(rate: Optional[str]) -> str:
    return rate if rate and _RATE_RE.match(rate) else "+0%"


_DRAFT_TAG = re.compile(r"\[DRAFT_RECOMMENDATION\]", re.IGNORECASE)
_MD_IMAGE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
_MD_LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")
_URL = re.compile(r"https?://\S+")
_MD_SYMBOLS = re.compile(r"[#*`_~>|]+")
_LIST_DASH = re.compile(r"(?m)^\s*[-•+]\s+")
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
    stream = edge_tts.Communicate(text, voice=voice, rate=rate).stream()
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


async def _synthesize_chunk(chunk: str, voice: str, rate: str, deadline: float) -> Tuple[bytes, str]:
    """
    Một đoạn. Dịch vụ lúc này rất thất thường: cùng một câu có lần bị từ chối sau ~12 giây, có lần trả âm thanh
    sau 1 giây. Chờ một lần thử hỏng rồi mới thử tiếp thì đoạn đó mất ~12 giây cho mỗi lần hỏng. Vì vậy chạy "đua":
    bắt đầu cách thử thứ nhất, sau TTS_HEDGE_DELAY_S giây chưa xong thì chạy thêm cách thứ hai song song (tối đa
    TTS_INFLIGHT_PER_CHUNK lần thử cùng lúc), lần nào hỏng thì bắt đầu ngay cách kế tiếp. Lần đầu tiên đọc xong
    được dùng, các lần còn lại bị hủy. Mỗi lần thử có giới hạn riêng và không vượt hạn chót chung.
    """
    cache_key = audio_cache.key(chunk, voice, rate)
    cached = audio_cache.get(cache_key)
    if cached:
        return cached, voice
    loop = asyncio.get_running_loop()
    pending_attempts = list(tts_attempts(chunk, voice, rate))
    running: dict = {}
    last_error = "no audio"
    next_hedge_at = loop.time()

    def start_next() -> None:
        nonlocal next_hedge_at
        attempt_text, attempt_voice, attempt_rate = pending_attempts.pop(0)
        limit = max(1.0, min(TTS_ATTEMPT_TIMEOUT_S, deadline - loop.time()))
        task = asyncio.create_task(asyncio.wait_for(
            _synthesize_once(attempt_text, attempt_voice, attempt_rate, min(TTS_FIRST_AUDIO_TIMEOUT_S, limit)),
            timeout=limit,
        ))
        running[task] = (attempt_voice, attempt_rate, len(attempt_text))
        next_hedge_at = loop.time() + TTS_HEDGE_DELAY_S

    try:
        while True:
            now = loop.time()
            if now >= deadline - 0.2:
                last_error = "budget"
                break
            if pending_attempts and len(running) < TTS_INFLIGHT_PER_CHUNK and (not running or now >= next_hedge_at):
                start_next()
                continue
            if not running:
                break
            wake = deadline - now
            if pending_attempts and len(running) < TTS_INFLIGHT_PER_CHUNK:
                wake = min(wake, max(0.05, next_hedge_at - now))
            done, _ = await asyncio.wait(list(running), timeout=wake, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                attempt_voice, attempt_rate, n_chars = running.pop(task)
                try:
                    audio = task.result()
                except Exception as exc:  # NoAudioReceived, ConnectionClosedBeforeAudio, timeout, mạng…
                    last_error = type(exc).__name__
                    logger.info(f"[TTS] chunk attempt failed ({attempt_voice} {attempt_rate}, {n_chars} chars): {last_error}")
                    next_hedge_at = loop.time()  # hỏng thì thử cách kế tiếp ngay
                    continue
                if audio:
                    if attempt_voice == voice:
                        audio_cache.put(cache_key, audio)
                    return audio, attempt_voice
                last_error = "empty audio"
                next_hedge_at = loop.time()
    finally:
        for task in running:
            task.cancel()
        if running:
            await asyncio.gather(*running, return_exceptions=True)
    raise TtsUnavailable(last_error)


async def synthesize_speech(text: str, voice: Optional[str] = None, rate: Optional[str] = None) -> Tuple[bytes, str]:
    """Trả về (mp3 cả bài, giọng đã chọn). Có đoạn hết cách thử mà vẫn hỏng thì ném TtsUnavailable (không trả bài thiếu câu)."""
    clean = clean_tts_text(text)
    if not clean:
        raise ValueError("Không có nội dung đọc được")
    voice_n, rate_n = normalize_voice(voice), normalize_rate(rate)
    chunks = split_tts_chunks(clean)
    loop = asyncio.get_running_loop()
    deadline = loop.time() + TTS_TOTAL_BUDGET_S
    started = loop.time()
    semaphore = asyncio.Semaphore(TTS_PARALLEL)

    async def run(chunk: str) -> Tuple[bytes, str]:
        async with semaphore:
            return await _synthesize_chunk(chunk, voice_n, rate_n, deadline)

    # Đoạn trùng nhau (câu lặp lại) chỉ đọc một lần
    unique = list(dict.fromkeys(chunks))
    tasks = [asyncio.create_task(run(c)) for c in unique]
    try:
        # Đoạn đầu tiên hỏng là đủ để báo 503: hủy các đoạn còn lại, không chờ hết hạn chót
        by_text = dict(zip(unique, await asyncio.gather(*tasks)))
    except Exception as exc:
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        reason = str(exc) or type(exc).__name__
        logger.warning(
            f"[TTS] failed: {len(clean)} chars in {len(chunks)} chunks after {loop.time() - started:.1f}s: {reason}"
        )
        raise TtsUnavailable(reason) from None
    logger.info(f"[TTS] ok: {len(clean)} chars in {len(chunks)} chunks, {loop.time() - started:.1f}s")
    return b"".join(by_text[c][0] for c in chunks), voice_n
