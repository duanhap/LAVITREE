"""Báo ngày hái kèm lần phun mà Core từ chối: dời ngày hoặc nói thẳng là chưa thêm (web thật 25/12, vườn khác phun cùng ngày)."""
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from app.mcp import tools
from app.mcp.schema import PesticideItem

PLAN_ID = "360e8283-2223-468d-846b-1e05a62bcd6a"
STORE = [PesticideItem(id=2, name="Antracol 70WP", price=1, phi_days=7, is_allowed=True,
                       dosage_instruction="Pha 40-50g cho bình 16L nước"),
         PesticideItem(id=1, name="Ridomil Gold 68WG", price=1, phi_days=14, is_allowed=True)]
HARVEST = {"op": "update_plan", "harvest_date": "2027-01-24"}
SPRAY = {"op": "add_step", "step_type": "SPRAY", "title": "Phun Antracol 70WP ngày 27/12", "scheduled_date": "2026-12-27",
         "product_id": 2, "dosage_text": "Pha 40-50g cho bình 16L nước"}
PENDING = {"pending_spray": {"text": "Thêm lần phun Antracol 70WP ngày 27/12", "follows_expert": False}}
TAKEN = 'Đề xuất vi phạm quy tắc lịch: "Phun": trùng ngày với việc phun khác: hôm đó có 2 lần phun, chỉ nên phun 1 lần một ngày.'
BUSY = 'Đề xuất vi phạm quy tắc lịch: "Phun": rơi vào ngày bận 27/12.'
TOO_CLOSE = 'Đề xuất vi phạm quy tắc lịch: "Phun": sớm hơn khoảng cách tối thiểu 7 ngày theo nhãn (gần lần ngày 27/12).'
PHI = "Vi phạm thời gian cách ly: thuốc 'Antracol 70WP' phải chờ 7 ngày sau khi phun mới được hái."


def _run(refuse, shared=None, message="1 tháng nữa hái", ops=(HARVEST, SPRAY)):
    """refuse(ngày phun) trả lý do từ chối của Core, None là nhận."""
    client, sent = MagicMock(), []

    def core(**kw):
        sent.append(kw)
        for op in kw["operations"]:
            reason = refuse(op["scheduled_date"]) if op.get("op") == "add_step" else None
            if reason:
                return 422, {"detail": reason, "error_code": "SCHEDULE_RULE_VIOLATION"}
        return 201, {"id": "p1"}

    client.create_care_plan_proposal.side_effect = core
    client.fetch_farmer_care_plan.return_value = {"id": PLAN_ID, "harvest_date": None, "disease_code": None, "steps": []}
    client.search_medicines.side_effect = lambda **_: SimpleNamespace(items=STORE)
    user = tools.set_authenticated_user_id("9b7632fc-e958-46ac-b508-9692d3cdac77")
    turn = tools.set_agent_turn_context("t", "c", message=message, shared=dict(PENDING if shared is None else shared))
    try:
        with patch.object(tools, "CoreApiClient", return_value=client):
            result = tools.propose_care_plan_change(
                operations=[dict(o) for o in ops], care_plan_id=PLAN_ID,
                summary="Đặt ngày hái 24/01/2027 và thêm lần phun Antracol ngày 27/12/2026")
    finally:
        tools.reset_agent_turn_context(turn)
        tools.reset_authenticated_user_id(user)
    return result, sent


@pytest.mark.parametrize("reason, why", [(TAKEN, "đã có lần phun khác"), (BUSY, "ngày cô chú bận")])
def test_taken_day_moves_to_the_next_free_day(reason, why):
    result, sent = _run(lambda day: reason if day <= "2026-12-28" else None)
    spray = sent[-1]["operations"][1]
    assert spray["scheduled_date"] == "2026-12-29" and spray["title"] == "Phun Antracol 70WP ngày 29/12"
    assert sent[-1]["summary"] == "Đặt ngày hái 24/01/2027 và thêm lần phun Antracol ngày 29/12/2026"
    assert "27/12" in result["schedule_summary"] and "29/12" in result["schedule_summary"] and why in result["schedule_summary"]
    assert "spray_not_added" not in result
    assert len({kw["idempotency_key"] for kw in sent}) == len(sent)


@pytest.mark.parametrize("refuse", [
    lambda day: TOO_CLOSE, lambda day: PHI, lambda day: TAKEN,
    lambda day: TAKEN if day == "2026-12-27" else PHI,
])
def test_refused_spray_is_said_out_loud(refuse):
    result, sent = _run(refuse)
    assert result["status"] == "PROPOSED" and [o["op"] for o in sent[-1]["operations"]] == ["update_plan"]
    assert sent[-1]["summary"] == result["summary"] == "Đặt ngày thu hoạch 24/01/2027"
    assert "CHƯA có lần phun" in result["spray_not_added"] and "schedule_summary" not in result
    assert len(sent) <= 7


def test_steps_the_model_added_on_its_own_are_dropped_quietly():
    result, sent = _run(lambda day: TOO_CLOSE, shared={}, message="đổi ngày hái sang 24/01")
    assert len(sent) == 2 and "spray_not_added" not in result and result["summary"] == "Đặt ngày thu hoạch 24/01/2027"


def test_plan_without_disease_labels_the_store_dose_as_general():
    _, sent = _run(lambda day: None)
    assert sent[0]["operations"][1]["dosage_text"] == tools.GENERAL_DOSE_LABEL + "Pha 40-50g cho bình 16L nước"


@pytest.mark.parametrize("title, given, kept", [
    ("Phun Antracol 70WP", 1, 2), ("Phun antracol", 2, 2), ("Phun thuốc trừ nấm", 1, 1), ("Phun Ridomil Gold", 2, 1),
    ("Phun Antracol hoặc Ridomil", 1, 1),  # nêu hai thuốc thì không đoán
])
def test_product_follows_the_name_in_the_title(title, given, kept):
    _, sent = _run(lambda day: None, ops=(HARVEST, {**SPRAY, "title": title, "product_id": given, "dosage_text": "1.5 - 2 kg/ha"}))
    step = sent[0]["operations"][1]
    assert step["product_id"] == kept
    if kept != given:
        assert step["dosage_text"] == (tools.GENERAL_DOSE_LABEL + STORE[0].dosage_instruction if kept == 2 else tools.NO_DOSE_TEXT)
