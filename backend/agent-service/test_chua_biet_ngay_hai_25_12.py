"""Chưa biết ngày hái thì thẻ tạo kế hoạch không có lần phun cần cách ly (web thật 25/12)."""
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from app.agent.harvest_text import harvest_is_unknown
from app.agent.memory import stm_memory
from app.agent.plan_card import card_context, card_request, corrects_card_harvest, last_card, remember_card, waiting_spray_note
from app.agent.vn_dates import today_vn
from app.mcp import tools
from app.mcp.schema import PesticideItem

CHEMICAL = PesticideItem(id=2, name="Antracol 70WP", price=1, phi_days=7, is_allowed=True)
BIO = PesticideItem(id=3, name="Trichoderma", price=1, phi_days=0, is_allowed=True, medicine_type="Sinh học")
ASK = "Lập kế hoạch chữa bệnh ghẻ sẹo trên cây bưởi. "


def _spray(**extra):
    return {"step_type": "SPRAY", "title": "Phun Antracol", "scheduled_date": "2026-12-27", "product_id": 2, "step_order": 2, **extra}


def _propose(message, days=None, steps=None, harvest=None, store=None, records=()):
    client = MagicMock()
    client.create_care_plan_proposal.return_value = (201, {"id": "p1"})
    client.fetch_farmer_diagnosis_history.return_value = list(records)
    client.search_medicines.side_effect = store or (lambda **_: SimpleNamespace(items=[CHEMICAL, BIO]))
    steps = steps if steps is not None else [
        {"step_type": "CULTURAL", "title": "Tỉa cành", "scheduled_date": "2026-12-26", "step_order": 1}, _spray(),
        {"step_type": "RECHECK", "title": "Kiểm tra lá sau khi phun", "scheduled_date": "2026-12-30", "step_order": 3}]
    op = {"op": "create_plan", "title": "Vườn bưởi", "plant_name": "Cam / Cây có múi", "disease_code": "KHONG_CO", "steps": steps}
    if harvest:
        op["harvest_date"] = harvest
    user = tools.set_authenticated_user_id("9b7632fc-e958-46ac-b508-9692d3cdac77")
    turn = tools.set_agent_turn_context("t", "c", message=message, harvest_days_left=days, shared={})
    try:
        with patch.object(tools, "CoreApiClient", return_value=client):
            result = tools.propose_care_plan_change(operations=[op], summary="Phun Antracol cho bưởi")
    finally:
        tools.reset_agent_turn_context(turn)
        tools.reset_authenticated_user_id(user)
    call = client.create_care_plan_proposal.call_args
    return result, (call.kwargs if call else None)


def _types(sent):
    return [s["step_type"] for s in sent["operations"][0]["steps"]]


@pytest.mark.parametrize("message, days", [
    ("chưa biết ngày hái", None), ("chưa biết", None), ("chua biet, co phun thuoc", None),
    ("chưa biết ngày hái", 30),  # 30 là số ngày cũ của phiên, câu người dùng thắng
    ("ngày hái thì chưa rõ", 30), ("chưa chắc bao giờ hái", 30), ("", None),
])
def test_no_spray_when_harvest_is_unknown(message, days):
    result, sent = _propose(ASK + message, days)
    assert _types(sent) == ["CULTURAL", "RECHECK"] and not sent["operations"][0].get("harvest_date")
    assert result["sprays_waiting_harvest"] == ["Antracol 70WP"]
    assert sent["operations"][0]["steps"][1]["title"] == "Kiểm tra lá" and "Antracol" not in sent["summary"]
    assert all("step_order" not in s for s in sent["operations"][0]["steps"])


@pytest.mark.parametrize("message", ["", "chưa rõ mức bệnh, có phun thuốc", "không biết bệnh gì"])
def test_known_harvest_the_model_forgot_is_written_on_the_card(message):
    result, sent = _propose(ASK + message, 30)
    assert "SPRAY" in _types(sent) and "sprays_waiting_harvest" not in result
    assert sent["operations"][0]["harvest_date"] == (today_vn() + timedelta(days=30)).isoformat()


def test_harvest_on_the_card_keeps_the_spray():
    result, sent = _propose(ASK, harvest=(today_vn() + timedelta(days=40)).isoformat())
    assert "SPRAY" in _types(sent) and "sprays_waiting_harvest" not in result


