"""
Đọc câu trả lời bằng giọng AI (edge-tts, dịch vụ không chính thức của Microsoft Edge).

UAT2 Gemini P1-2: dịch vụ đôi khi đóng kết nối mà không trả âm thanh với một số đoạn văn cố định
("Hello ba con", câu không dấu, câu có emoji / dấu markdown), lặp lại vẫn lỗi y như cũ. Chỉ cần đổi rất nhẹ
(giọng còn lại, tốc độ -5%, bỏ dấu chấm cuối) là dịch vụ trả âm thanh. Vì vậy:
1. Làm sạch văn bản trước: bỏ markdown, emoji, ký hiệu; cắt ở ranh giới câu nếu quá dài.
2. Thử lần lượt vài cách gần như không nghe ra khác biệt; vẫn hỏng thì báo TtsUnavailable (endpoint trả 503).
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import unicodedata
from typing import List, Optional, Tuple

logger = logging.getLogger(__name__)

VOICES = ("vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural")
DEFAULT_VOICE = VOICES[0]
# Trần ký tự nhận vào (trước đây 5000). Câu trả lời của Lavi thường dưới 2000 ký tự sau khi làm sạch.
TTS_MAX_INPUT_CHARS = 3000
TTS_MAX_SPEAK_CHARS = 2000
# Khi dịch vụ từ chối, nó im lặng ~12-20 giây rồi mới đóng kết nối; khi nhận, âm thanh đầu tiên thường về trong 1-2 giây (lúc chậm tới ~15 giây).
# Nên chỉ chờ âm thanh đầu tiên một lúc ngắn, và giới hạn tổng thời gian dưới proxy_read_timeout 60s của nginx.
TTS_FIRST_AUDIO_TIMEOUT_S = float(os.getenv("TTS_FIRST_AUDIO_TIMEOUT_S", "12"))
TTS_TOTAL_BUDGET_S = float(os.getenv("TTS_TOTAL_BUDGET_S", "45"))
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


def tts_attempts(text: str, voice: str, rate: str) -> List[Tuple[str, str, str]]:
    """Các cách thử, khác nhau rất ít để người nghe không nhận ra: (văn bản, giọng, tốc độ)."""
    other = VOICES[1] if voice == VOICES[0] else VOICES[0]
    trimmed = text.rstrip(".!?… ") or text
    attempts = [(text, voice, rate)]
    if text.isascii():
        attempts.append((text, ASCII_FALLBACK_VOICE, rate))
    attempts += [
        (text, voice, _shift_rate(rate, -5)),
        (trimmed, voice, rate),
        (text, other, rate),
        (trimmed, other, _shift_rate(rate, -5)),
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
            # Chỉ giới hạn thời gian chờ tới khi có âm thanh đầu tiên; sau đó để đọc hết câu dài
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


async def synthesize_speech(text: str, voice: Optional[str] = None, rate: Optional[str] = None) -> Tuple[bytes, str]:
    """Trả về (mp3, giọng đã dùng). Hết cách thử mà vẫn không có âm thanh thì ném TtsUnavailable."""
    clean = clean_tts_text(text)
    if not clean:
        raise ValueError("Không có nội dung đọc được")
    last_error = "no audio"
    loop = asyncio.get_running_loop()
    deadline = loop.time() + TTS_TOTAL_BUDGET_S
    for attempt_text, attempt_voice, attempt_rate in tts_attempts(clean, normalize_voice(voice), normalize_rate(rate)):
        remaining = deadline - loop.time()
        if remaining < 2:
            last_error = "budget"
            break
        try:
            audio = await asyncio.wait_for(
                _synthesize_once(attempt_text, attempt_voice, attempt_rate, min(TTS_FIRST_AUDIO_TIMEOUT_S, remaining)),
                timeout=remaining,
            )
            if audio:
                return audio, attempt_voice
        except Exception as exc:  # NoAudioReceived, ConnectionClosedBeforeAudio, timeout, mạng…
            last_error = type(exc).__name__
        logger.info(f"[TTS] attempt failed ({attempt_voice} {attempt_rate}, {len(attempt_text)} chars): {last_error}")
    logger.warning(f"[TTS] all attempts failed for {len(clean)} chars: {last_error}")
    raise TtsUnavailable(last_error)
