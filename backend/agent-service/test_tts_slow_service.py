"""
fix/tts-prod-slow: dịch vụ giọng đọc chậm và hay từ chối như đo được ngày 15/12/2026 (giọng tiếng Việt bị từ chối sau
~3 giây, giọng khác vẫn chạy). Thời gian trong bài kiểm thử được thu nhỏ 100 lần.
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import random
import subprocess
import sys
import types
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.agent import tts
from app.agent.auth import tts_limiter
from app.main import app
from test_tts_long import LONG

HOAI_MY, NAM_MINH = tts.VOICES
BACKUP = tts.DEFAULT_BACKUP_VOICES
CHUNKS = tts.split_tts_chunks(tts.clean_tts_text(LONG))
SCALE = 0.01


@pytest.fixture(autouse=True)
def scaled_clock(monkeypatch):
    for name in ("TTS_HEDGE_DELAY_S", "TTS_ATTEMPT_TIMEOUT_S", "TTS_FIRST_AUDIO_TIMEOUT_S", "TTS_RETRY_PAUSE_S",
                 "TTS_BACKUP_AFTER_S", "TTS_ONE_VOICE_WAIT_S"):
        monkeypatch.setattr(tts, name, getattr(tts, name) * SCALE)
    # Giới hạn tối thiểu 1 giây cho mỗi lần thử không ảnh hưởng: dịch vụ giả luôn trả lời nhanh hơn thế
    monkeypatch.setattr(tts, "TTS_BACKUP_VOICE", "off")
    monkeypatch.setattr(tts_limiter, "limit", 30)


class SlowService:
    """Từ chối sau 3 giây với xác suất `reject`, nhận thì trả âm thanh sau 1-7 giây. `healthy`: giọng luôn chạy."""

    def __init__(self, reject: float, healthy=(), seed=1):
        self.reject, self.healthy, self.rnd = reject, healthy, random.Random(seed)
        self.calls, self.open, self.max_open = [], 0, 0

    async def __call__(self, text, voice, rate, first):
        self.calls.append((text, voice))
        self.open += 1
        self.max_open = max(self.max_open, self.open)
        try:
            if voice not in self.healthy and self.rnd.random() < self.reject:
                await asyncio.sleep(3 * SCALE)
                raise RuntimeError("ConnectionClosedBeforeAudio")
            await asyncio.sleep(self.rnd.uniform(1, 7) * SCALE)
            return f"<{voice}|{text}>".encode()
        finally:
            self.open -= 1


def listen(service, text=LONG, budget=60.0, voice=HOAI_MY):
    """Một lần bấm nghe. Trả về (các sự kiện, giây tới đoạn đầu, đã quy về thời gian thật)."""

    async def go():
        loop = asyncio.get_running_loop()
        started, first, events = loop.time(), None, []
        async for e in tts.stream_speech(tts.SpeechJob(text, voice, None, budget * SCALE)):
            if e["type"] == "chunk" and first is None:
                first = (loop.time() - started) / SCALE
            events.append(e)
        return events, first

    with patch.object(tts, "_synthesize_once", service):
        return asyncio.run(go())


def spoken(events):
    return [base64.b64decode(e["audio"]).decode() for e in events if e["type"] == "chunk"]


def test_slow_service_one_press_reads_everything_in_order():
    for seed in range(5):
        tts.audio_cache.clear()
        tts.voice_health.clear()
        events, _ = listen(SlowService(reject=0.5, seed=seed), budget=200)
        assert events[0] == {"type": "start", "chunks": len(CHUNKS)} and events[-1] == {"type": "end"}
        assert [e["index"] for e in events if e["type"] == "chunk"] == list(range(len(CHUNKS)))
        for chunk, audio in zip(CHUNKS, spoken(events)):
            assert chunk.rstrip(".!?…:;, ") in audio


def test_first_chunk_is_sent_before_the_rest_is_ready():
    async def service(text, voice, rate, first):
        await asyncio.sleep(0.01 if text.startswith(CHUNKS[0][:20]) else 0.3)
        return b"x"

    async def go():
        loop = asyncio.get_running_loop()
        times = []
        async for e in tts.stream_speech(tts.SpeechJob(LONG, HOAI_MY, None, 5)):
            times.append((e["type"], loop.time()))
        return times

    with patch.object(tts, "_synthesize_once", service):
        times = asyncio.run(go())
    chunks = [t for kind, t in times if kind == "chunk"]
    assert chunks[1] - chunks[0] > 0.15


def test_chunk_that_never_works_stops_there_and_is_never_skipped():
    bad = next(i for i, c in enumerate(CHUNKS) if "không nên phun" in c)

    async def service(text, voice, rate, first):
        if "không nên phun" in text:
            raise RuntimeError("ConnectionClosedBeforeAudio")
        return text.encode()

    events, _ = listen(service, budget=30)
    assert [e["index"] for e in events if e["type"] == "chunk"] == list(range(bad))
    assert events[-1] == {"type": "error"}


def test_dead_vietnamese_voice_without_backup_ends_in_an_error_within_the_budget():
    service = SlowService(reject=1.0)
    events, first = listen(service, budget=60)
    assert first is None and events[-1] == {"type": "error"}
    # Không dồn dập: ít hơn 8 kết nối cùng lúc và dưới ~2,5 lần gọi mỗi giây
    assert service.max_open <= tts.TTS_PARALLEL * tts.TTS_INFLIGHT_PER_CHUNK
    assert len(service.calls) < 60 * 2.5


@pytest.mark.parametrize("voice,expected", [(HOAI_MY, "Emma"), (NAM_MINH, "Brian")])
def test_dead_vietnamese_voice_with_backup_reads_everything(monkeypatch, voice, expected):
    monkeypatch.setattr(tts, "TTS_BACKUP_VOICE", BACKUP)
    healthy = tuple(BACKUP.split(","))
    events, first = listen(SlowService(reject=1.0, healthy=healthy), voice=voice)
    assert events[-1] == {"type": "end"} and first < 30
    assert all(expected in s for s in spoken(events))
    # Lần bấm sau đi thẳng giọng dự phòng, và bài cũ lấy từ bộ nhớ đệm
    again = SlowService(reject=1.0, healthy=healthy)
    assert listen(again, voice=voice)[0][-1] == {"type": "end"} and again.calls == []
    other = SlowService(reject=1.0, healthy=healthy)
    listen(other, text="Bạn tỉa bớt lá gốc cho thoáng.", voice=voice)
    assert expected in other.calls[0][1]


def test_backup_is_not_used_while_the_chosen_voice_works(monkeypatch):
    monkeypatch.setattr(tts, "TTS_BACKUP_VOICE", BACKUP)
    calls = []

    async def service(text, voice, rate, first):
        calls.append(voice)
        return b"x"  # có tiếng trước TTS_BACKUP_AFTER_S

    listen(service)
    assert calls and not any("Multilingual" in v for v in calls)


def test_slow_chosen_voice_is_overtaken_by_the_backup(monkeypatch):
    """Đo 19/12/2026: giọng Việt hỏng 3/4 lần gọi nên người nghe phải chờ tới ~20 giây. Nay tối đa 0,5 giây + thời gian của giọng dự phòng."""
    monkeypatch.setattr(tts, "TTS_BACKUP_VOICE", BACKUP)

    async def service(text, voice, rate, first):
        if "Emma" in voice:
            return b"x"
        await asyncio.sleep(20 * SCALE)
        raise RuntimeError("ConnectionClosedBeforeAudio")

    events, first = listen(service)
    assert events[-1] == {"type": "end"} and first < 10  # 0,5 giây cộng sai số đồng hồ của máy kiểm thử
    assert {e["voice"] for e in events if e["type"] == "chunk"} == {"en-US-EmmaMultilingualNeural"}


def test_prepared_answer_starts_from_cache(monkeypatch):
    monkeypatch.setattr(tts, "TTS_BACKUP_VOICE", BACKUP)
    calls = []

    async def service(text, voice, rate, first):
        calls.append(text)
        if "Emma" not in voice:
            raise RuntimeError("ConnectionClosedBeforeAudio")
        return b"x"

    with patch.object(tts, "_synthesize_once", service):
        with TestClient(app) as client:
            r = client.post("/api/v1/agent/tts", json={"text": LONG, "prepare": True})
            assert r.status_code == 202 and r.content == b""
            assert client.post("/api/v1/agent/tts", json={"text": "***", "prepare": True}).status_code == 202
    assert calls and all(any(t.startswith(c[:20]) for c in CHUNKS[: tts.TTS_PREPARE_CHUNKS]) for t in calls)
    calls.clear()
    # Hết hạn "giọng chính đang hỏng" thì bài đã đọc sẵn vẫn phát từ bộ nhớ đệm
    tts.voice_health.clear()
    listen(service)
    assert not any(t.startswith(CHUNKS[0][:20]) for t in calls)


def test_chosen_voice_gets_another_chance_later(monkeypatch):
    for _ in range(tts.TTS_VOICE_DOWN_AFTER):
        tts.voice_health.failed(HOAI_MY)
    assert tts.voice_health.is_down(HOAI_MY)
    now = tts.time.monotonic()
    monkeypatch.setattr(tts.time, "monotonic", lambda: now + tts.TTS_VOICE_DOWN_S + 1)
    assert not tts.voice_health.is_down(HOAI_MY)


def test_many_listeners_share_one_connection_cap(monkeypatch):
    monkeypatch.setattr(tts, "TTS_MAX_CONNECTIONS", 5)
    service = SlowService(reject=0.3)

    async def one(n):
        return [e async for e in tts.stream_speech(tts.SpeechJob(f"Người {n}. {LONG}", HOAI_MY, None, 5))]

    async def go():
        return await asyncio.gather(*[one(n) for n in range(4)])

    with patch.object(tts, "_synthesize_once", service):
        results = asyncio.run(go())
    assert service.max_open <= 5 and all(r[-1] == {"type": "end"} for r in results)


def test_listener_leaving_cancels_the_remaining_work():
    service = SlowService(reject=0.0)

    async def go():
        stream = tts.stream_speech(tts.SpeechJob(LONG, HOAI_MY, None, 5))
        async for e in stream:
            if e["type"] == "chunk":
                break
        await stream.aclose()
        n = len(service.calls)
        await asyncio.sleep(0.1)
        return n

    with patch.object(tts, "_synthesize_once", service):
        assert asyncio.run(go()) == len(service.calls) and service.open == 0


def test_ping_keeps_the_connection_alive_while_waiting(monkeypatch):
    monkeypatch.setattr(tts, "TTS_PING_S", 0.01)
    events, _ = listen(SlowService(reject=0.0), text="Lá cà chua bị mốc sương.", budget=500)
    assert {"type": "ping"} in events


def test_library_does_not_retry_on_its_own():
    seen = {}

    class Communicate:
        def __init__(self, text, **kw):
            seen.update(kw)

        async def stream(self):
            yield {"type": "audio", "data": b"x"}

    with patch.dict(sys.modules, {"edge_tts": types.SimpleNamespace(Communicate=Communicate)}):
        assert asyncio.run(tts._synthesize_once("a", HOAI_MY, "+0%", 1)) == b"x"
    assert seen["max_retries"] == 0


def test_backup_is_on_by_default_and_off_disables_it():
    script = ("import app.agent.tts as t; print(t.backup_voice(t.VOICES[0]), t.backup_voice(t.VOICES[1]))")
    results = {}
    for value in (None, "", "off", "en-US-AvaMultilingualNeural"):
        env = {k: v for k, v in os.environ.items() if k != "TTS_BACKUP_VOICE"}
        if value is not None:
            env["TTS_BACKUP_VOICE"] = value
        results[value] = subprocess.run([sys.executable, "-c", script], env=env, capture_output=True, text=True).stdout.strip()
    default = "en-US-EmmaMultilingualNeural en-US-BrianMultilingualNeural"
    assert results[None] == results[""] == default
    assert results["off"] == "None None"
    assert results["en-US-AvaMultilingualNeural"] == "en-US-AvaMultilingualNeural en-US-AvaMultilingualNeural"


def test_whole_answer_is_read_by_one_voice(monkeypatch):
    """UAT 22/12: đang nghe thì đổi giọng. Dù giọng chính lúc được lúc không, cả bài chỉ có một giọng."""
    monkeypatch.setattr(tts, "TTS_BACKUP_VOICE", BACKUP)
    healthy = tuple(BACKUP.split(","))
    used = set()
    for seed in range(12):
        for reject in (0.1, 0.6):
            tts.audio_cache.clear()
            tts.voice_health.clear()
            events, first = listen(SlowService(reject=reject, healthy=healthy, seed=seed), budget=200)
            voices = [e["voice"] for e in events if e["type"] == "chunk"]
            assert events[-1] == {"type": "end"} and len(voices) == len(CHUNKS)
            assert len(set(voices)) == 1, voices
            used.add(voices[0])
    assert "en-US-EmmaMultilingualNeural" in used and NAM_MINH not in used


def test_one_late_failure_moves_the_whole_answer_to_the_backup(monkeypatch):
    monkeypatch.setattr(tts, "TTS_BACKUP_VOICE", BACKUP)

    async def service(text, voice, rate, first):
        if voice == HOAI_MY and text.startswith(CHUNKS[-1][:15]):
            raise RuntimeError("ConnectionClosedBeforeAudio")
        return b"x"

    events, _ = listen(service)
    assert [e["voice"] for e in events if e["type"] == "chunk"] == ["en-US-EmmaMultilingualNeural"] * len(CHUNKS)
    with patch.object(tts, "_synthesize_once", service):
        assert asyncio.run(tts.synthesize_speech(LONG, HOAI_MY))[1] == "en-US-EmmaMultilingualNeural"


def test_backup_down_still_reads_with_the_chosen_voice(monkeypatch):
    monkeypatch.setattr(tts, "TTS_BACKUP_VOICE", BACKUP)

    async def service(text, voice, rate, first):
        if voice != HOAI_MY:
            raise RuntimeError("ConnectionClosedBeforeAudio")
        await asyncio.sleep(tts.TTS_ONE_VOICE_WAIT_S * 1.5)  # quá hạn chờ nhưng vẫn là giọng duy nhất đọc được
        return b"x"

    events, _ = listen(service, budget=300)
    assert {e["voice"] for e in events if e["type"] == "chunk"} == {HOAI_MY} and events[-1] == {"type": "end"}


def test_units_are_spelled_out_but_product_names_are_not():
    clean = tts.clean_tts_text("Pha 30g Ridomil Gold 68WG cho bình 16L nước, hoặc 25 ml. Nhiệt độ 17.4°C.")
    assert clean == "Pha 30 gam Ridomil Gold 68WG cho bình 16 lít nước, hoặc 25 mi li lít. Nhiệt độ 17.4 độ C."


class TestEndpoint:
    def test_one_long_answer_counts_as_one_request(self):
        async def service(text, voice, rate, first):
            return text.encode()

        client = TestClient(app)
        tts_limiter.reset_for_test()
        with patch.object(tts, "_synthesize_once", service), patch.object(tts_limiter, "limit", 2):
            answers = [client.post("/api/v1/agent/tts", json={"text": LONG, "stream": True}) for _ in range(3)]
        assert [a.status_code for a in answers] == [200, 200, 429]
        assert answers[0].headers["content-type"].startswith("application/x-ndjson")
        assert answers[0].headers["x-accel-buffering"] == "no"
        events = [json.loads(x) for x in answers[0].text.splitlines()]
        assert spoken(events) == CHUNKS and events[-1] == {"type": "end"}

    def test_nothing_to_read_is_400(self):
        assert TestClient(app).post("/api/v1/agent/tts", json={"text": "⛔ 🌿", "stream": True}).status_code == 400


def test_press_while_preparing_waits_for_the_same_work(monkeypatch):
    monkeypatch.setattr(tts, "TTS_BACKUP_VOICE", BACKUP)
    calls = []

    async def service(text, voice, rate, first):
        calls.append(text)
        await asyncio.sleep(0.003)
        return b"x"

    async def go():
        prepare = asyncio.create_task(tts.prepare_speech(tts.SpeechJob(LONG, HOAI_MY, None, 5)))
        await asyncio.sleep(0.001)
        events = [e async for e in tts.stream_speech(tts.SpeechJob(LONG, HOAI_MY, None, 5))]
        await prepare
        return events

    monkeypatch.setattr(tts, "TTS_BACKUP_AFTER_S", 1)
    monkeypatch.setattr(tts, "TTS_HEDGE_DELAY_S", 1)
    with patch.object(tts, "_synthesize_once", service):
        events = asyncio.run(go())
    assert events[-1] == {"type": "end"} and tts._preparing == {}
    assert calls.count(CHUNKS[0]) == 1