@pytest.mark.parametrize("step, kept", [
    (_spray(product_id=3, title="Phun Trichoderma"), True),
    ({**_spray(title="Phun chế phẩm sinh học"), "product_id": None}, True),
    ({**_spray(title="Phun thuốc trị nấm"), "product_id": None}, False),
    (_spray(product_id=99), False),
])
def test_only_sprays_that_need_no_wait_stay(step, kept):
    _, sent = _propose(ASK, steps=[{"step_type": "CULTURAL", "title": "Tỉa", "scheduled_date": "2026-12-26"}, step])
    assert ("SPRAY" in _types(sent)) is kept


def test_store_down_means_no_spray():
    def down(**_):
        raise ConnectionError("x")
    _, sent = _propose(ASK, store=down)
    assert "SPRAY" not in _types(sent)


def test_card_with_only_sprays_is_sent_back():
    result, sent = _propose(ASK, steps=[_spray()])
    assert result["error_code"] == "PLAN_STEPS_REQUIRED" and sent is None


def test_telling_the_harvest_day_brings_the_medicine_back():
    card = {"title": "Chữa ghẻ sẹo", "plant_name": "Cam / Cây có múi", "steps": [], "sprays_waiting_harvest": ["Antracol 70WP"]}
    assert corrects_card_harvest(card, "1 tháng nữa hái", today_vn())
    assert "có phun thuốc Antracol 70WP" in card_request(card, "1 tháng nữa hái")
    assert "Antracol" not in card_request(card, "đổi ngày tỉa cành")
    assert "Antracol 70WP" in waiting_spray_note(["Antracol 70WP"])


@pytest.mark.parametrize("text, expected", [
    ("chưa biết ngày hái", True), ("Chua biet ngay hai, khong phun thuoc", True), ("chưa biết ạ", True), ("ngày hái chưa rõ", True),
    ("chưa biết ngày hái, chắc 20 ngày nữa hái", False), ("không biết hai loại này khác gì", False), ("khong biet hai loai nay khac gi", False),
    ("không biết trước khi hái phải ngừng phun bao lâu", False), ("chưa biết bệnh gì", False), ("chưa rõ mức bệnh", False),
])
def test_reads_harvest_unknown(text, expected):
    assert harvest_is_unknown(text) is expected


def test_expert_medicine_is_named_even_when_the_model_skips_the_spray():
    records = [{"expert_confirmed": True, "disease_name": "Bệnh ghẻ sẹo",
                "expert_notes": "Tỉa cành.\nThuốc tham khảo: Antracol 70WP, cách ly 7 ngày (https://x/store/2)\nThuốc tham khảo: Trichoderma (https://x/store/3)"}]
    care = [{"step_type": "CULTURAL", "title": "Tỉa", "scheduled_date": "2026-12-26"}]
    asked = ASK + "theo lời chuyên gia dặn. chưa biết ngày hái"
    assert _propose(asked, steps=care, records=records)[0]["sprays_waiting_harvest"] == ["Antracol 70WP"]
    assert "sprays_waiting_harvest" not in _propose(asked + ", không phun thuốc", steps=care, records=records)[0]


def test_editing_the_card_keeps_the_waiting_medicine():
    plan = {"op": "create_plan", "title": "Vườn bưởi", "steps": []}
    remember_card("c-cho", "user:x", [plan], ["Antracol 70WP"], True)
    remember_card("c-cho", "user:x", [plan])
    card = last_card("c-cho", "user:x")
    assert card["sprays_waiting_harvest"] == ["Antracol 70WP"] and "theo lời chuyên gia dặn" in card_request(card, "đổi ngày tỉa cành")
    assert "Cửa hàng CÓ thuốc này" in card_context(card, "đổi ngày tỉa cành")
    remember_card("c-cho", "user:x", [{**plan, "harvest_date": "2027-02-01"}])
    assert "sprays_waiting_harvest" not in last_card("c-cho", "user:x")


def test_old_harvest_sent_by_the_web_is_ignored_after_unknown():
    memory = type(stm_memory)()
    memory.record_turn("c1", "chào", "chào", owner_id="user:x", harvest_days_left=30)
    memory.forget_harvest("c1", "user:x", 30)
    assert memory.get_session_context("c1", owner_id="user:x")["harvest_days_left"] is None
    assert memory.is_stale_harvest("c1", "user:x", 30)
    assert not memory.is_stale_harvest("c1", "user:x", 45) and not memory.is_stale_harvest("c2", "user:x", 30)


