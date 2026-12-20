"""UAT 20/12 đợt 2 (bác Tư lập kế hoạch): ngày hái, thẻ rỗng, kho thuốc, thẻ trùng."""
import uuid
from datetime import date
from unittest.mock import MagicMock, patch

import pytest

from app.agent.harvest_text import extract_harvest_days_from_text, named_harvest_month
from app.agent.react_agent import _store_data_for_model
from app.agent.resilience import circuit_breaker
from app.mcp import tools
from app.mcp.schema import MCPCallResponse, PesticideItem, QueryPesticideStoreOutput, ResolvedUsage
from app.mcp.server import mcp_server
from test_react_guardrails import MockPart, gemini_reply, run_agent, tool_call

TODAY = date(2026, 12, 20)


@pytest.mark.parametrize("text, expected", [
    ("ngay 15/2/2027 hai", 57),
    ("hai ngay 15/2/2027", 57),
    ("ten ke hoach la Bac Tu thu, ngay 15/2/2027 hai", 57),
    ("thang 2 moi hai", 43),
    ("tháng 2 mới hái", 43),
    ("thu hoạch tháng 1/2027", 12),
    ("2 thang nua moi hai", 60),
    ("15 tháng 2 hái", 57),
    ("ngay 15/2 hai lo ca chua cung tuoi", None),
    ("ngay 23/12 hai ngay lien troi mua", None),
    ("tháng 8 hái", None),
    ("tháng 2 tưới nước thế nào", None),
])
def test_harvest_date_is_understood(text, expected):
    assert extract_harvest_days_from_text(text, TODAY) == expected


def test_named_month_is_only_a_guess():
    assert named_harvest_month("thang 2 moi hai", TODAY) == date(2027, 2, 1)
    assert named_harvest_month("15/2/2027 hai", TODAY) is None


def _propose(ops, shared=None, message="", response=None):
    client = MagicMock()
    client.create_care_plan_proposal.return_value = (201, response or {"id": "p1"})
    user = tools.set_authenticated_user_id("9b7632fc-e958-46ac-b508-9692d3cdac77")
    turn = tools.set_agent_turn_context("t", "c", message=message, shared=shared)
    try:
        with patch.object(tools, "CoreApiClient", return_value=client):
            return tools.propose_care_plan_change(operations=ops, summary="Tạo kế hoạch"), client.create_care_plan_proposal
    finally:
        tools.reset_agent_turn_context(turn)
        tools.reset_authenticated_user_id(user)


PLAN = {"op": "create_plan", "title": "Vườn A", "plant_name": "Cà chua", "disease_code": "KHONG_CO"}


def test_model_can_see_the_steps_field():
    declared = next(t for t in mcp_server.to_gemini_declarations() if t["name"] == "propose_care_plan_change")
    item = declared["parameters"]["properties"]["operations"]["items"]
    assert item["properties"]["steps"]["items"]["required"] == ["title", "step_type", "scheduled_date"]


def test_empty_plan_is_sent_back_once():
    shared = {}
    first, create = _propose([dict(PLAN)], shared)
    assert first["error_code"] == "PLAN_STEPS_REQUIRED" and not create.called
    second, create = _propose([dict(PLAN)], shared)
    assert second["status"] == "PROPOSED" and create.called


def test_steps_keep_time_of_day():
    step = {"title": "Dọn lá bệnh", "step_type": "CULTURAL", "scheduled_date": "2026-12-21", "time_of_day": "SANG_SOM"}
    res, create = _propose([{**PLAN, "steps": [step]}], {})
    assert res["status"] == "PROPOSED"
    assert create.call_args.kwargs["operations"][0]["steps"][0]["time_of_day"] == "SANG_SOM"


def test_month_only_harvest_uses_first_day_and_says_so():
    steps = [{"title": "Hái", "step_type": "HARVEST", "scheduled_date": "2027-02-28"}]
    with patch("app.agent.harvest_text.today_vn", return_value=TODAY):
        res, create = _propose([{**PLAN, "harvest_date": "2027-02-28", "steps": steps}], {}, message="thang 2 moi hai")
    sent = create.call_args.kwargs["operations"][0]
    assert sent["harvest_date"] == "2027-02-01" and sent["steps"][0]["scheduled_date"] == "2027-02-01"
    assert "hỏi lại" in res["harvest_date_is_guess"]


