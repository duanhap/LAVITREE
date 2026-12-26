"""Web thật 26/12: đã chọn Ridomil mà Lavi còn hỏi có phun không, và "lập lại" thì tạo thêm kế hoạch thứ hai."""
import uuid
from unittest.mock import patch

import pytest

import test_lavi_dates_harvest as base
from app.agent.plan_intent import (
    PLAN_QUESTION_HEAD, REDO_PLAN_INSTRUCTION, missing_plan_info, names_plan_change, plan_question_text, answered_plan_request, redoes_plan,
)
from app.agent.resilience import circuit_breaker
from test_plan_intent import CREATE, DONE
from test_react_guardrails import run_agent

ASK = "tôi dùng ridomil nhé hãy lập kế hoạch lại cho tôi"


@pytest.fixture(autouse=True)
def _reset():
    circuit_breaker.reset()
    with patch("app.agent.react_agent._is_real_streaming_enabled", return_value=False):
        yield


@pytest.mark.parametrize("text", [
    ASK, "toi dung ridomil, lap ke hoach giup toi", "Lập kế hoạch dùng Antracol 70WP", "lập kế hoạch với Ortiva 600SC",
    "lập kế hoạch dùng trichoderma nhé",
])
def test_medicine_name_means_spraying(text):
    assert missing_plan_info(text, 30, True, has_crop=True) == []


def test_still_asks_when_no_medicine_is_named():
    assert missing_plan_info("lập kế hoạch lại cho tôi", 30, True, has_crop=True)[-1] == "medicine"


def test_medicine_name_answers_the_question():
    history = [{"role": "user", "content": "Lập kế hoạch khoai tây bị mốc sương"},
               {"role": "assistant", "content": plan_question_text(["medicine"])}]
    assert answered_plan_request(history, "ridomil nhé").endswith("ridomil nhé")


@pytest.mark.parametrize("text, redo", [
    (ASK, True), ("lập lại kế hoạch giúp tôi", True), ("lap lai cai ke hoach nay", True), ("làm lại kế hoạch đi", True),
    ("soạn kế hoạch này lại nhé", True),
    ("Lập kế hoạch chữa bệnh mốc sương khoai tây giúp tôi", False), ("lập lại kế hoạch mới cho vườn khác", False),
    ("lập thêm kế hoạch, mai tôi xem lại", False), ("lập kế hoạch cho cà chua, tuần sau xem lại", False),
])
def test_what_counts_as_redoing(text, redo):
    assert redoes_plan(text) is redo


def test_bare_redo_does_not_force_a_card():
    assert names_plan_change(ASK) and names_plan_change("lập lại kế hoạch, 2 tuần nữa hái")
    assert not names_plan_change("lập kế hoạch lại cho tôi")


def _plan():
    plan = base._full_plan()
    plan.update(id=base.PLAN_A, plant_name="Cà chua", disease_code="Tomato___Late_blight", days_to_harvest=33)
    return plan


def _turn(message, plans, disease="Tomato___Late_blight"):
    with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick", return_value=plans), \
         patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=_plan()):
        return run_agent([CREATE, DONE, DONE], message=message, owner_id=f"user:{base.USER}", disease_code=disease,
                         conversation_id=f"conv-{uuid.uuid4().hex[:8]}")


def test_redo_edits_the_plan_that_exists():
    resp, sent, _ = _turn(ASK, [{"id": base.PLAN_A, "plant_name": "Cà chua", "title": "Chăm cà chua", "days_to_harvest": 33}])
    assert PLAN_QUESTION_HEAD not in resp.final_answer
    prompt = sent[0][-1]["parts"][0]["text"]
    assert REDO_PLAN_INSTRUCTION in prompt and base.PLAN_A in prompt
    # Mô hình vẫn đòi tạo cái mới thì bị trả lại, không có thẻ thứ hai
    assert not resp.plan_proposals and "PLAN_ALREADY_EXISTS" in str(sent[1])


@pytest.mark.parametrize("plans, disease", [([], "Tomato___Late_blight"),
                                            ([{"id": base.PLAN_A, "plant_name": "Cà chua", "title": "Chăm cà chua"}], "Tomato___Early_blight")])
def test_redo_without_a_matching_plan_makes_a_new_one(plans, disease):
    _, sent, _ = _turn(ASK + ", 1 tháng nữa hái", plans, disease)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert REDO_PLAN_INSTRUCTION not in prompt and "TẠO KẾ HOẠCH CHĂM VƯỜN" in prompt
