"""Việc 2b: Gemini nhận cây, chỉ trả mã cây, lỗi thì 503 để Core giữ kết quả cũ."""
import base64
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

TEST_ENV = {"INTERNAL_API_SECRET": "khoa-test", "GEMINI_API_KEY": None, "GOOGLE_API_KEY": None}

URL = "/internal/plant-check"
KEY = {"X-Internal-Key": "khoa-test"}
BODY = {"image_base64": base64.b64encode(b"anh").decode(), "mime_type": "image/jpeg"}


def fake(text=None, error=None):
    calls = []

    def generate_content(**kwargs):
        calls.append(kwargs)
        if error:
            raise error
        return SimpleNamespace(text=text)

    client = SimpleNamespace(is_available=lambda: True, model_name="m", _client=SimpleNamespace(models=SimpleNamespace(generate_content=generate_content)))
    return client, calls


def test_answer_has_only_plant_and_confidence():
    from app.agent.plant_check import check_plant

    client, calls = fake(json.dumps({"plant": "Tamarillo", "choice": "other", "confidence": 1.7}))
    assert check_plant(b"anh", "image/jpeg", client) == {"choice": "other", "confidence": 1.0}
    assert len(calls) == 1 and calls[0]["contents"][0].inline_data.data == b"anh"


@pytest.mark.parametrize("text", ['{"plant":"x","choice":"Banana","confidence":1}', "không phải json", None, "{}"])
def test_bad_answer_is_none(text):
    from app.agent.plant_check import check_plant

    assert check_plant(b"anh", "image/jpeg", fake(text)[0]) is None


def test_error_is_none_after_two_calls():
    from app.agent.plant_check import check_plant

    client, calls = fake(error=RuntimeError("503 unavailable"))
    assert check_plant(b"anh", "image/jpeg", client) is None
    assert len(calls) == 2


@pytest.mark.parametrize("first", ["loi", "cham"])
def test_second_call_saves_a_failed_or_slow_first(monkeypatch, first):
    import threading
    import time

    from app.agent import plant_check

    monkeypatch.setattr(plant_check, "SECOND_CALL_AFTER_SECONDS", 0.05)
    release, calls = threading.Event(), []

    def generate_content(**kwargs):
        calls.append(1)
        if len(calls) == 1:
            if first == "loi":
                raise RuntimeError("503")
            release.wait(5)
        return SimpleNamespace(text='{"plant":"x","choice":"other","confidence":0.9}')

    client = SimpleNamespace(is_available=lambda: True, model_name="m", _client=SimpleNamespace(models=SimpleNamespace(generate_content=generate_content)))
    start = time.monotonic()
    assert plant_check.check_plant(b"anh", "image/jpeg", client)["choice"] == "other"
    assert time.monotonic() - start < 3 and len(calls) == 2
    release.set()


def test_plants_match_core():
    import re
    from pathlib import Path

    from app.agent.plant_check import PLANTS

    dto = Path(__file__).resolve().parents[1] / "core-api/src/Lavitree.Application/DTOs/DiagnosisDtos.cs"
    if not dto.exists():
        pytest.skip("không có mã nguồn Core")
    block = dto.read_text(encoding="utf-8").split("class PlantHints", 1)[1].split("};", 1)[0]
    assert set(re.findall(r'\["([^"]+)"\]\s*=', block)) == set(PLANTS)


def test_endpoint(monkeypatch):
    import app.main as main

    http = TestClient(main.app)  # không dùng "with": không chạy lifespan nạp RAG
    assert http.post(URL, json=BODY).status_code == 401
    assert http.post(URL, json={**BODY, "mime_type": "image/bmp"}, headers=KEY).status_code == 422
    assert http.post(URL, json={**BODY, "image_base64": "@@"}, headers=KEY).status_code == 422
    monkeypatch.setattr(main, "check_plant", lambda image, mime: {"choice": "Grape", "confidence": 0.9} if image == b"anh" else None)
    ok = http.post(URL, json=BODY, headers=KEY)
    assert ok.status_code == 200 and ok.json() == {"choice": "Grape", "confidence": 0.9}
    monkeypatch.setattr(main, "check_plant", lambda image, mime: None)
    assert http.post(URL, json=BODY, headers=KEY).status_code == 503
