"""Hỏi chăm sóc chung thì không lạc sang bệnh của kế hoạch tự gắn (web thật 23/12: tưới nhỏ giọt -> nhện đỏ)."""
from unittest.mock import patch

import pytest

import test_lavi_dates_harvest as base
from app.agent.care_question import is_general_care_question
from app.agent.react_agent import ReActAgent
from app.agent.resilience import circuit_breaker

MITES = "Tomato___Spider_mites Two-spotted_spider_mite"


@pytest.mark.parametrize("message", [
    "Cho tôi hướng dẫn hệ thống tưới nhỏ giọt cho cà chua",
    "huong dan tuoi nho giot cho ca chua",
    "Tưới phun mưa cho cà chua được không?",
    "cà chua bón phân thế nào",
    "làm giàn cho cà chua cao bao nhiêu",
    "Trồng cà chua khoảng cách bao nhiêu?",
])
def test_general_care(message):
    assert is_general_care_question(message)


@pytest.mark.parametrize("message", [
    None, "", "tưới thế nào cho đỡ nhện đỏ", "vườn tôi bị sao", "phun thuốc gì cho cà chua", "hôm nay có cần tưới không",
    "tỉa lá bệnh xong làm gì", "lá vàng có phải do thiếu phân bón", "ca chua bi dom la tuoi the nao",
    "dời bước tưới sang mai", "tưới Ridomil vào gốc được không", "cà chua tươi để được mấy ngày",
])
def test_anything_about_health_or_schedule_keeps_the_old_path(message):
    assert not is_general_care_question(message)


def _prompt(message, conv, **kwargs):
    circuit_breaker.reset()
    seen = []

    def fake_gemini(**kwargs):
        seen.append(kwargs["contents"][-1]["parts"][0].get("text", ""))
        return base._Resp("Bạn đặt dây tưới dọc theo luống.")

    plan = {**base._full_plan(), "title": "Vườn cà chua", "plant_name": "Cà chua", "disease_code": MITES, "disease_name_vi": "Nhện đỏ"}
    with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick", return_value=[{"id": base.PLAN_A, "title": "Vườn cà chua", "plant_name": "Cà chua"}]), \
            patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=plan), \
            patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
            patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake_gemini):
        ReActAgent(max_iterations=2).run(message=message, conversation_id=conv, owner_id=f"user:{base.USER}", **kwargs)
    return seen[0]


@pytest.mark.parametrize("message", ["hướng dẫn tưới nhỏ giọt cho cà chua", "vườn cà chua nên bón phân thế nào"])
def test_plan_disease_is_not_the_diagnosis_but_harvest_date_stays(message):
    prompt = _prompt(message, f"care-{len(message)}")
    assert "Mã bệnh chẩn đoán" not in prompt and "CHĂM SÓC CHUNG" in prompt
    assert "Số ngày dự kiến đến kỳ thu hoạch" in prompt or "SẮP HÁI" in prompt


def test_asking_for_treatment_still_uses_the_plan_disease():
    prompt = _prompt("cà chua của tôi nên xử lý thế nào", "care-treat")
    assert f"Mã bệnh chẩn đoán: {MITES}" in prompt and "CHĂM SÓC CHUNG" not in prompt


def test_disease_from_the_plan_or_the_question_is_not_called_a_photo_result():
    """Web thật 23/12: không gửi ảnh mà Lavi viết "Theo kết quả nhận diện ảnh, vườn cà chua của bạn..."."""
    from_plan = _prompt("cà chua của tôi nên xử lý thế nào", "origin-plan")
    assert "lấy từ kế hoạch chăm vườn. Lượt này KHÔNG có ảnh" in from_plan
    from_text = _prompt("cà chua bị mốc sương thì làm gì", "origin-text")
    assert "do người dùng tự nêu trong câu hỏi. Lượt này KHÔNG có ảnh" in from_text


def test_attached_disease_is_not_called_a_photo_result_of_this_turn():
    # Mã bệnh gắn kèm có thể từ Sổ tay (web thật 24/12) hoặc lần khám trước: nói trung tính, không bảo lượt này có ảnh
    prompt = _prompt("cà chua của tôi nên xử lý thế nào", "origin-photo", disease_code=MITES)
    assert "từ Sổ tay hoặc từ lần khám trước. Lượt này KHÔNG có ảnh" in prompt
