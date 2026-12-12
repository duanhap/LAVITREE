"""
TASK-44: ai-service trả thêm metadata giám sát (energy_score, vegetation_ratio,
model_version, ood_threshold), /health có thông tin model, CORS không còn "*".
Chạy: cd backend/ai-service && python -m pytest test_task44_monitoring.py -q
"""
import io
import sys
from pathlib import Path

import pytest
from PIL import Image
from fastapi.testclient import TestClient

if sys.stdout.encoding.lower() != "utf-8":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass

from app.main import app, parse_cors_origins
from app.services import predictor as predictor_module
from app.services.predictor import predictor, compute_model_version
from app.services.ood_filter import ood_filter

client = TestClient(app)
BASE_DIR = Path(__file__).resolve().parent
SAMPLE_LEAF = BASE_DIR / "tests" / "samples" / "leaf.jpg"

NEW_FIELDS = ("energy_score", "vegetation_ratio", "model_version", "ood_threshold", "ood_method", "leaf_score")


def _leaf_bytes() -> bytes:
    if SAMPLE_LEAF.exists():
        return SAMPLE_LEAF.read_bytes()
    buf = io.BytesIO()
    Image.new("RGB", (224, 224), color=(34, 139, 34)).save(buf, format="JPEG")
    return buf.getvalue()


def _post(img: bytes, **params):
    return client.post(
        "/api/v1/predict",
        files={"file": ("leaf.jpg", img, "image/jpeg")},
        params={"include_heatmap": "false", **params},
    )


def _assert_monitoring_fields(data: dict):
    for k in NEW_FIELDS:
        assert k in data, f"thiếu trường {k}"
    assert isinstance(data["energy_score"], float)
    assert 0.0 <= data["vegetation_ratio"] <= 1.0
    # làm tròn 4 chữ số
    assert round(data["energy_score"], 4) == data["energy_score"]
    assert round(data["vegetation_ratio"], 4) == data["vegetation_ratio"]
    assert data["model_version"] == predictor.model_version
    assert data["ood_threshold"] == ood_filter.active_threshold
    assert data["ood_method"] == ood_filter.method
    # không trả ảnh trong các trường giám sát
    assert "base64" not in str({k: data[k] for k in NEW_FIELDS})


def test_predict_returns_energy_vegetation_model_version(monkeypatch):
    monkeypatch.setattr(ood_filter, "leaf_gate", None)  # kiểm nhánh dự phòng Energy Score; leaf_gate ở test_task13
    # Nhánh không OOD: tắt ngưỡng để chắc chắn đi nhánh in-distribution
    old = ood_filter.energy_threshold
    try:
        ood_filter.energy_threshold = None
        res = _post(_leaf_bytes())
        assert res.status_code == 200
        data = res.json()
        assert data["is_ood"] is False
        assert data["top1"] is not None
        _assert_monitoring_fields(data)
        assert data["ood_threshold"] is None

        # Nhánh OOD thật: đặt ngưỡng rất cao để mọi ảnh đều là OOD
        ood_filter.energy_threshold = 1e9
        res = _post(_leaf_bytes())
        assert res.status_code == 200
        data = res.json()
        assert data["is_ood"] is True
        assert data["top1"] is None
        _assert_monitoring_fields(data)
        assert data["ood_threshold"] == 1e9
        # Các trường cũ vẫn còn
        for k in ("success", "top3", "is_uncertain", "warning_message", "gradcam_base64", "inference_time_ms"):
            assert k in data
    finally:
        ood_filter.energy_threshold = old


def test_evaluate_does_not_recompute(monkeypatch):
    """energy/vegetation chỉ được tính 1 lần mỗi request (ở OODFilter.evaluate)."""
    from app.services import ood_filter as ood_mod
    calls = {"energy": 0, "veg": 0}
    real_e, real_v = ood_mod.calculate_energy_score, ood_mod.calculate_vegetation_ratio

    def count_e(*a, **k):
        calls["energy"] += 1
        return real_e(*a, **k)

    def count_v(*a, **k):
        calls["veg"] += 1
        return real_v(*a, **k)

    monkeypatch.setattr(ood_mod, "calculate_energy_score", count_e)
    monkeypatch.setattr(ood_mod, "calculate_vegetation_ratio", count_v)
    assert _post(_leaf_bytes()).status_code == 200
    assert calls == {"energy": 1, "veg": 1}


def test_model_version_stable_and_from_env(monkeypatch):
    # Ổn định giữa 2 lần gọi
    v1 = _post(_leaf_bytes()).json()["model_version"]
    v2 = _post(_leaf_bytes()).json()["model_version"]
    assert v1 == v2 == predictor.model_version

    # Không có env -> sha256: + 12 hex của file trọng số
    monkeypatch.delenv("MODEL_VERSION", raising=False)
    auto = compute_model_version(predictor_module.MODEL_PATH)
    assert auto.startswith("sha256:") and len(auto) == len("sha256:") + 12
    assert compute_model_version(predictor_module.MODEL_PATH) == auto

    # Có env -> dùng env
    monkeypatch.setenv("MODEL_VERSION", "resnet18-2026-12")
    assert compute_model_version(predictor_module.MODEL_PATH) == "resnet18-2026-12"
    # Env rỗng -> quay về hash
    monkeypatch.setenv("MODEL_VERSION", "   ")
    assert compute_model_version(predictor_module.MODEL_PATH) == auto


def test_health_includes_model_info():
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert data["model_loaded"] is True
    assert data["model_version"] == predictor.model_version
    assert "ood_threshold" in data
    assert data["num_classes"] == 38


def test_cors_not_wildcard_by_default():
    # Mặc định (không đặt AI_CORS_ORIGINS) -> danh sách rỗng
    assert parse_cors_origins(None) == []
    assert parse_cors_origins("") == []
    # "*" bị loại bỏ kể cả khi cấu hình nhầm
    assert parse_cors_origins("*") == []
    assert parse_cors_origins("http://a.test, *, http://b.test") == ["http://a.test", "http://b.test"]

    # Trình duyệt gửi preflight từ origin lạ -> không có header cho phép
    res = client.options(
        "/api/v1/predict",
        headers={"Origin": "http://evil.example", "Access-Control-Request-Method": "POST"},
    )
    assert res.headers.get("access-control-allow-origin") is None
    res = client.get("/health", headers={"Origin": "http://evil.example"})
    assert res.status_code == 200
    assert res.headers.get("access-control-allow-origin") is None

    # Gọi server-to-server (không có Origin, như Core HttpClient) vẫn bình thường
    assert client.get("/health").status_code == 200
    assert _post(_leaf_bytes()).status_code == 200


def test_mock_ood_branch_has_same_shape(monkeypatch):
    res = _post(_leaf_bytes(), mock_ood="true")
    assert res.status_code == 200
    data = res.json()
    assert data["is_ood"] is True
    for k in NEW_FIELDS:
        assert k in data
