"""TASK-13: bộ phân loại "lá / không phải lá" quyết định is_ood. Chạy: python -m pytest test_task13_leaf_gate.py -q"""
import io
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.main import app
from app.services.ood_filter import LEAF_GATE_PATH, OODFilter, ood_filter
from app.services.predictor import MODEL_PATH, file_sha256, predictor

client = TestClient(app)
SAMPLES = Path(__file__).resolve().parent / "tests" / "samples"
SHA = file_sha256(MODEL_PATH)


def post(raw: bytes) -> dict:
    res = client.post("/api/v1/predict", files={"file": ("a.jpg", raw, "image/jpeg")}, params={"include_heatmap": "false"})
    assert res.status_code == 200, res.text
    return res.json()


def jpeg(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return buf.getvalue()


def drawn_room() -> Image.Image:
    img = Image.new("RGB", (640, 480), (214, 205, 190))
    d = ImageDraw.Draw(img)
    d.rectangle((0, 330, 640, 480), fill=(139, 105, 75))
    d.rectangle((60, 60, 230, 220), fill=(170, 205, 230), outline=(90, 90, 90), width=6)
    d.rectangle((330, 230, 600, 400), fill=(120, 60, 50))
    return img


@pytest.mark.skipif(ood_filter.method != "leaf_gate", reason="Đang đặt OOD_METHOD hoặc tắt bộ lọc OOD")
def test_gate_is_default_and_reported_in_health():
    h = client.get("/health").json()
    assert h["ood_method"] == "leaf_gate"
    assert h["ood_threshold"] == ood_filter.leaf_gate.threshold


def test_real_leaf_accepted():
    d = post((SAMPLES / "leaf.jpg").read_bytes())
    assert d["is_ood"] is False and d["top1"]["class_code"]
    assert d["leaf_score"] >= d["ood_threshold"]


def test_hand_rejected():
    assert post((SAMPLES / "hand.jpg").read_bytes())["is_ood"] is True


@pytest.mark.parametrize("img", [Image.new("RGB", (224, 224), (34, 139, 34)), drawn_room()], ids=["mau_xanh_tron", "can_phong_ve"])
def test_non_leaf_that_energy_lets_through_is_rejected(img, monkeypatch):
    raw = jpeg(img)
    d = post(raw)
    assert d["is_ood"] is True and d["top1"] is None and d["top3"] == []
    monkeypatch.setattr(ood_filter, "leaf_gate", None)
    monkeypatch.setattr(ood_filter, "energy_threshold", -2.5)
    assert post(raw)["is_ood"] is False, "Cách cũ để lọt ảnh này: nếu không còn lọt thì test mất ý nghĩa"


@pytest.mark.parametrize("color", [(144, 200, 120), (20, 70, 25), (200, 190, 60), (180, 40, 40), (128, 128, 128)])
def test_flat_color_is_rejected(color):
    assert post(jpeg(Image.new("RGB", (640, 480), color)))["is_ood"] is True


def test_same_decision_with_and_without_heatmap():
    img = Image.open(SAMPLES / "leaf.jpg")
    a, b = predictor.predict(img, include_heatmap=True), predictor.predict(img, include_heatmap=False)
    assert a["leaf_score"] == pytest.approx(b["leaf_score"], abs=1e-3)
    assert a["gradcam_base64"] and b["gradcam_base64"] is None


def test_env_energy_turns_gate_off(monkeypatch):
    monkeypatch.setenv("OOD_METHOD", "energy")
    monkeypatch.setenv("OOD_ENERGY_THRESHOLD", "-2.5")
    f = OODFilter()
    f.enable_leaf_gate(SHA)
    assert (f.method, f.active_threshold) == ("energy", -2.5)


def test_energy_threshold_off_disables_everything(monkeypatch):
    monkeypatch.delenv("OOD_METHOD", raising=False)
    monkeypatch.setenv("OOD_ENERGY_THRESHOLD", "off")
    f = OODFilter()
    f.enable_leaf_gate(SHA)
    assert (f.method, f.active_threshold) == ("off", None)


@pytest.mark.parametrize("case", ["model_khac", "thieu_file", "file_hong"])
def test_falls_back_to_energy(case, monkeypatch, tmp_path):
    monkeypatch.delenv("OOD_METHOD", raising=False)
    monkeypatch.setenv("OOD_ENERGY_THRESHOLD", "-2.5")
    path, sha = LEAF_GATE_PATH, SHA
    if case == "model_khac":
        sha = "0" * 64
    else:
        path = tmp_path / "gate.json"
        if case == "file_hong":
            path.write_text("{", encoding="utf-8")
    f = OODFilter()
    f.enable_leaf_gate(sha, path)
    assert f.method == "energy"


def test_gate_file_matches_shipped_model():
    g = json.loads(LEAF_GATE_PATH.read_text(encoding="utf-8"))
    predictor.predict(Image.open(SAMPLES / "leaf.jpg"), include_heatmap=False)
    assert g["model_sha256"] == SHA and len(g["weights"]) == predictor._features.numel()
