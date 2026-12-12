"""Lavi phải biết hôm nay là ngày nào và gửi tên cây thay vì đoán plant_id."""

import os
import sys
from datetime import date
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app.agent.vn_dates import build_date_context
from app.mcp.server import mcp_server
from app.mcp.tools import propose_care_plan_change, reset_authenticated_user_id, set_authenticated_user_id


def test_date_context_gives_today_and_weekdays():
    text = build_date_context(date(2026, 12, 31))
    assert "Thứ Năm, 2026-12-31" in text
    assert "Thứ Sáu 2027-01-01" in text
    assert "Thứ Hai 2027-01-04" in text
    assert "Thứ Năm 2027-01-14" in text


def test_llm_schema_exposes_plant_name_not_plant_id():
    tools = {t.name: t for t in mcp_server.list_tools()}
    for name in ("edit_care_plan", "propose_care_plan_change"):
        schema = str(tools[name].model_dump())
        assert "plant_name" in schema
        assert "plant_id" not in schema


def _propose(op):
    token = set_authenticated_user_id("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")
    try:
        with patch("app.mcp.tools.CoreApiClient") as client:
            create = client.return_value.create_care_plan_proposal
            create.return_value = (201, {"id": "p1"})
            return propose_care_plan_change(operations=[op], summary="Tạo kế hoạch"), create
    finally:
        reset_authenticated_user_id(token)


def test_plant_name_is_sent_to_core():
    res, create = _propose({"op": "create_plan", "title": "Vườn A", "plant_name": "Cà chua"})
    sent = create.call_args.kwargs["operations"][0]
    assert res["status"] == "PROPOSED"
    assert sent["plant_name"] == "Cà chua"
    assert "plant_id" not in sent


def test_create_plan_without_plant_is_sent_back_to_model():
    res, create = _propose({"op": "create_plan", "title": "Vườn A"})
    assert res["error_code"] == "PLANT_NAME_REQUIRED"
    create.assert_not_called()


def test_unknown_plant_marker_is_not_sent_to_core():
    res, create = _propose({"op": "create_plan", "title": "Vườn A", "plant_name": "KHONG_RO"})
    assert res["status"] == "PROPOSED"
    assert "plant_name" not in create.call_args.kwargs["operations"][0]