def test_lavi_stops_using_the_old_days_for_the_whole_chat():
    import test_lavi_dates_harvest as base

    with patch("app.agent.react_agent._is_real_streaming_enabled", return_value=False):
        ask = lambda text, days=30: base._run(text, "Cắt lá bệnh.", plans=[], conv="conv-chua-biet", harvest_days_left=days)[1]
        assert "30 ngày" in ask("cà chua bị mốc sương thì làm sao")
        assert "30 ngày" not in ask("có phun thuốc hóa học, chưa biết ngày hái")
        assert "30 ngày" not in ask("xịt thuốc gì cho cà chua mốc sương")
        assert "45 ngày" in ask("xịt thuốc gì cho cà chua mốc sương", 45)  # chọn ngày mới ở khung vườn thì dùng


def test_card_already_shown_is_not_reported_as_failed():
    import test_plan_intent as plan
    from app.agent.resilience import circuit_breaker

    circuit_breaker.reset()
    resp, *_ = plan._run([plan.CREATE, RuntimeError("quota")])
    circuit_breaker.reset()
    assert len(resp.plan_proposals) == 1
    assert "Thẻ kế hoạch đã soạn xong" in resp.final_answer and "chưa tạo được" not in resp.final_answer


def test_auto_attached_plan_does_not_answer_for_the_farmer():
    import test_lavi_dates_harvest as base

    plans = [{"id": base.PLAN_A, "plant_name": "Cà chua", "title": "Cà chua lô A", "days_to_harvest": 30}]
    full = {**base._full_plan(), "days_to_harvest": 30}
    with patch("app.agent.react_agent._is_real_streaming_enabled", return_value=False):
        ask = lambda text, conv: base._run(text, "Cắt lá bệnh.", plans=plans, full_plan=full, conv=conv)
        ask("cà chua bị mốc sương, tôi chưa biết ngày hái", "conv-tu-gan")
        assert stm_memory.said_harvest_unknown("conv-tu-gan", f"user:{base.USER}")
        with patch("app.agent.react_agent.post_filter_response", side_effect=lambda text, **kw: seen.append(kw["harvest_days_left"]) or text):
            seen = []
            ask("xịt thuốc gì cho cà chua mốc sương", "conv-tu-gan")
            ask("20 ngày nữa hái, xịt thuốc gì cho cà chua mốc sương", "conv-tu-gan")
            ask("xịt thuốc gì cho cà chua mốc sương", "conv-khac")
        assert seen == [None, 20, 30]


@pytest.mark.parametrize("message, asks", [
    ("Lập kế hoạch cho cà chua, có phun thuốc. Tôi chưa biết ngày hái.", False), ("Lập kế hoạch cho cà chua, có phun thuốc.", True),
])
def test_does_not_ask_again_what_was_said(message, asks):
    from app.agent.plan_intent import missing_plan_info

    assert ("harvest" in missing_plan_info(message, None, True, True)) is asks


@pytest.mark.parametrize("message, waits", [
    ("có phun thuốc. Tôi chưa biết ngày hái", True), ("có phun thuốc nhưng chỉ dùng thuốc sinh học, chưa biết ngày hái", False),
    ("không phun thuốc, chưa biết ngày hái", False), ("chưa biết ngày hái", False),
])
def test_asked_spray_is_remembered_until_the_harvest_is_known(message, waits):
    care = [{"step_type": "CULTURAL", "title": "Cắt lá", "scheduled_date": "2026-12-26"}]
    result, _ = _propose("Lập kế hoạch cho cà chua, " + message, steps=care)
    assert bool(result.get("sprays_waiting_harvest")) is waits
    if waits:
        card = {"title": "A", "plant_name": "Cà chua", "steps": [], "sprays_waiting_harvest": result["sprays_waiting_harvest"]}
        assert ", có phun thuốc. 2 tháng nữa hái" in card_request(card, "2 tháng nữa hái")
        assert "BẮT BUỘC thêm MỘT bước SPRAY" in card_context(card, "2 tháng nữa hái")
        assert "BẮT BUỘC thêm" not in card_context(card, "đổi ngày cắt lá")
