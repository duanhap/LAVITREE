"""Lavi bận (Gemini lỗi): câu dự phòng phải hợp với câu hỏi, và trace ghi rõ Gemini hỏng vì gì."""
import asyncio
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from app.agent.expert_review import assess_expert_review
from app.agent.gemini_client import upstream_error_code
from app.agent.react_agent import ReActAgent
from app.agent.resilience import circuit_breaker, offline_router


def _busy(question):
    return offline_router.get_offline_solution(disease_code=None, harvest_days_left=None, user_query=question)


@pytest.mark.parametrize("question", [
    "Làm sao để thuốc không bị mưa rửa trôi sau khi phun?",
    "Chế phẩm sinh học nên phun buổi nào trong ngày?",
    "Cà chua nên tưới lúc nào trong ngày?",
    "Chào Lavi",
])
def test_general_question_gets_no_disease_steps(question):
    res = _busy(question)
    assert "Lavi đang bận" in res["final_answer"]
    assert "Cắt bỏ lá" not in res["final_answer"]
    assert "[DRAFT_RECOMMENDATION]" not in res["final_answer"]
    assert res["guardrail_triggered"] is None


@pytest.mark.parametrize("question", ["Cây mít bị bệnh", "Lá ổi có đốm nâu", "Rau cải bị vàng lá", "Cam có sâu đục thân"])
def test_sick_plant_still_gets_safe_steps(question):
    res = _busy(question)
    assert "Cắt bỏ lá" in res["final_answer"] and "đừng phun thuốc hóa học" in res["final_answer"]
    assert res["guardrail_triggered"] is None


def test_expert_button_stays_for_care_questions_only():
    ask = "Làm sao để thuốc không bị mưa rửa trôi sau khi phun?"
    assert assess_expert_review(question=ask, answer=_busy(ask)["final_answer"], unanswered=True)["eligible"] is True
    assert assess_expert_review(question="Chào Lavi", answer=_busy("Chào Lavi")["final_answer"], unanswered=True)["eligible"] is False


class _ApiError(Exception):
    def __init__(self, code):
        super().__init__(f"{code} secret detail")
        self.code = code


@pytest.mark.parametrize("exc,expected", [
    (_ApiError(429), "GEMINI_HTTP_429"),
    (_ApiError(503), "GEMINI_HTTP_503"),
    (TimeoutError("x"), "GEMINI_TIMEOUT"),
    (RuntimeError("The read operation timed out"), "GEMINI_TIMEOUT"),
    (ConnectionResetError("reset"), "GEMINI_UPSTREAM_ERROR"),
    (SimpleNamespace(code=None), "GEMINI_UPSTREAM_ERROR"),
])
def test_upstream_error_code(exc, expected):
    assert upstream_error_code(exc) == expected


@pytest.mark.parametrize("streaming", ["false", "true"])
def test_trace_records_gemini_status(monkeypatch, streaming):
    monkeypatch.setenv("AGENT_REAL_STREAMING", streaming)
    circuit_breaker.reset()
    target = "app.agent.react_agent.gemini_client."
    with patch(target + "is_available", return_value=True), \
         patch(target + "call_react_turn", side_effect=_ApiError(503)), \
         patch(target + "stream_react_turn", side_effect=_ApiError(503)), \
         patch("app.agent.react_agent.trace_logger.log_trace") as log_trace:
        agent = ReActAgent(max_iterations=2)
        if streaming == "true":
            async def consume():
                async for _ in agent.run_stream(message="Làm sao để thuốc không bị mưa rửa trôi sau khi phun?"):
                    pass

            asyncio.run(consume())
        else:
            agent.run(message="Làm sao để thuốc không bị mưa rửa trôi sau khi phun?")
    circuit_breaker.reset()
    assert log_trace.call_args.kwargs["error_code"] == "GEMINI_HTTP_503"
    assert log_trace.call_args.kwargs["guardrail_triggered"] is None
