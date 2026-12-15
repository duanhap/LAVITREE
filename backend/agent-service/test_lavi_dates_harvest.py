"""
B1 / B2 (UAT 13/12/2026, TASK-68 đợt 2 phần B):
- B1: Lavi gọi Chủ nhật 20/12 là "hôm nay" khi hôm nay là Chủ nhật 13/12.
- B2: người dùng nói "1 tháng nữa mới hái" (hoặc đã có kế hoạch) mà Lavi vẫn ghi "Chưa rõ ngày thu hoạch".
Đồng hồ cố định: Chủ nhật, Thứ Hai, cuối tháng, cuối năm (31/12 -> 01/01).
"""

from __future__ import annotations

import os
import sys
from datetime import date
from unittest.mock import patch

import pytest

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

os.environ.setdefault("PERSISTENT_MEMORY_ENABLED", "false")

from app.agent.guardrails import post_filter_response
from app.agent.harvest_text import extract_harvest_days_from_text
from app.agent.memory import ShortTermMemory
from app.agent.plan_autoattach import (
    MANY,
    NONE,
    PLANT_MATCH,
    SINGLE,
    message_mentions_other_crop,
    pick_plan_for_message,
)
from app.agent.react_agent import ReActAgent, plan_days_from_tool
from app.agent.resilience import circuit_breaker
from app.agent.vn_dates import build_date_context, describe_date, fix_today_mentions, relative_day_label

SUNDAY = date(2026, 12, 13)
MONDAY = date(2026, 12, 14)
MONTH_END = date(2026, 11, 30)  # Thứ Hai, ngày cuối tháng 11
YEAR_END = date(2026, 12, 31)  # Thứ Năm
USER = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
PLAN_A = "11111111-2222-3333-4444-555555555555"
PLAN_B = "66666666-7777-8888-9999-000000000000"


# ---------------- B1: ngữ cảnh ngày ----------------

class TestDateContext:
    def test_sunday_gives_week_ranges_and_sunday_rule(self):
        text = build_date_context(SUNDAY)
        assert "Chủ nhật, 2026-12-13" in text
        assert "13/12/2026" in text
        assert "Tuần này (Thứ Hai → Chủ nhật): Thứ Hai 07/12 → Chủ nhật 13/12" in text
        assert "Tuần sau: Thứ Hai 14/12 → Chủ nhật 20/12" in text
        assert "Hôm nay là Chủ nhật, ngày CUỐI của tuần này" in text
        assert "Chủ nhật 20/12 là Chủ nhật TUẦN SAU, không phải hôm nay" in text
        assert "ngày mai là Thứ Hai 14/12" in text

    def test_monday_has_no_sunday_rule(self):
        text = build_date_context(MONDAY)
        assert "Tuần này (Thứ Hai → Chủ nhật): Thứ Hai 14/12 → Chủ nhật 20/12" in text
        assert "Tuần sau: Thứ Hai 21/12 → Chủ nhật 27/12" in text
        assert "ngày CUỐI của tuần này" not in text

    def test_month_end_week_crosses_month(self):
        text = build_date_context(MONTH_END)
        assert "Thứ Hai, 2026-11-30" in text
        assert "Thứ Hai 30/11 → Chủ nhật 06/12" in text
        assert "ngày mai là Thứ Ba 01/12" in text

    def test_year_end_week_crosses_year(self):
        text = build_date_context(YEAR_END)
        assert "Thứ Năm, 2026-12-31" in text
        assert "Thứ Hai 28/12 → Chủ nhật 03/01" in text
        assert "Tuần sau: Thứ Hai 04/01 → Chủ nhật 10/01" in text
        assert "ngày mai là Thứ Sáu 01/01" in text
        assert "Thứ Sáu 2027-01-01 (01/01)" in text


class TestRelativeLabels:
    @pytest.mark.parametrize(
        "today,target,label",
        [
            (SUNDAY, date(2026, 12, 13), "hôm nay"),
            (SUNDAY, date(2026, 12, 14), "ngày mai"),
            (SUNDAY, date(2026, 12, 20), "còn 7 ngày"),
            (SUNDAY, date(2026, 12, 11), "đã qua 2 ngày"),
            (MONDAY, date(2026, 12, 13), "hôm qua, đã qua 1 ngày"),
            (MONTH_END, date(2026, 12, 1), "ngày mai"),
            (YEAR_END, date(2027, 1, 1), "ngày mai"),
            (YEAR_END, date(2027, 1, 10), "còn 10 ngày"),
        ],
    )
    def test_labels(self, today, target, label):
        assert relative_day_label(target, today) == label

    def test_describe_date_crosses_year(self):
        assert describe_date("2027-01-01", YEAR_END) == "Thứ Sáu 01/01/2027 (2027-01-01, ngày mai)"
        assert describe_date("không phải ngày", YEAR_END) == "không phải ngày"


