"""UAT 3 vai trò 26/12/2026: Lavi kể lại lời chuyên gia và ngày hái ghi trong ca khám."""

from datetime import date

import pytest

from app.agent.case_harvest import harvest_from_case
from app.agent.guardrails import build_sourced_waits, plain_farmer_words, post_filter_response
from app.agent.harvest_text import extract_harvest_days_from_text
from app.agent.react_agent import AgentStep, _expert_advice_texts, _is_about_exam_case
from app.mcp.tools import _vn_time

TODAY = date(2026, 12, 26)
NOTE = "Mưa ẩm mấy hôm nay, mặt dưới lá có mốc trắng. 20 ngày nữa tôi đào củ, chưa phun thuốc gì."
POTATO = {"plant_name": "Khoai tây", "notes": NOTE, "diagnosed_at": "2026-12-25T21:06:49.32Z"}
TOMATO = {"plant_name": "Cà chua", "notes": "còn 5 ngày nữa hái", "diagnosed_at": "2026-12-25T21:54:56Z"}


@pytest.mark.parametrize("text", [
    "Trước khi thu hoạch củ 10 đến 14 ngày, nên cắt bỏ thân lá phía trên để mầm bệnh không lan xuống củ.",
    "Ngừng tưới 7 đến 10 ngày trước khi thu hoạch để củ chắc.",
])
def test_care_timing_is_not_a_waiting_period(text):
    assert plain_farmer_words(text) == text


def test_unsourced_waiting_period_is_still_removed():
    out = plain_farmer_words("Thời gian cách ly thường kéo dài từ 7 đến 14 ngày.")
    assert "14" not in out and "nhãn" in out
    # Có cắt lá nhưng vẫn nói về thuốc thì vẫn phải bỏ
    assert "14" not in plain_farmer_words("Cắt lá bệnh rồi phun thuốc, thời gian cách ly thường từ 7 đến 14 ngày.")


def test_waiting_period_said_by_the_expert_is_a_source():
    said = "Thuốc này cách ly từ 10 đến 14 ngày."
    step = AgentStep(step_order=1, type="observation", tool_name="lookup_farmer_history", tool_output={
        "records": [{"expert_confirmed": True, "expert_notes": said}, {"expert_confirmed": False, "expert_notes": "cách ly 1 đến 2 ngày"}]})
    advice = _expert_advice_texts([step])
    assert advice == [said]
    assert plain_farmer_words(said, build_sourced_waits(advice)) == said


@pytest.mark.parametrize("text,days", [
    ("20 ngày nữa tôi đào củ", 20), ("con 20 ngay nua dao khoai", 20), ("7 ngày nữa nhổ củ", 7), ("2 tuần nữa dỡ khoai", 14),
    # "do khoai" là "vì khoai", không phải thu hoạch
    ("3 ngày nay lá héo do khoai bị úng", None),
])
def test_digging_potatoes_is_harvest(text, days):
    assert extract_harvest_days_from_text(text, today=TODAY) == days


def test_harvest_days_come_from_the_case_in_question():
    records = [TOMATO, POTATO]
    ask = "ca khoai tay moi nhat cua toi chuyen gia noi benh gi, xit thuoc gi"
    assert harvest_from_case(ask, records, TODAY) == (20, TODAY)
    assert harvest_from_case("Ca khoai tây chuyên gia kết luận gì?", records, date(2027, 1, 5)) == (10, TODAY)


def test_harvest_days_stay_unknown_when_the_case_cannot_tell():
    ask = "Ca khoai tây chuyên gia kết luận gì?"
    assert harvest_from_case(ask, [TOMATO], TODAY) is None
    assert harvest_from_case(ask, [{**POTATO, "notes": "lá bị đốm"}], TODAY) is None
    assert harvest_from_case(ask, [POTATO], date(2027, 1, 20)) is None
    assert harvest_from_case(ask, [{**POTATO, "diagnosed_at": ""}], TODAY) is None


def test_only_questions_about_a_case_read_the_note():
    assert _is_about_exam_case("lap ke hoach cham khoai tay cho toi theo loi chuyen gia")
    assert _is_about_exam_case("Lập kế hoạch theo lời chuyên gia nhé")
    assert not _is_about_exam_case("Khoai tây bị mốc sương thì phun gì?")


def test_exam_time_is_vietnam_time():
    assert _vn_time("2026-12-25T21:06:49.320697Z").startswith("2026-12-26 04:06")
    assert _vn_time("2026-12-25T21:06:49").startswith("2026-12-26 04:06")
    assert _vn_time("") == ""


BLOCKED = {"name": "Antracol 70WP", "active_ingredient": "Propineb 70%", "phi_days": 7, "is_allowed": True, "medicine_type": "Hóa học"}
FITS = {"name": "Phân bón lá EDTA", "active_ingredient": "", "phi_days": 0, "is_allowed": True, "medicine_type": "Sinh học"}


def _answer(text):
    return post_filter_response(
        text, harvest_days_left=2, had_phi_violation=True, blocked_medicines=[BLOCKED], allowed_medicines=[FITS],
        user_query="Bí đỏ bị phấn trắng, 2 ngày nữa hái, phun Antracol được không?", name_excluded=True,
    )


def test_other_medicines_fit_is_only_said_when_one_is_named():
    assert "vẫn kịp ngày hái" not in _answer("Bạn cắt bỏ lá bị phấn trắng nặng.")
    assert "vẫn kịp ngày hái" in _answer("Bạn cắt bỏ lá bệnh, có thể dùng Phân bón lá EDTA.")
