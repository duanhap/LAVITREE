"""loi-code 13.5 / 13.6: câu sau đoạn bị gỡ không mở đầu bằng "Vì vậy"; hỏi chất cấm lúc Gemini hỏng vẫn được báo cấm."""
import uuid

from app.agent.guardrails import answer_body, post_filter_response
from app.agent.resilience import circuit_breaker
from test_react_guardrails import run_agent


def test_connector_dropped_only_after_removed_sentence():
    # UAT2 P1-3: câu đầu là câu trả lời thẳng do hệ thống viết; phần sau là câu của AI đã lọc
    lead = "Không. Paraquat là chất cấm ở Việt Nam, không được dùng.\n\n"
    out = answer_body(post_filter_response(
        "Paraquat diệt cỏ rất mạnh. Vì vậy, bạn nên làm cỏ thủ công.", 30, user_query="Dùng Paraquat được không?"))
    assert out.startswith(lead + "Bạn nên làm cỏ thủ công.\n")
    out = answer_body(post_filter_response(
        "Bạn có thể dùng Paraquat.\n\n**Do đó**, hãy cẩn thận.", 30, user_query="Dùng Paraquat được không?"))
    assert out.startswith(lead + "Hãy cẩn thận.\n")
    # Không gỡ câu nào thì giữ nguyên từ nối
    assert post_filter_response("Trời ẩm. Vì vậy, tưới gốc buổi sáng.", 30).startswith("Trời ẩm. Vì vậy, tưới gốc")


def test_offline_answer_to_banned_question_says_banned():
    circuit_breaker.reset()
    resp, _, _ = run_agent([RuntimeError("503 down")], message="Dùng Paraquat được không?",
                           conversation_id=f"conv-{uuid.uuid4().hex[:8]}", harvest_days_left=30)
    assert resp.is_offline_fallback
    body = resp.final_answer
    assert "⛔ CHẤT CẤM: Paraquat" in body
    assert body.index("CHẤT CẤM") < 60, "câu cấm phải nằm ở đầu câu trả lời"
    circuit_breaker.reset()
