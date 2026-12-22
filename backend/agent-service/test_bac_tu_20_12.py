"""Lời chê của bác Tư (vai AI) trên web thật 20/12/2026, phần trợ lý Lavi."""
from datetime import date, timedelta
from unittest.mock import patch

import pytest

import test_uat_20_12 as uat
from app.agent.guardrails import PHI_WARNING_TITLE, harvest_in, post_filter_response, soften_zero_days
from app.agent.memory import refines_harvest_range, stm_memory
from app.agent.plan_autoattach import MANY, TITLE_MATCH, pick_plan_for_message
from app.agent.plan_today import asks_today_tasks, means_rain, overdue_note, today_context_lines
from app.agent.react_agent import ReActAgent
from app.agent.vn_dates import today_vn
from app.agent.resilience import circuit_breaker

base = uat.base
TODAY = date(2026, 12, 20)
PLAN = {"title": "Vườn thử", "steps": [
    {"title": "Cắt tỉa lá", "scheduled_date": "2026-12-19", "status": "TODO"},
    {"title": "Phun Ortiva lần 1", "scheduled_date": "2026-12-19", "status": "TODO"},
    {"title": "Bón phân", "scheduled_date": "2026-12-18", "status": "DONE"},
    {"title": "Phun Ortiva lần 2", "scheduled_date": "2026-12-23", "status": "TODO"},
]}


class TestOverdue:
    @pytest.mark.parametrize("text,yes", [
        ("Vườn thử hôm nay tôi phải làm gì?", True), ("hom nay toi phai lam gi", True),
        ("Việc gì quá hạn trong vườn của tôi?", True), ("hôm nay trời có mưa không", False),
        ("cây bị sao đây", False),
    ])
    def test_asks_today(self, text, yes):
        assert asks_today_tasks(text) is yes

    def test_note_lists_only_unmentioned_overdue(self):
        q = "Vườn thử hôm nay tôi phải làm gì?"
        note = overdue_note(q, [PLAN], "Hôm nay chưa có việc. Ngày 23/12 có lịch phun.", TODAY)
        assert "Cắt tỉa lá (hẹn ngày 19/12" in note and "Phun Ortiva lần 1" in note and "Bón phân" not in note
        said = "Việc quá hạn: Cắt tỉa lá (19/12), Phun Ortiva lần 1 (19/12)."
        assert overdue_note(q, [PLAN], said, TODAY) is None
        assert overdue_note("cây bị sao", [PLAN], "", TODAY) is None

    def test_context_lists_every_plan(self):
        text = "\n".join(today_context_lines([PLAN, {"title": "Lô 2", "steps": []}], TODAY))
        assert "Vườn thử: QUÁ HẠN: Cắt tỉa lá (hẹn 19/12)" in text and "Lô 2: QUÁ HẠN: không có" in text


class TestStaleOverdue:
    """Việc trễ lâu không báo gấp: chỉ nhắc một câu ở cuối (góp ý 20/12)."""
    ASK = "Vườn thử hôm nay tôi phải làm gì?"
    OLD = {"title": "Vườn thử", "steps": [
        {"title": "Làm cỏ", "scheduled_date": "2026-11-10", "status": "TODO"},
        {"title": "Vun gốc", "scheduled_date": "2026-12-12", "status": "TODO"},
        {"title": "Tưới gốc", "scheduled_date": "2026-12-13", "status": "TODO"},
        {"title": "Cắt tỉa lá", "scheduled_date": "2026-12-19", "status": "TODO"},
        {"title": "Bón lót", "scheduled_date": "2026-11-01", "status": "DONE"},
    ]}

    def test_note_names_recent_first_and_counts_old(self):
        note = overdue_note(self.ASK, [self.OLD], "Hôm nay bạn rảnh.", TODAY)
        assert note.index("Cắt tỉa lá") < note.index("Tưới gốc") < note.index("Còn 2 việc trễ hơn 7 ngày")
        assert "Làm cỏ" not in note and "Vun gốc" not in note

    def test_old_reminder_not_repeated(self):
        said = "Cắt tỉa lá và Tưới gốc đã quá hạn. Còn 2 việc trễ lâu, có thể bạn quên đánh dấu."
        assert overdue_note(self.ASK, [self.OLD], said, TODAY) is None

    def test_asking_for_overdue_lists_everything(self):
        ask = "Việc gì quá hạn trong vườn của tôi?"
        note = overdue_note(ask, [self.OLD], "", TODAY)
        assert "Làm cỏ" in note and "Vun gốc" in note and "quên đánh dấu" not in note
        assert "Làm cỏ" in "\n".join(today_context_lines([self.OLD], TODAY, ask))

    def test_context_hides_old_names(self):
        text = "\n".join(today_context_lines([self.OLD], TODAY, self.ASK))
        assert "QUÁ HẠN: Cắt tỉa lá (hẹn 19/12); Tưới gốc (hẹn 13/12)." in text
        assert "TRỄ LÂU (hơn 7 ngày): 2 việc" in text and "Làm cỏ" not in text