class TestFixTodayMentions:
    def test_sunday_wrong_today_is_relabelled(self):
        text, fixed = fix_today_mentions("Hôm nay (20/12/2026): phun Ridomil Gold.", SUNDAY)
        assert text == "Còn 7 ngày nữa (20/12/2026): phun Ridomil Gold."
        assert fixed == ["2026-12-20"]

    def test_correct_today_is_kept(self):
        for answer in ("Hôm nay (13/12/2026): tưới gốc.", "hôm nay, Chủ nhật 13/12, tưới gốc"):
            text, fixed = fix_today_mentions(answer, SUNDAY)
            assert text == answer and fixed == []

    def test_other_date_in_same_sentence_is_not_touched(self):
        text, fixed = fix_today_mentions("Hôm nay mưa, tới 20/12 hãy phun.", SUNDAY)
        assert fixed == [] and text.startswith("Hôm nay mưa")

    def test_monday_yesterday(self):
        text, _ = fix_today_mentions("Hôm nay là ngày 13/12: cắt lá.", MONDAY)
        assert text.startswith("Hôm qua là ngày 13/12")

    def test_year_end_tomorrow_without_year(self):
        text, fixed = fix_today_mentions("Hôm nay (01/01): thu hoạch.", YEAR_END)
        assert text == "Ngày mai (01/01): thu hoạch." and fixed == ["2027-01-01"]

    def test_month_end(self):
        text, _ = fix_today_mentions("hôm nay 01/12 bón phân", MONTH_END)
        assert text == "ngày mai 01/12 bón phân"


# ---------------- B2: đọc ngày thu hoạch ----------------

class TestHarvestPhrases:
    @pytest.mark.parametrize(
        "phrase,days",
        [
            ("1 tháng nữa mới hái", 30),
            ("một tháng nữa mới thu hoạch", 30),
            ("mot thang nua moi thu hoach", 30),
            ("1 thang nua moi hai", 30),
            ("hai tháng nữa thu hoạch", 60),
            ("nửa tháng nữa thu hoạch", 15),
            ("nua thang nua moi hai", 15),
            ("1 tháng rưỡi nữa mới hái", 45),
            ("tháng rưỡi nữa mới thu hoạch", 45),
            ("1 tuần rưỡi nữa hái", 10),
            ("hai tuan nua moi hai", 14),
            ("ba ngay nua thu hoach", 3),
            ("muoi lam ngay nua moi hai", 15),
            ("30 ngày nữa mới hái", 30),
            ("thu hoạch ngày 20/12", 7),
            ("20/12 mới hái", 7),
            ("thu hoach 25/12", 12),
            ("thu hoạch 20 thang 12", 7),
            ("cuối tháng mới thu hoạch", 9),  # 10 ngày cuối tháng 12 bắt đầu từ 22/12
            ("cuoi thang moi hai", 9),
            ("đầu tháng sau mới hái", 19),  # 01/01/2027
            ("dau thang sau moi hai", 19),
        ],
    )
    def test_phrase_on_sunday(self, phrase, days):
        assert extract_harvest_days_from_text(phrase, SUNDAY) == days

    @pytest.mark.parametrize(
        "phrase",
        ["tôi có hai cây cà chua", "cắt tỉa lá 2 ngày nữa", "mot thang nay mua nhieu", "hai la bi dom"],
    )
    def test_not_a_harvest_date(self, phrase):
        assert extract_harvest_days_from_text(phrase, SUNDAY) is None

    def test_year_end_month_phrases(self):
        assert extract_harvest_days_from_text("đầu tháng sau thu hoạch", YEAR_END) == 1
        assert extract_harvest_days_from_text("cuối tháng mới hái", YEAR_END) == 0
        assert extract_harvest_days_from_text("thu hoạch 02/01", YEAR_END) == 2

    def test_conservative_minimum(self):
        assert extract_harvest_days_from_text("1 tháng nữa mới hái, có lô 2 tuần nữa hái", SUNDAY) == 14

    def test_session_keeps_parsed_month(self):
        memory = ShortTermMemory()
        memory.record_turn("conv-b2-month", "Cà chua 1 tháng nữa mới hái", "Dạ, Lavi ghi nhận.", owner_id="guest:1")
        ctx = memory.get_session_context("conv-b2-month", owner_id="guest:1")
        assert ctx["harvest_days_left"] == 30


