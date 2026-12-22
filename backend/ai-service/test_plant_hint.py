"""UAT 22/12: người dùng chọn trước cây thì chỉ xét các bệnh của cây đó."""
from pathlib import Path
from PIL import Image
from fastapi.testclient import TestClient

from app.main import app
from app.services.predictor import predictor

SAMPLE_LEAF = Path(__file__).resolve().parent / "tests" / "samples" / "leaf.jpg"


def test_plant_keys_cover_14_plants():
    keys = predictor.plant_keys
    assert len(keys) == 14
    assert "Grape" in keys and "Corn_(maize)" in keys


def test_chosen_plant_restricts_top1_and_top3():
    img = Image.open(SAMPLE_LEAF)
    free = predictor.predict(img, include_heatmap=False)
    assert free["plant_hint"] is None
    assert free["auto_class_code"] == free["top1"]["class_code"]
    for plant in ["Grape", "Tomato", "Blueberry"]:
        res = predictor.predict(img, include_heatmap=False, plant=plant)
        assert res["top1"]["class_code"].startswith(plant + "___")
        assert all(t["class_code"].startswith(plant + "___") for t in res["top3"])
        assert abs(sum(t["confidence"] for t in res["top3"]) - 1.0) < 1e-3 or len(res["top3"]) == 3
        assert res["plant_hint"] == plant
        # cây máy tự nhận không đổi theo lựa chọn
        assert res["auto_class_code"] == free["auto_class_code"]
        assert res["auto_plant_name"] == free["top1"]["plant_name"]
    # Việt quất chỉ có 1 lớp
    assert len(predictor.predict(img, include_heatmap=False, plant="Blueberry")["top3"]) == 1


def test_plant_scores_ignore_the_chosen_plant():
    img = Image.open(SAMPLE_LEAF)
    free = predictor.predict(img, include_heatmap=False)
    assert free["plant_scores"] == []
    grape = predictor.predict(img, include_heatmap=False, plant="Grape")
    tomato = predictor.predict(img, include_heatmap=False, plant="Tomato")
    assert grape["plant_scores"] == tomato["plant_scores"]
    scores = [s["confidence"] for s in grape["plant_scores"]]
    assert len(scores) == 3 and scores == sorted(scores, reverse=True) and sum(scores) <= 1.0001
    assert grape["plant_scores"][0]["plant"] == free["auto_class_code"].split("___")[0]


def test_chosen_plant_does_not_bypass_ood():
    hand = Image.open(SAMPLE_LEAF.parent / "hand.jpg")
    assert predictor.predict(hand, include_heatmap=False, plant="Grape")["is_ood"] is True


def test_endpoint_rejects_unknown_plant():
    client = TestClient(app)
    with open(SAMPLE_LEAF, "rb") as f:
        r = client.post("/api/v1/predict?plant=Banana&include_heatmap=false", files={"file": ("leaf.jpg", f, "image/jpeg")})
    assert r.status_code == 400
    with open(SAMPLE_LEAF, "rb") as f:
        r = client.post("/api/v1/predict?plant=Grape&include_heatmap=false", files={"file": ("leaf.jpg", f, "image/jpeg")})
    assert r.status_code == 200 and r.json()["plant_hint"] == "Grape"
