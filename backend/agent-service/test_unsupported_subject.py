"""Cây / bệnh sổ tay không có: trả lời cố định ngay, không gọi Gemini, có nút hỏi chuyên gia."""
from unittest.mock import patch

import pytest

from app.agent.gemini_client import gemini_client
from app.agent.guardrails import DRAFT_RECOMMENDATION_TAG
from app.agent.react_agent import ReActAgent
from app.agent.unsupported import unsupported_subject
from app.observability.metrics import is_llm_trace


@pytest.mark.parametrize("message,expected", [
    ("Lúa bị đạo ôn chữa thế nào?", "bệnh đạo ôn trên cây lúa"),
    ("Nhà tôi trồng lúa bị gỉ sắt", "bệnh trên cây lúa"),
    ("Sầu riêng bị nhện đỏ", "bệnh trên cây sầu riêng"),
    ("Sầu riêng bị xì mủ", "bệnh xì mủ trên cây sầu riêng"),
    ("Cây điều bị thối", "bệnh trên cây điều"),
    ("Bắp cải bị thối nhũn", "bệnh thối nhũn trên cây bắp cải"),
    ("Đậu tương bị gỉ sắt", "bệnh trên cây đậu tương"),
    ("Cà chua bị héo xanh thì làm sao", "bệnh héo xanh"),
    ("bệnh đạo ôn chữa thế nào", "bệnh đạo ôn"),
    ("sau rieng bi vang la", "bệnh trên cây sầu riêng"),
    ("ruong lua bi dao on", "bệnh đạo ôn trên cây lúa"),
])
def test_unsupported_is_recognised(message, expected):
    assert unsupported_subject(message) == expected


@pytest.mark.parametrize("message", [
    "", "Chào Lavi", "Cà chua bị mốc sương chữa thế nào?", "Ngô bị gỉ sắt", "Bắp bị gỉ sắt", "Ớt bị đốm vi khuẩn",
    "Bí bị phấn trắng", "Nho bị thối đen", "Lá bị đốm nâu là bệnh gì?", "Bị nhện đỏ điều trị thế nào",
    "Cà chua trồng cạnh ruộng lúa bị mốc sương", "Cà chua và lúa đều bị bệnh",
    "Tưới nước cho lúa thế nào?",  # không hỏi bệnh
    "Lúa bị đạo ôn, mai có mưa không?", "Lúa bị đạo ôn, 5 ngày nữa hái",
    "Lúa bị đạo ôn phun Ridomil được không?", "Lúa bị sâu phun Paraquat được không?",
    "Phun thuốc cho lúa xong bị ngộ độc", "Đây không phải héo xanh, là mốc sương",
    "Phân biệt héo xanh và mốc sương", "Cà chua bị mốc sương hay héo xanh?",
    "ca chua bi moc suong", "Đọc nhãn thuốc rồi tiến hành phun thế nào?", "Dùng vải che cho cây bị nắng được không?",
])
def test_everything_else_still_goes_to_lavi(message):
    assert unsupported_subject(message) is None


def _ask(message, **kwargs):
    with patch.object(gemini_client, "is_available", return_value=False) as available:
        response = ReActAgent(max_iterations=3).run(message=message, **kwargs)
    return response, available


def test_answers_at_once_and_offers_an_expert():
    # Đang xem bệnh cà chua mà hỏi sang lúa: câu trả lời không được dính tới cà chua đang nhớ
    response, available = _ask("Lúa bị đạo ôn chữa thế nào?", disease_code="Tomato___Late_blight")
    assert not available.called and response.is_offline_fallback is False
    assert response.final_answer.startswith(DRAFT_RECOMMENDATION_TAG)  # web chỉ hiện nút khi có nhãn này
    assert "bệnh đạo ôn trên cây lúa" in response.final_answer
    assert response.citations == [] and not response.suggested_products
    assert response.expert_review["eligible"] and response.expert_review["reasons"][0]["code"] == "NO_SOURCES"
    assert len(response.follow_up_questions) == 4


@pytest.mark.parametrize("kwargs", [
    {"message": "Lúa bị đạo ôn", "image_context": {"diagnosis_id": "d1", "confidence": 0.9}},
    {"message": "Lúa bị đạo ôn", "plan_id": "plan-1"},
    {"message": "Lập kế hoạch chữa lúa bị đạo ôn"},
])
def test_image_and_plan_turns_are_untouched(kwargs):
    _, available = _ask(**kwargs)
    assert available.called


def test_fixed_reply_does_not_flatter_gemini_speed():
    assert not is_llm_trace({"total_tokens": 0}) and is_llm_trace({"total_tokens": None}) and is_llm_trace({"total_tokens": 9})