class TestPickPlan:
    def _plans(self, *names):
        return [
            {"id": pid, "title": f"Lô {name}", "plant_name": name, "days_to_harvest": 20 + i}
            for i, (pid, name) in enumerate(zip((PLAN_A, PLAN_B, "p3"), names))
        ]

    def test_single_plan(self):
        plan, reason = pick_plan_for_message(self._plans("Cà chua"), "tuần này làm gì")
        assert reason == SINGLE and plan["id"] == PLAN_A

    def test_plant_match_among_many(self):
        plan, reason = pick_plan_for_message(self._plans("Cà chua", "Khoai tây"), "khoai tay bi dom la")
        assert reason == PLANT_MATCH and plan["id"] == PLAN_B

    def test_many_without_match(self):
        plan, reason = pick_plan_for_message(self._plans("Cà chua", "Khoai tây"), "tuần này làm gì")
        assert plan is None and reason == MANY

    def test_two_plans_same_plant_is_ambiguous(self):
        plan, reason = pick_plan_for_message(self._plans("Cà chua", "Cà chua"), "cà chua bị mốc")
        assert plan is None and reason == MANY

    def test_no_plans(self):
        assert pick_plan_for_message([], "x") == (None, NONE)
        assert pick_plan_for_message(None, "x") == (None, NONE)

    def test_single_plan_skipped_when_message_mentions_other_crop(self):
        for msg in (
            "Cây anh đào bị phấn trắng xử lý sao?",
            "cây nho bị mốc",
            "vườn cam vàng lá",
            "khoai tây phun gì",
            "cay nho bi moc",
            "vuon cam vang la",
            "khoai tay phun gi",
        ):
            plan, reason = pick_plan_for_message(self._plans("Cà chua"), msg)
            assert plan is None and reason == NONE, msg
        assert message_mentions_other_crop("Tomato___Late_blight", "Cây khoai tây bị sương mai") is True
        assert message_mentions_other_crop("Tomato___Late_blight", "Bệnh mốc sương cà chua phun thuốc gì?") is False

    @pytest.mark.parametrize(
        "msg",
        [
            "cây còn nhỏ thì phun thuốc gì",
            "cây nhỏ phun thuốc gì",
            "cảm ơn, vậy giờ phun thuốc gì",
            "lứa này phun thuốc gì",
            "tạo kế hoạch mới giúp tôi",
            "đảo đất quanh gốc có nên không",
            "cay con nho thi phun thuoc gi",
            "cam on, vay gio phun thuoc gi",
            "lua nay phun thuoc gi",
        ],
    )
    def test_single_plan_kept_on_ambiguous_vietnamese_words(self, msg):
        plan, reason = pick_plan_for_message(self._plans("Cà chua"), msg)
        assert reason == SINGLE and plan is not None and plan["id"] == PLAN_A, msg
        assert message_mentions_other_crop("Tomato___Late_blight", msg) is False
        assert message_mentions_other_crop("Cà chua", msg) is False

    def test_unaccented_crop_matching_does_not_steal_unrelated_plan(self):
        plan, reason = pick_plan_for_message(self._plans("Cà chua", "Cam"), "cảm ơn, giờ phun gì")
        assert plan is None and reason == MANY
        plan2, reason2 = pick_plan_for_message(self._plans("Cà chua", "Cam"), "vườn cam vàng lá")
        assert reason2 == PLANT_MATCH and plan2 is not None and plan2["id"] == PLAN_B

    def test_days_from_tools(self):
        assert plan_days_from_tool("get_care_plan", {"plan": {"days_to_harvest": 12}}) == 12
        assert plan_days_from_tool("list_my_care_plans", {"items": [{"days_to_harvest": 5}]}) == 5
        assert plan_days_from_tool("list_my_care_plans", {"items": [{"days_to_harvest": 5}, {"days_to_harvest": 9}]}) is None
        assert plan_days_from_tool("get_care_plan", {"plan": None}) is None