def _med(id_, name):
    return PesticideItem(id=id_, name=name, price=1, is_allowed=True, phi_days=7)


def test_medicine_is_found_by_name_even_if_not_listed_for_the_disease():
    ridomil, ortiva = _med(1, "Ridomil Gold 68WG"), _med(2, "Thuốc trừ bệnh Ortiva® 600SC 100ml")
    client = MagicMock()
    client.search_medicines.side_effect = lambda disease_code=None, require_rain_resistant=None: QueryPesticideStoreOutput(
        total=1, disease_code=disease_code or "ALL", items=[ridomil, ortiva] if disease_code is None else [ridomil])
    with patch.object(tools, "CoreApiClient", return_value=client):
        found = tools.query_pesticide_store("Tomato___Late_blight", product_name="thuốc Ortiva")
        missing = tools.query_pesticide_store("Tomato___Late_blight", product_name="Kasumin")
        plain = tools.query_pesticide_store("Tomato___Late_blight")
    assert found["items"][0]["id"] == 2 and found["items"][0]["listed_for_disease"] is False and "ĐANG CÓ BÁN" in found["note"]
    assert [i["id"] for i in missing["items"]] == [1] and "không bán" in missing["note"]
    assert "note" not in plain


def test_only_the_newest_card_is_kept():
    circuit_breaker.reset()
    ids = iter(["p1", "p2"])

    def tool(tool_name, arguments):
        pid = next(ids)
        return MCPCallResponse(tool=tool_name, result={
            "status": "PROPOSED", "proposal_id": pid, "operations": [], "superseded_proposal_ids": ["p1"] if pid == "p2" else []})

    call = gemini_reply(tool_call("propose_care_plan_change", operations=[{"op": "update_plan", "title": "B"}]))
    with patch("app.agent.react_agent._is_real_streaming_enabled", return_value=False):
        resp, _, _ = run_agent([call, call, gemini_reply(MockPart(text="Bạn bấm Áp dụng nhé."))], tool=tool, message="Đổi tên kế hoạch thành B",
                               owner_id="user:9b7632fc-e958-46ac-b508-9692d3cdac77", conversation_id=f"c-{uuid.uuid4().hex[:8]}")
    assert [(p["proposal_id"] if isinstance(p, dict) else p.proposal_id) for p in resp.plan_proposals] == ["p2"]


def test_general_dose_is_used_and_labelled_when_the_crop_has_none():
    med = _med(1, "Ridomil Gold 68WG").model_copy(update={"resolved_usage": ResolvedUsage(
        scope="PACKAGE", plant_name="Cà chua", dosage_instruction="Không có liều riêng cho cà chua; tham khảo 50g/bình 16 lít (lúa)")})
    client = MagicMock()
    client.search_medicines.return_value = QueryPesticideStoreOutput(total=1, disease_code="Tomato___Late_blight", items=[med])
    ops = [{"op": "create_plan", "disease_code": "Tomato___Late_blight", "steps": [
        {"step_type": "SPRAY", "product_id": 1, "dosage_text": "50g / bình 16 lít (lúa)"},
        {"step_type": "SPRAY", "product_id": 2, "dosage_text": "20ml / bình"}]}]
    assert tools._label_general_doses(ops, None, client)
    assert ops[0]["steps"][0]["dosage_text"] == "Liều chung, xem lại nhãn: 50g / bình 16 lít (lúa)"
    assert not tools._label_general_doses(ops, None, client)  # chạy lại không ghi nhãn hai lần
    assert ops[0]["steps"][1]["dosage_text"] == "20ml / bình"
    # Kho không có con số nào: số trong bước là do mô hình tự đặt, không được mang nhãn "liều chung"
    client.search_medicines.return_value.items = [med.model_copy(update={"resolved_usage": ResolvedUsage(scope="NONE", plant_name="Cà chua")})]
    made_up = [{"op": "add_step", "step_type": "SPRAY", "product_id": 1, "dosage_text": "40ml/16 lít"}]
    assert "KHÔNG nêu" in tools._label_general_doses(made_up, "Tomato___Late_blight", client)
    assert made_up[0]["dosage_text"] == tools.NO_DOSE_TEXT
    slim = _store_data_for_model({"items": [med.model_dump()]})["items"][0]
    assert next(iter(slim)) == "dose_warning"