def test_many_plans_keep_spray_with_pack_size_in_name():
    """Nhiều kế hoạch, không chọn cái nào: vẫn kể đủ việc quá hạn, tên thuốc có "100ml" không bị gỡ như liều pha."""
    yesterday = today_vn() - timedelta(days=1)
    plan = dict(PLAN, id=base.PLAN_A, steps=[
        {"title": "Phun Ortiva® 600SC 100ml (lần 1)", "product_name": "Ortiva® 600SC 100ml", "scheduled_date": yesterday.isoformat(), "status": "TODO"}])
    circuit_breaker.reset()
    with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick", return_value=[
            {"id": base.PLAN_A, "title": "Vườn thử", "plant_name": "Cà chua"}, {"id": "b", "title": "Lô hai", "plant_name": "Khoai tây"}]), \
         patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=plan), \
         patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
         patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=lambda **k: base._Resp("Hôm nay bạn rảnh.")):
        res = ReActAgent(max_iterations=2).run(message="hom nay toi phai lam gi", conversation_id="bactu-many", owner_id=f"user:{base.USER}")
    assert f"Phun Ortiva® 600SC 100ml (lần 1) (hẹn ngày {yesterday:%d/%m}" in res.final_answer
    assert "lược bỏ liều" not in res.final_answer


def test_plan_picked_by_title():
    plans = [{"id": "1", "title": "Vườn thử", "plant_name": "Cà chua"}, {"id": "2", "title": "UAT đợt 3", "plant_name": "Khoai tây"}]
    assert pick_plan_for_message(plans, "Vườn thử hôm nay tôi phải làm gì?") == (plans[0], TITLE_MATCH)
    assert pick_plan_for_message(plans, "hôm nay tôi phải làm gì?") == (None, MANY)


@pytest.mark.parametrize("text,yes", [
    ("mai mua ko", True), ("mai co mua khong", True), ("hom nay troi mua ko?", True),
    ("mai mua thuoc gi", False), ("mai mua phân ko", False), ("toi muon mua thuoc", False), ("mai mưa không", False),
])
def test_unaccented_rain(text, yes):
    assert means_rain(text) is yes


class TestUnderAWeek:
    def test_wording(self):
        assert "0 ngày" not in harvest_in(0)
        assert soften_zero_days("Chỉ còn 0 ngày nữa là thu hoạch nên đừng phun.") == "Sắp thu hoạch nên đừng phun."
        assert soften_zero_days("lịch thu hoạch đã đến (0 ngày nữa), đừng phun") == "lịch thu hoạch đã đến, đừng phun"
        assert soften_zero_days("cách ly 0 ngày") == "cách ly 0 ngày"
        assert soften_zero_days("còn 10 ngày nữa là thu hoạch") == "còn 10 ngày nữa là thu hoạch"

    def test_warning_never_says_zero_or_suggests_blocked_kind(self):
        med = {"name": "Chế phẩm sinh học Trichoderma Bacillus", "medicine_type": "Sinh học", "phi_days": 7, "is_allowed": True, "active_ingredient": "Trichoderma"}
        out = post_filter_response("Dùng Ridomil.", harvest_days_left=0, had_phi_violation=True, blocked_medicines=[med], allowed_medicines=[])
        assert PHI_WARNING_TITLE in out and "0 ngày" not in out
        assert "Trichoderma" not in out.split("GIẢI PHÁP AN TOÀN")[1]

    def test_refine_rule(self):
        assert refines_harvest_range(0, 5)
        assert not refines_harvest_range(0, 20) and not refines_harvest_range(3, 5) and not refines_harvest_range(0, 0)

    def _turn(self, message, conv, days):
        circuit_breaker.reset()
        seen = {}

        def fake(**kwargs):
            seen.setdefault("prompt", kwargs["contents"][-1]["parts"][0].get("text", ""))
            return base._Resp("Bạn ngắt lá bệnh nhé.")

        with patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake):
            ReActAgent(max_iterations=2).run(message=message, conversation_id=conv, owner_id="guest:bt", harvest_days_left=days)
        return seen["prompt"]

    def test_said_days_replace_bucket_and_are_remembered(self):
        conv = "bactu-harvest"
        stm_memory.clear(conv)
        first = self._turn("lá cà chua bị đốm nâu chữa sao", conv, 0)
        assert "SẮP HÁI" in first and "kỳ thu hoạch: 0" not in first
        assert "kỳ thu hoạch: 5 ngày" in self._turn("5 ngày nữa tôi mới hái, giờ xịt thuốc gì", conv, 0)
        assert "kỳ thu hoạch: 5 ngày" in self._turn("thế ngắt lá thôi à", conv, 0)
        # Nói xa hơn hẳn một tuần thì trái với "Dưới 1 tuần": vẫn giữ mức an toàn
        stm_memory.clear(conv)
        assert "SẮP HÁI" in self._turn("20 ngày nữa tôi mới hái", conv, 0)