class TestHarvestGuardrailLine:
    def test_known_days_never_say_unknown(self):
        text = post_filter_response("Bạn có thể dùng Ridomil.", harvest_days_left=3, had_phi_violation=True)
        assert "Chưa rõ ngày thu hoạch" not in text
        assert "3 ngày tới" in text

    def test_unknown_days_still_warn(self):
        text = post_filter_response("Bạn có thể dùng Ridomil.", harvest_days_left=None, had_phi_violation=True)
        assert "Chưa rõ ngày thu hoạch" in text


# ---------------- Tích hợp với agent (Gemini giả, đồng hồ cố định) ----------------

class _Part:
    def __init__(self, text=None, function_call=None):
        self.text = text
        self.function_call = function_call


class _Resp:
    def __init__(self, text):
        self.candidates = [type("C", (), {"content": type("X", (), {"parts": [_Part(text=text)]})()})()]


def _full_plan(plan_id=PLAN_A, plant="Cà chua", days=30):
    return {
        "id": plan_id, "title": f"{plant} lô A", "plant_name": plant, "disease_code": "Tomato___Late_blight",
        "disease_name_vi": "Bệnh mốc sương cà chua", "location": "Đà Lạt, Lâm Đồng",
        "harvest_date": "2027-01-12", "days_to_harvest": days, "max_phi_days": 7,
        "last_safe_spray_date": "2027-01-05", "status": "ACTIVE", "missing_fields": [], "phi_warnings": [],
        "steps": [
            {"id": "s1", "step_type": "SPRAY", "title": "Phun Ridomil", "scheduled_date": "2026-12-13", "status": "TODO"},
            {"id": "s2", "step_type": "CULTURAL", "title": "Cắt lá già", "scheduled_date": "2026-12-20", "status": "TODO"},
            {"id": "s3", "step_type": "RECHECK", "title": "Kiểm tra lại", "scheduled_date": "2026-12-11", "status": "TODO"},
        ],
    }


def _run(message, answer, *, plans, full_plan=None, conv="conv-b", harvest_days_left=None):
    circuit_breaker.reset()
    prompts = []

    def fake_gemini(**kwargs):
        contents = kwargs.get("contents") or []
        parts = contents[-1].get("parts") if contents and isinstance(contents[-1], dict) else []
        if parts:
            prompts.append(parts[0].get("text", ""))
        return _Resp(answer)

    with patch("app.agent.vn_dates.today_vn", return_value=SUNDAY), \
         patch("app.agent.harvest_text.today_vn", return_value=SUNDAY), \
         patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick", return_value=plans) as mock_list, \
         patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=full_plan) as mock_fetch, \
         patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
         patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake_gemini):
        resp = ReActAgent(max_iterations=2).run(
            message=message,
            conversation_id=conv,
            owner_id=f"user:{USER}",
            harvest_days_left=harvest_days_left,
        )
    return resp, prompts[0] if prompts else "", mock_list, mock_fetch


