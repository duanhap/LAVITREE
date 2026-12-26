"""Đã phun, đã kiểm tra mà cây vẫn bệnh: Lavi phải ra thẻ sửa kế hoạch, không chỉ khuyên bằng chữ, không phun lại đúng thuốc cũ."""
import uuid
from unittest.mock import patch

import pytest

import test_lavi_dates_harvest as base
from app.agent.resilience import circuit_breaker
from app.agent.still_sick import repeats_medicine, says_still_sick, treatment_failed
from app.mcp.schema import MCPCallResponse
from test_plan_intent import DONE
from test_react_guardrails import gemini_reply, run_agent, tool_call

BUTTON = "Tôi đã phun thuốc và kiểm tra lại, cây vẫn bệnh. Sửa kế hoạch giúp tôi."
STORE = [
    {"id": 2, "name": "Ridomil Gold 68WG", "active_ingredient": "Metalaxyl-M + Mancozeb", "medicine_type": "Hóa học", "phi_days": 7, "is_allowed": True},
    {"id": 3, "name": "Antracol 70WP", "active_ingredient": "Propineb", "medicine_type": "Hóa học", "phi_days": 7, "is_allowed": True},
]


@pytest.fixture(autouse=True)
def _reset():
    circuit_breaker.reset()
    with patch("app.agent.react_agent._is_real_streaming_enabled", return_value=False):
        yield


def _plan(status="DONE"):
    plan = base._full_plan()
    plan.update(days_to_harvest=33)
    plan["steps"][0].update(status=status, product_id=2, product_name="Ridomil Gold 68WG")
    plan["steps"][2].update(status=status)
    return plan


@pytest.mark.parametrize("text", [
    BUTTON, "cây tôi vẫn bệnh", "cay toi van bi benh", "phun rồi mà chưa đỡ", "bệnh vẫn còn", "phun xong không khỏi", "vẫn còn đốm mới",
    "bệnh lan thêm rồi", "xịt rồi mà ko đỡ", "bệnh quay lại",
])
def test_says_still_sick(text):
    assert says_still_sick(text)


@pytest.mark.parametrize("text", [
    "cây đỡ rồi", "trời vẫn nắng", "nếu phun rồi mà vẫn bệnh thì sao", "tuần này tôi nên làm gì", "cây hết bệnh rồi", "hôm nay phun được không",
])
def test_does_not_say_still_sick(text):
    assert not says_still_sick(text)


def test_only_after_something_was_done():
    assert treatment_failed(BUTTON, _plan()) and not treatment_failed(BUTTON, _plan("TODO")) and not treatment_failed(BUTTON, None)


def test_repeating_the_same_medicine_is_only_fine_when_the_store_has_no_other():
    again = [{"op": "add_step", "step_type": "SPRAY", "product_id": 2}]
    assert "Antracol 70WP (product_id 3)" in repeats_medicine(again, _plan(), STORE)
    assert repeats_medicine(again, _plan(), STORE[:1]) is None
    assert repeats_medicine([{"op": "add_step", "step_type": "SPRAY", "product_id": 3}], _plan(), STORE) is None


def test_same_medicine_needs_seven_days():
    def ask(day):
        return repeats_medicine([{"op": "add_step", "product_id": 2, "scheduled_date": day}], _plan(), STORE[:1])  # đã phun 13/12
    assert "2026-12-20" in ask("2026-12-19") and ask("2026-12-20") is None


def _turn(replies, message=BUTTON, plan=None):
    def tool(tool_name, arguments):
        if tool_name == "query_pesticide_store":
            return MCPCallResponse(tool=tool_name, result={"total": 2, "items": [dict(m) for m in STORE]})
        if tool_name == "propose_care_plan_change":
            calls.append(arguments)
            return MCPCallResponse(tool=tool_name, result={"status": "PROPOSED", "proposal_id": "p1", "operations": []})
        return MCPCallResponse(tool=tool_name, result={"items": []})

    calls = []
    plan = plan or _plan()
    with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick", return_value=[plan]), \
         patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=plan):
        resp, sent, _ = run_agent(replies, tool=tool, message=message, owner_id=f"user:{base.USER}", plan_id=base.PLAN_A,
                                  conversation_id=f"conv-{uuid.uuid4().hex[:8]}")
    return resp, sent, calls


def _spray(product_id):
    return gemini_reply(tool_call("propose_care_plan_change", operations=[
        {"op": "add_step", "step_type": "SPRAY", "title": "Phun", "product_id": product_id, "scheduled_date": "2026-12-28"}]))


def test_the_same_medicine_is_sent_back_once_then_the_new_one_goes_through():
    _, sent, calls = _turn([gemini_reply(tool_call("query_pesticide_store", disease_code="Tomato___Late_blight")), _spray(2), _spray(3), DONE])
    prompt = sent[0][-1]["parts"][0]["text"]
    assert "CÂY VẪN BỆNH" in prompt and "Ridomil Gold 68WG (product_id 2)" in prompt
    assert [c["operations"][0]["product_id"] for c in calls] == [3] and calls[0]["care_plan_id"] == base.PLAN_A


def test_words_only_answer_is_asked_again_for_a_card():
    _, sent, calls = _turn([gemini_reply(*DONE.candidates[0].content.parts), _spray(3), DONE])
    assert len(calls) == 1 and "chưa gọi propose_care_plan_change" in str(sent[1])


def test_unsprayed_plan_keeps_the_old_flow():
    _, sent, _ = _turn([DONE], plan=_plan("TODO"))
    assert "CÂY VẪN BỆNH" not in sent[0][-1]["parts"][0]["text"]
