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


def test_plan_following_expert_advice_reads_the_cases():
    """UAT 26/12: "theo loi chuyen gia" không tra ca khám nên kế hoạch thiếu phun thuốc và cắt thân lá."""
    import inspect
    from app.agent import react_agent
    source = inspect.getsource(react_agent.ReActAgent)
    assert "and _asks_past_exam(message)" not in source
    assert _is_about_exam_case("lap ke hoach cham khoai tay cho toi theo loi chuyen gia, dat o Lap Vo")


class _Cases:
    def __init__(self, *records):
        self.records = list(records)

    def fetch_farmer_diagnosis_history(self, **_):
        return self.records


_TOMATO = {"expert_confirmed": True, "disease_name": "Đốm vòng", "plant_name": "Cà chua", "expert_notes": "Tỉa lá bệnh."}
_POTATO = {"expert_confirmed": True, "disease_name": "Mốc sương", "plant_name": "Khoai tây",
           "expert_notes": "Cắt lá bệnh. Trước khi đào 10 đến 14 ngày nên cắt bỏ thân lá để mầm bệnh không lan xuống củ."}
_ASK = "lap ke hoach cham khoai tay cho toi theo loi chuyen gia"


def _stem_step_day(title, notes="", planned=1, harvest_in=20):
    from datetime import timedelta
    from app.agent.vn_dates import today_vn
    from app.mcp.tools import _align_before_harvest_steps
    day = lambda n: (today_vn() + timedelta(days=n)).isoformat()
    ops = [{"op": "create_plan", "harvest_date": day(harvest_in), "steps": [
        {"step_type": "CULTURAL", "title": title, "notes": notes, "scheduled_date": day(planned)},
        {"step_type": "SPRAY", "title": "Phun Ridomil", "scheduled_date": day(2)}]}]
    _align_before_harvest_steps(ops, _ASK, "u", _Cases(_TOMATO, _POTATO))
    got = next(s for s in ops[0]["steps"] if s["title"] == title)["scheduled_date"]
    return next(n for n in range(0, 60) if day(n) == got), [s["title"] for s in ops[0]["steps"]]


def test_work_before_harvest_is_counted_back_from_harvest_day():
    """Thử thật 26/12: "cắt thân lá trước khi đào 10-14 ngày" bị xếp vào ngày mai, 19 ngày trước khi đào."""
    day, order = _stem_step_day("Cắt bỏ thân lá trước khi đào củ 10-14 ngày")
    assert day == 6 and order[0] == "Phun Ridomil"
    assert _stem_step_day("Cắt bỏ thân lá", "Trước khi đào củ 10 đến 14 ngày thì cắt hết")[0] == 6
    assert _stem_step_day("Cắt bỏ thân lá trước khi thu hoạch")[0] == 6  # số ngày lấy từ lời chuyên gia
    assert _stem_step_day("Cắt bỏ thân lá trước khi đào 10-14 ngày", planned=9)[0] == 9  # đã đúng khoảng thì giữ
    assert _stem_step_day("Cắt thân lá trước khi đào 10-14 ngày", harvest_in=12, planned=5)[0] == 0  # đã tới khoảng đó: làm ngay
    assert _stem_step_day("Cắt lá bệnh, dọn ruộng", "Trước khi đào 10-14 ngày thì cắt thân")[0] == 1  # việc khác không bị dời


def test_expert_case_is_found_by_crop_when_disease_is_not_named():
    from app.mcp.tools import _expert_record
    assert _expert_record(_ASK, "u", _Cases(_TOMATO, _POTATO)) is _POTATO
    assert _expert_record("lập kế hoạch cho lúa theo lời chuyên gia", "u", _Cases(_TOMATO, _POTATO)) is None
