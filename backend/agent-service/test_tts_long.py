"""fix/tts-long: đọc câu trả lời dài theo từng đoạn, song song, có chạy đua cách thử và bộ nhớ đệm."""
from __future__ import annotations

import asyncio
import os
import sys
import time
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app.agent import tts  # noqa: E402
from app.agent.auth import tts_limiter  # noqa: E402
from app.main import app  # noqa: E402

LONG = (
    "Chào bạn, theo kết quả chẩn đoán, cà chua của bạn đang bị **mốc sương**.\n\n"
    "1. Tình hình thời tiết tại Hà Nội (72 giờ tới)\n"
    "- **Dự báo:** Trời ẩm, nhiệt độ khoảng 17.4°C, độ ẩm cao 92% và có mưa.\n"
    "- Nguy cơ rửa trôi thuốc rất cao. ⛔ Bạn không nên phun thuốc hóa học ngay.\n\n"
    "2. Tư vấn giải pháp\n"
    "- **Ridomil Gold 68WG** (Hoạt chất: Metalaxyl-M + Mancozeb): thời gian cách ly 7 ngày.\n"
    "- Chế phẩm sinh học Trichoderma: pha theo hướng dẫn trên bao bì. 🌿\n"
    "Sau 5 đến 7 ngày, bạn chụp lại ảnh lá để Lavi kiểm tra bệnh có giảm không nhé. "
    "Nhớ ghi ngày phun vào kế hoạch chăm vườn để Lavi nhắc ngày được hái."
)


class TestSplit:
    def test_chunks_follow_sentences_and_stay_under_max(self):
        clean = tts.clean_tts_text(LONG)
        chunks = tts.split_tts_chunks(clean)
        assert len(chunks) >= 3
        assert all(len(c) <= tts.TTS_CHUNK_MAX for c in chunks)
        assert " ".join(chunks) == clean
        assert all(c[-1] in ".!?…:;," for c in chunks)

    def test_very_long_sentence_is_cut_at_comma_or_space(self):
        sentence = ", ".join(["mỗi lá bệnh cần được cắt bỏ"] * 30) + "."
        chunks = tts.split_tts_chunks(sentence)
        assert all(len(c) <= tts.TTS_CHUNK_MAX for c in chunks)
        assert " ".join(chunks).replace("  ", " ") == sentence

    def test_degree_sign_is_read(self):
        assert "17.4 độ C" in tts.clean_tts_text("Nhiệt độ 17.4°C.")

    def test_whole_3000_char_answer_is_read(self):
        text = "Lá cà chua bị mốc sương, bạn cắt bỏ lá bệnh. " * 66
        assert len(tts.clean_tts_text(text[: tts.TTS_MAX_INPUT_CHARS])) > 2900


def _run(coro):
    return asyncio.run(coro)


class TestSynthesis:
    def test_chunks_are_joined_in_order_and_duplicates_read_once(self):
        calls = []

        async def fake(text, voice, rate, first):
            calls.append(text)
            await asyncio.sleep(0.01 * (len(calls) % 3))  # về không theo thứ tự
            return f"<{text[:12]}>".encode()

        text = "Câu một rất rõ ràng. " * 10 + "\n\n" + "Câu một rất rõ ràng. " * 10
        with patch.object(tts, "_synthesize_once", fake):
            audio, voice = _run(tts.synthesize_speech(text))
        chunks = tts.split_tts_chunks(tts.clean_tts_text(text))
        assert audio == b"".join(f"<{c[:12]}>".encode() for c in chunks)
        assert len(calls) == len(set(chunks))
        assert voice == "vi-VN-HoaiMyNeural"

    def test_one_chunk_that_never_works_gives_503_without_partial_audio(self):
        async def fake(text, voice, rate, first):
            if "Ridomil" in text:
                raise RuntimeError("NoAudioReceived")
            return b"ok"

        with patch.object(tts, "_synthesize_once", fake), patch.object(tts, "TTS_TOTAL_BUDGET_S", 1), \
                pytest.raises(tts.TtsUnavailable):
            _run(tts.synthesize_speech(LONG))

    def test_slow_attempt_is_raced_by_a_second_one(self):
        async def fake(text, voice, rate, first):
            if rate == "+0%" and not text.endswith(","):
                await asyncio.sleep(5)  # cách thử đầu bị treo
            return b"A"

        with patch.object(tts, "_synthesize_once", fake), patch.object(tts, "TTS_HEDGE_DELAY_S", 0.05), \
                patch.object(tts, "TTS_BACKUP_VOICE", "off"):
            started = time.perf_counter()
            audio, _ = _run(tts.synthesize_speech("Lá cà chua bị mốc sương."))
        assert audio == b"A"
        assert time.perf_counter() - started < 2

    def test_total_budget_is_respected(self):
        async def fake(text, voice, rate, first):
            await asyncio.sleep(10)
            return b"A"

        with patch.object(tts, "_synthesize_once", fake), patch.object(tts, "TTS_TOTAL_BUDGET_S", 0.5), \
                pytest.raises(tts.TtsUnavailable):
            started = time.perf_counter()
            _run(tts.synthesize_speech(LONG))
        assert time.perf_counter() - started < 3

    def test_cache_makes_second_press_instant_and_retries_only_failed_chunks(self):
        calls = []
        fail = {"on": True}

        async def fake(text, voice, rate, first):
            calls.append(text)
            if fail["on"] and "Ridomil" in text:
                raise RuntimeError("NoAudioReceived")
            return b"x"

        with patch.object(tts, "_synthesize_once", fake), patch.object(tts, "TTS_TOTAL_BUDGET_S", 1):
            with pytest.raises(tts.TtsUnavailable):
                _run(tts.synthesize_speech(LONG))
            fail["on"] = False
            calls.clear()
            _run(tts.synthesize_speech(LONG))
            retried = list(calls)
            calls.clear()
            _run(tts.synthesize_speech(LONG))
        assert retried and all("Ridomil" in c for c in retried)
        assert calls == []

    def test_other_voice_audio_is_not_cached_as_the_chosen_voice(self):
        async def fake(text, voice, rate, first):
            if voice == "vi-VN-HoaiMyNeural":
                raise RuntimeError("NoAudioReceived")
            return b"nam"

        with patch.object(tts, "_synthesize_once", fake):
            _run(tts.synthesize_speech("Lá cà chua bị mốc sương."))
        key = tts.audio_cache.key("Lá cà chua bị mốc sương.", "vi-VN-HoaiMyNeural", "+0%")
        assert tts.audio_cache.get(key) is None

    def test_cache_is_bounded_by_bytes(self):
        cache = tts._AudioCache(max_bytes=10)
        cache.put("a", b"12345")
        cache.put("b", b"12345")
        cache.put("c", b"12345")
        assert cache.get("a") is None and cache.get("c") == b"12345"


def test_endpoint_returns_joined_audio_and_keeps_rate_limit():
    tts_limiter.reset_for_test()

    async def fake(text, voice, rate, first):
        return b"m"

    client = TestClient(app)
    with patch.object(tts, "_synthesize_once", fake), patch.object(tts_limiter, "limit", 2):
        r1 = client.post("/api/v1/agent/tts", json={"text": LONG})
        r2 = client.post("/api/v1/agent/tts", json={"text": LONG})
        r3 = client.post("/api/v1/agent/tts", json={"text": LONG})
    assert r1.status_code == 200 and r1.content == b"m" * len(tts.split_tts_chunks(tts.clean_tts_text(LONG)))
    assert r1.headers["content-type"] == "audio/mpeg"
    assert r2.status_code == 200
    assert r3.status_code == 429