class TestAgentIntegration:
    def test_single_plan_is_attached_and_steps_are_labelled(self):
        resp, prompt, _, mock_fetch = _run(
            "tuần này tôi cần làm gì",
            "Hôm nay (20/12/2026): cắt lá già.",
            plans=[{"id": PLAN_A, "plant_name": "Cà chua", "days_to_harvest": 30}],
            full_plan=_full_plan(),
            conv="conv-b-single",
        )
        mock_fetch.assert_called_once_with(USER, PLAN_A)
        assert "[KẾ HOẠCH CHĂM VƯỜN ĐANG CHỌN]" in prompt
        assert "Hệ thống tự gắn kế hoạch này vì người dùng chỉ có kế hoạch này" in prompt
        assert "Số ngày dự kiến đến kỳ thu hoạch: 30 ngày" in prompt
        assert "Chủ nhật 13/12/2026 (2026-12-13, hôm nay)" in prompt
        assert "Chủ nhật 20/12/2026 (2026-12-20, còn 7 ngày)" in prompt
        assert "Thứ Sáu 11/12/2026 (2026-12-11, đã qua 2 ngày)" in prompt
        assert "ngày CUỐI của tuần này" in prompt
        # Hậu kiểm B1
        assert "Hôm nay (20/12/2026)" not in resp.final_answer
        assert "Còn 7 ngày nữa (20/12/2026)" in resp.final_answer

    def test_plant_match_among_many_is_attached(self):
        _, prompt, _, mock_fetch = _run(
            "khoai tây nhà tôi bị đốm, phun gì",
            "Bạn nên cắt lá bệnh.",
            plans=[
                {"id": PLAN_A, "plant_name": "Cà chua", "days_to_harvest": 30},
                {"id": PLAN_B, "plant_name": "Khoai tây", "days_to_harvest": 12},
            ],
            full_plan=_full_plan(PLAN_B, "Khoai tây", 12),
            conv="conv-b-match",
        )
        mock_fetch.assert_called_once_with(USER, PLAN_B)
        assert "kế hoạch duy nhất có loại cây được nhắc" in prompt
        assert "Số ngày dự kiến đến kỳ thu hoạch: 12 ngày" in prompt

    def test_many_plans_ask_lavi_to_look_them_up(self):
        _, prompt, _, mock_fetch = _run(
            "phun gì cho cây",
            "Bạn nên cắt lá bệnh.",
            plans=[
                {"id": PLAN_A, "plant_name": "Cà chua", "days_to_harvest": 30},
                {"id": PLAN_B, "plant_name": "Khoai tây", "days_to_harvest": 12},
            ],
            conv="conv-b-many",
        )
        mock_fetch.assert_not_called()
        assert "[KẾ HOẠCH CHĂM VƯỜN ĐANG CHỌN]" not in prompt
        assert "Người dùng có 2 kế hoạch chăm vườn đang theo dõi" in prompt
        assert "gọi list_my_care_plans" in prompt

    def test_text_month_beats_unknown_and_shorter_wins_over_plan(self):
        _, prompt, _, _ = _run(
            "1 tháng nữa mới hái, có phun được không",
            "Bạn còn đủ thời gian cách ly.",
            plans=[],
            conv="conv-b-text",
        )
        assert "Số ngày dự kiến đến kỳ thu hoạch: 30 ngày" in prompt
        assert "Không rõ" not in prompt

        _, prompt, _, _ = _run(
            "2 tuần nữa hái",
            "Được.",
            plans=[{"id": PLAN_A, "plant_name": "Cà chua", "days_to_harvest": 30}],
            full_plan=_full_plan(),
            conv="conv-b-text-plan",
        )
        assert "Số ngày dự kiến đến kỳ thu hoạch: 14 ngày" in prompt

    def test_guest_never_lists_plans(self):
        circuit_breaker.reset()
        with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick") as mock_list, \
             patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", return_value=_Resp("Chào bạn")):
            ReActAgent(max_iterations=2).run(message="chào", conversation_id="conv-b-guest", owner_id="guest:1.2.3.4")
        mock_list.assert_not_called()

    @pytest.mark.parametrize(
        "msg",
        [
            "cây còn nhỏ thì phun thuốc gì",
            "cảm ơn, vậy giờ phun thuốc gì",
            "lứa này phun thuốc gì",
            "lá có đốm màu cam thì phun thuốc gì",
            "đào rãnh thoát nước rồi thì phun thuốc gì",
            "bón bã cà phê rồi thì phun thuốc gì",
            "quả nho nhỏ bị thối",
            "tôi cam kết sắp hái",
            "trồng xen với ngô",
            "cay nho qua",
        ],
    )
    def test_ambiguous_phrases_keep_3_day_plan_over_30_day_profile(self, msg):
        _, prompt, _, mock_fetch = _run(
            msg,
            "Dùng chế phẩm sinh học.",
            plans=[{"id": PLAN_A, "plant_name": "Cà chua", "days_to_harvest": 3}],
            full_plan=_full_plan(PLAN_A, "Cà chua", 3),
            harvest_days_left=30,
            conv=f"conv-72-1-{hash(msg)}",
        )
        mock_fetch.assert_called_once_with(USER, PLAN_A)
        assert "Số ngày dự kiến đến kỳ thu hoạch: 3 ngày" in prompt
        assert "Số ngày dự kiến đến kỳ thu hoạch: 30 ngày" not in prompt

    @pytest.mark.parametrize(
        "msg",
        [
            "cây nho bị mốc",
            "vườn cam vàng lá",
            "khoai tây phun gì",
            "cay nho bi moc",
            "nho bị mốc thì phun gì",
        ],
    )
    def test_explicit_other_crop_does_not_attach_tomato_plan_or_leak_30_days(self, msg):
        _, prompt, _, mock_fetch = _run(
            msg,
            "Cần kiểm tra kỹ loại cây.",
            plans=[{"id": PLAN_A, "plant_name": "Cà chua", "days_to_harvest": 3}],
            full_plan=_full_plan(PLAN_A, "Cà chua", 3),
            harvest_days_left=30,
            conv=f"conv-72-1-other-{hash(msg)}",
        )
        mock_fetch.assert_not_called()
        assert "[KẾ HOẠCH CHĂM VƯỜN ĐANG CHỌN]" not in prompt
        assert "Số ngày dự kiến đến kỳ thu hoạch:" not in prompt
        assert "30 ngày" not in prompt

    # 72-1c: có từ hai kế hoạch vẫn phải nhận ra cây của chính người dùng
    GRAPE_AND_TOMATO = [
        {"id": PLAN_A, "plant_name": "Nho", "days_to_harvest": 3},
        {"id": PLAN_B, "plant_name": "Cà chua", "days_to_harvest": 60},
    ]

    @pytest.mark.parametrize(
        "msg",
        [
            "phun thuốc gì cho nho",
            "nho nhà tôi phun thuốc gì",
            "giàn nho bị mốc phun gì",
            "phun gi cho nho",
            "vườn nho phun thuốc gì",
        ],
    )
    def test_own_crop_among_two_plans_uses_its_3_days(self, msg):
        _, prompt, _, mock_fetch = _run(
            msg,
            "Dùng chế phẩm sinh học.",
            plans=self.GRAPE_AND_TOMATO,
            full_plan=_full_plan(PLAN_A, "Nho", 3),
            harvest_days_left=30,
            conv=f"conv-72-1c-{hash(msg)}",
        )
        mock_fetch.assert_called_once_with(USER, PLAN_A)
        assert "Số ngày dự kiến đến kỳ thu hoạch: 3 ngày" in prompt
        assert "Số ngày dự kiến đến kỳ thu hoạch: 30 ngày" not in prompt

    @pytest.mark.parametrize("msg", ["cây còn nhỏ thì phun thuốc gì", "quả nho nhỏ bị thối"])
    def test_small_is_not_grape_among_two_plans(self, msg):
        _, prompt, _, mock_fetch = _run(
            msg,
            "Dùng chế phẩm sinh học.",
            plans=self.GRAPE_AND_TOMATO,
            full_plan=_full_plan(PLAN_A, "Nho", 3),
            harvest_days_left=30,
            conv=f"conv-72-1c-small-{hash(msg)}",
        )
        mock_fetch.assert_not_called()
        assert "[KẾ HOẠCH CHĂM VƯỜN ĐANG CHỌN]" not in prompt

    @pytest.mark.parametrize("msg", ["phun gì cho nho", "phun gi cho nho", "nho nhà tôi phun thuốc gì"])
    def test_own_crop_as_single_plan_is_kept(self, msg):
        _, prompt, _, mock_fetch = _run(
            msg,
            "Dùng chế phẩm sinh học.",
            plans=self.GRAPE_AND_TOMATO[:1],
            full_plan=_full_plan(PLAN_A, "Nho", 3),
            harvest_days_left=30,
            conv=f"conv-72-1c-single-{hash(msg)}",
        )
        mock_fetch.assert_called_once_with(USER, PLAN_A)
        assert "Số ngày dự kiến đến kỳ thu hoạch: 3 ngày" in prompt

    def test_longer_crop_name_does_not_match_shorter_plan(self):
        plans = [{"id": PLAN_A, "plant_name": "Ngô"}, {"id": PLAN_B, "plant_name": "Bí đỏ / Bí ngô"}]
        plan, reason = pick_plan_for_message(plans, "bí ngô phun gì")
        assert reason == PLANT_MATCH and plan["id"] == PLAN_B
        plan, reason = pick_plan_for_message(plans, "ngô nhà tôi phun gì")
        assert reason == PLANT_MATCH and plan["id"] == PLAN_A


# Lấy hàm thật lúc import (conftest thay hàm này bằng bản không gọi mạng trong lúc chạy test)
from app.mcp import client as _client_mod
_REAL_LIST = _client_mod.CoreApiClient.list_active_care_plans_quick


def test_plan_list_backs_off_after_core_is_unreachable(monkeypatch):
    import httpx

    calls = []

    def fail(*args, **kwargs):
        calls.append(1)
        raise httpx.ConnectError("không tới được Core")

    monkeypatch.setattr(_client_mod, "_plan_list_retry_at", 0.0)
    monkeypatch.setattr(_client_mod._shared_client, "get", fail)
    api = _client_mod.CoreApiClient()
    assert _REAL_LIST(api, USER) is None
    assert _REAL_LIST(api, USER) is None
    assert len(calls) == 1  # lượt sau không chờ Core nữa trong 60 giây
