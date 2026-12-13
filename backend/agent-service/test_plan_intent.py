"""Nhờ Lavi tạo kế hoạch thì lượt đó phải gọi công cụ tạo thẻ, không được chỉ trả lời chung chung."""
import uuid
from unittest.mock import patch

import pytest

from app.agent.plan_intent import CREATE_PLAN_REMINDER, PLAN_NOT_CREATED_NOTE, wants_new_plan
from app.agent.resilience import circuit_breaker
from app.mcp.schema import MCPCallResponse
from test_react_guardrails import MockPart, gemini_reply, run_agent, tool_call

ASK = "Tạo kế hoạch tên Vườn thử, cây cà chua, bệnh mốc sương, thu hoạch ngày 20/01/2027, ngày mai cắt tỉa lá "
OWNER = "user:9b7632fc-e958-46ac-b508-9692d3cdac77"
GENERIC = gemini_reply(MockPart(text="Bạn nên vệ sinh vườn và cắt tỉa lá bệnh."))
DONE = gemini_reply(MockPart(text="Lavi đã tạo thẻ đề xuất, bạn bấm Áp dụng nhé."))
CREATE = gemini_reply(tool_call("propose_care_plan_change", operations=[{"op": "create_plan", "title": "Vườn thử"}]))


@pytest.fixture(autouse=True)
def _reset():
    circuit_breaker.reset()
    with patch("app.agent.react_agent._is_real_streaming_enabled", return_value=False):
        yield


def _proposed(tool_name, arguments):
    return MCPCallResponse(tool=tool_name, result={"status": "PROPOSED", "proposal_id": "p1", "operations": []})


def _run(replies, tool=_proposed, message=ASK, **kwargs):
    kwargs.setdefault("owner_id", OWNER)
    return run_agent(replies, tool=tool, message=message, conversation_id=f"conv-{uuid.uuid4().hex[:8]}", **kwargs)


@pytest.mark.parametrize("text, expected", [
    (ASK, True),
    ("Giúp mình lập một kế hoạch chăm vườn cho cây nho", True),
    ("lên kế hoạch chăm cà chua đi", True),
    ("tao ke hoach cho cay ngo", True),
    ("Tạo kế hoạch như thế nào?", False),
    ("Chỉ mình cách tạo kế hoạch", False),
    ("Đừng tạo kế hoạch, chỉ trả lời thôi", False),
    ("Kế hoạch lô A còn bước nào?", False),
    ("Cà chua bị mốc sương thì làm gì?", False),
])
def test_wants_new_plan(text, expected):
    assert wants_new_plan(text) is expected


def test_generic_answer_is_not_accepted_until_plan_tool_is_called():
    resp, sent, calls = _run([GENERIC, CREATE, DONE])
    assert calls == 1 and len(resp.plan_proposals) == 1
    assert sent[1][-1]["parts"][0]["text"] == CREATE_PLAN_REMINDER
    assert "vệ sinh vườn" not in resp.final_answer


def test_reminds_only_once_so_lavi_can_ask_back():
    ask_back = gemini_reply(MockPart(text="Bạn trồng cây gì?"))
    resp, sent, calls = _run([ask_back], message="Tạo kế hoạch giúp mình")
    assert calls == 0 and len(sent) == 2
    assert "Bạn trồng cây gì?" in resp.final_answer and PLAN_NOT_CREATED_NOTE not in resp.final_answer


def test_says_plainly_when_the_plan_could_not_be_created():
    failed = lambda name, args: MCPCallResponse(tool=name, is_error=True, error_code="VALIDATION", error_message="lỗi")
    resp, _, _ = _run([CREATE, DONE], tool=failed)
    assert PLAN_NOT_CREATED_NOTE in resp.final_answer


def test_normal_question_is_not_reminded():
    _, sent, _ = _run([GENERIC], message="Cà chua bị mốc sương thì làm gì?")
    assert len(sent) == 1


def test_plan_request_never_uses_the_response_cache():
    with patch("app.agent.react_agent.response_cache") as cache:
        _run([CREATE, DONE])
    cache.get.assert_not_called()
    cache.put.assert_not_called()


def test_harvest_date_of_the_new_plan_beats_old_number_in_garden_context():
    _, sent, _ = _run([CREATE, DONE], harvest_days_left=3)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert "kỳ thu hoạch: 3 ngày" not in prompt
    # Câu hỏi thường vẫn giữ nguyên tắc an toàn: lấy số ngày ngắn hơn
    _, sent, _ = _run([GENERIC], harvest_days_left=3, message="Còn 30 ngày nữa thu hoạch thì phun thuốc gì?")
    assert "kỳ thu hoạch: 3 ngày" in sent[0][-1]["parts"][0]["text"]


def test_garden_preferences_reach_the_model_and_skip_the_shared_cache():
    with patch("app.agent.react_agent.response_cache") as cache:
        _, sent, _ = _run([GENERIC], message="Cà chua bị mốc sương thì làm gì?", is_organic=True)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert "ưu tiên sinh học" in prompt and "VietGAP" not in prompt
    cache.get.assert_not_called()
    cache.put.assert_not_called()
