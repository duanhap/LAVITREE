"""Lavi phải biết hôm nay là ngày nào và gửi tên cây thay vì đoán plant_id."""

import os
import sys
from datetime import date
from unittest.mock import patch

import pytest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app.agent.harvest_text import extract_harvest_days_from_text
from app.agent.memory import _extract_min_harvest_days_from_text
from app.agent.vn_dates import build_date_context
from app.mcp.server import mcp_server
from app.mcp.tools import (
    propose_care_plan_change,
    reset_agent_turn_context,
    reset_authenticated_user_id,
    set_agent_turn_context,
    set_authenticated_user_id,
)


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
    res, create = _propose({"op": "create_plan", "title": "Vườn A", "plant_name": "Cà chua", "disease_code": "Tomato___Late_blight"})
    sent = create.call_args.kwargs["operations"][0]
    assert res["status"] == "PROPOSED"
    assert sent["plant_name"] == "Cà chua"
    assert "plant_id" not in sent


def test_create_plan_missing_plant_or_disease_is_sent_back_to_model():
    for given, missing in (({"disease_code": "KHONG_CO"}, "plant_name"), ({"plant_name": "Cà chua"}, "disease_code")):
        res, create = _propose({"op": "create_plan", "title": "Vườn A", **given})
        assert res["error_code"] == "PLAN_SUBJECT_REQUIRED"
        assert missing in res["detail"]
        create.assert_not_called()


def test_unknown_markers_are_not_sent_to_core():
    res, create = _propose(
        {"op": "create_plan", "title": "Vườn A", "plant_name": "KHONG_RO", "disease_code": "KHONG_CO"}
    )
    assert res["status"] == "PROPOSED"
    assert not {"plant_name", "disease_code"} & set(create.call_args.kwargs["operations"][0])


@pytest.mark.parametrize("text, days", [
    ("thu hoạch ngày 20/01/2027, ngày mai cắt tỉa lá", 38),
    ("thu hoạch 20/01/2027 ngày mai làm cỏ", 38),
    ("ngày 20 tháng 1 năm 2027 thu hoạch", 38),
    ("dự kiến thu hoạch vào 2027-01-20", 38),
    ("thu hoạch 20/1", 38),
    ("3 ngày nữa cắt tỉa cành", None),
    ("ngày mai cắt bỏ lá bệnh", None),
    ("ngày mai cắt rau", 1),
    # Không chắc chắn thì không được suy ra số ngày dài
    ("thu hoạch ngày 10/12", None),
    ("vụ trước thu hoạch 20/01/2026", None),
    ("thu hoạch ngày 31/02/2027", None),
    ("thu hoạch xong phun ngày 20/01/2027", None),
    # Có nhiều cách hiểu thì lấy số nhỏ nhất
    ("3 ngày nữa thu hoạch, lô kia thu hoạch 20/01/2027", 3),
    ("lô A thu hoạch 16/12, lô B thu hoạch 20/01/2027", 3),
    ("phun ngày 15/12 rồi thu hoạch 20/12", 7),
])
def test_harvest_days_from_text(text, days):
    assert extract_harvest_days_from_text(text, date(2026, 12, 13)) == days


def test_memory_does_not_treat_pruning_as_harvest():
    assert _extract_min_harvest_days_from_text("3 ngày nữa cắt tỉa cành") is None
    assert _extract_min_harvest_days_from_text("3 ngày nữa thu hoạch") == 3


def test_harvest_date_from_message_is_filled_only_when_model_forgot_it():
    today = date(2026, 12, 13)
    op = {"op": "create_plan", "title": "Vườn A", "plant_name": "Cà chua", "disease_code": "KHONG_CO"}
    for given, days, expected in (({}, 38, "2027-01-20"), ({"harvest_date": "2027-02-01"}, 38, "2027-02-01"), ({}, None, None)):
        token = set_agent_turn_context("t", "c", message_harvest_days=days)
        try:
            with patch("app.mcp.tools.today_vn", return_value=today):
                _, create = _propose({**op, **given})
        finally:
            reset_agent_turn_context(token)
        assert create.call_args.kwargs["operations"][0].get("harvest_date") == expected
