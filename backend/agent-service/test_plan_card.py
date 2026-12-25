"""UAT 23/12: đổi thuốc trong thẻ vừa soạn thì thẻ phải đổi thật; chưa đổi thì không được nói đã đổi."""
import uuid
from datetime import date
from unittest.mock import patch

import pytest

import test_lavi_dates_harvest as base
from app.agent.disease_mentions import disease_from_text
from app.agent.harvest_text import extract_harvest_days_from_text
from app.agent.plan_card import (
    CARD_NOT_CHANGED_NOTE, asks_card_change, card_request, correct_false_change, corrects_card_place, new_place_line, keep_card_steps, keep_card_title, last_card,
    pending_move_lines, prune_before_spray, remember_card, remember_edit, talk_about_card,
)
from app.agent.place_text import place_from_text
from app.agent.plan_intent import OTHER_PLACE_HINT, answered_plan_request, plan_question_text, wants_new_plan
from app.agent.react_agent import names_op_place
from app.agent.resilience import circuit_breaker
from app.agent.guardrails import strip_unsourced_dosage
from app.mcp.tools import _align_harvest_step, _drop_misplaced_doses
from test_plan_intent import CREATE, DONE
from test_react_guardrails import MockPart, gemini_reply, run_agent

CARD = {
    "op": "create_plan", "title": "Cà chua Cần Thơ", "plant_name": "Cà chua", "disease_name_vi": "Bệnh mốc sương (Late blight)",
    "location": "Cần Thơ", "harvest_date": "2099-01-22",
    "steps": [{"step_type": "SPRAY", "product_id": 3, "title": "Phun sinh học", "scheduled_date": "2098-12-24"}],
}


@pytest.fixture(autouse=True)
def _reset():
    circuit_breaker.reset()
    with patch("app.agent.react_agent._is_real_streaming_enabled", return_value=False):
        yield


@pytest.mark.parametrize("text, expected", [
    ("doi sang ridomil trong ke hoach giup tui", True),
    ("đổi thuốc giúp tui", True),
    ("thay bằng aliette đi", True),
    ("bỏ bước phun thứ hai", True),
    ("thêm một lần phun nữa", True),
    ("đổi ngày hái qua 2 tháng nữa", True),
    ("có nên đổi thuốc không", False),
    ("bao lâu thì đổi thuốc", False),
    ("vay chon loai nao", False),
    ("thời tiết thay đổi liên tục", False),
    ("pha bao nhieu mot binh", False),
    ("Phai tia la truoc roi moi phun chu, mai tôi tia, ngày 27 phun nha", True),
    ("phun ngày 27 nhé", True),
    ("mai phun được không", False),
    ("ngày 27 có mưa không", False),
])
def test_recognises_a_change(text, expected):
    assert asks_card_change(text) is expected


def test_request_keeps_the_garden_of_the_card():
    text = card_request(CARD, "doi sang ridomil")
    assert wants_new_plan(text) and disease_from_text(text) == "Tomato___Late_blight" and "Cần Thơ" in text and "22/01/2099" in text
    moved = card_request(CARD, "đổi ngày hái qua 2 tháng nữa")
    assert "2099" not in moved and extract_harvest_days_from_text("2 tháng nữa hái") == 60


def test_title_is_kept_so_the_old_card_is_replaced():
    args = {"operations": [{"op": "create_plan", "title": "Tên khác"}], "summary": "x"}
    assert keep_card_title(args, CARD, "doi sang ridomil")["operations"][0]["title"] == CARD["title"]
    assert keep_card_title(args, CARD, "đổi tên kế hoạch")["operations"][0]["title"] == "Tên khác"


def _step(kind, title, day, **more):
    return {"step_type": kind, "title": title, "scheduled_date": f"2098-12-{day}", **more}


FULL = {**CARD, "steps": [
    _step("CULTURAL", "Cắt tỉa, dọn lá bệnh nặng", 24), _step("CULTURAL", "Khơi thông rãnh thoát nước", 25),
    _step("SPRAY", "Phun Trichoderma", 26, product_id=3), _step("RECHECK", "Kiểm tra lại", 29), _step("FERTILIZE", "Bón phân", 30),
]}
RIDOMIL = _step("SPRAY", "Phun Ridomil", 26, product_id=1, step_order=1)


def _changed(message, steps, **op):
    args = {"operations": [{"op": "create_plan", "title": "x", "steps": steps, **op}], "summary": "x"}
    return [s["title"] for s in keep_card_steps(args, FULL, message, date(2098, 12, 23))["operations"][0]["steps"]]


@pytest.mark.parametrize("message", ["doi sang ridomil trong ke hoach giup tui", "bỏ thuốc cũ, đổi sang ridomil"])
def test_changing_the_medicine_keeps_the_other_steps(message):
    assert _changed(message, [RIDOMIL]) == [
        "Cắt tỉa, dọn lá bệnh nặng", "Khơi thông rãnh thoát nước", "Phun Ridomil", "Kiểm tra lại", "Bón phân"]


def test_dropped_spray_stays_dropped():
    assert _changed("bỏ bước phun đi", [_step("CULTURAL", "Cắt tỉa, dọn lá bệnh nặng", 24)]) == [
        "Cắt tỉa, dọn lá bệnh nặng", "Khơi thông rãnh thoát nước", "Kiểm tra lại", "Bón phân"]


def test_farmer_may_drop_a_care_step():
    assert _changed("bỏ bước bón phân", [RIDOMIL]) == ["Phun Ridomil"]


def test_renamed_or_moved_step_is_not_added_twice():
    steps = [_step("CULTURAL", "Dọn lá bệnh", 24), _step("CULTURAL", "Khơi rãnh", 27), RIDOMIL, _step("RECHECK", "Xem lại lá", 30), _step("FERTILIZE", "Bón phân", 31)]
    assert _changed("doi sang ridomil", steps) == [s["title"] for s in steps]


def test_step_after_the_new_harvest_day_is_not_brought_back():
    assert "Bón phân" not in _changed("đổi ngày hái", [RIDOMIL], harvest_date="2098-12-29")


def test_card_belongs_to_one_conversation_and_owner():
    remember_card("c1", "user:a", [CARD])
    assert last_card("c1", "user:a")["title"] == CARD["title"]
    assert last_card("c1", "user:b") is None and last_card("c2", "user:a") is None


def test_false_claim_is_corrected():
    fixed = correct_false_change("Lavi đã cập nhật kế hoạch, chuyển sang Ridomil. Thuốc này cách ly 14 ngày.")
    assert fixed.startswith(CARD_NOT_CHANGED_NOTE) and "đã cập nhật" not in fixed and "cách ly 14 ngày" in fixed
    honest = "Lavi đã soạn kế hoạch ở trên. Bạn bấm Áp dụng nhé."
    assert correct_false_change(honest) == honest


def test_harvest_step_matches_the_harvest_date():
    one = [{"op": "create_plan", "harvest_date": "2027-02-21", "steps": [{"step_type": "HARVEST", "scheduled_date": "2027-02-23"}]}]
    _align_harvest_step(one)
    assert one[0]["steps"][0]["scheduled_date"] == "2027-02-21"
    many = [{"op": "create_plan", "harvest_date": "2027-02-21", "steps": [{"step_type": "HARVEST", "scheduled_date": d} for d in ("2027-02-21", "2027-02-28")]}]
    _align_harvest_step(many)
    assert many[0]["steps"][1]["scheduled_date"] == "2027-02-28"


def test_advice_follows_what_the_card_really_has():
    assert "KHÔNG có lần phun nào" in talk_about_card({**CARD, "steps": []}, False)
    assert "Phun sinh học" in talk_about_card(CARD, False)
    assert "ĐÃ ĐƯỢC LƯU" in talk_about_card(CARD, True)


@pytest.mark.parametrize("saved", [True, False])
def test_saved_plan_no_longer_asks_to_press_apply(saved):
    conv, owner = f"conv-{uuid.uuid4().hex[:8]}", f"user:{base.USER}"
    plans = [{"id": base.PLAN_A, "title": CARD["title"], "plant_name": "Cà chua"}] if saved else []
    with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick", return_value=plans), \
            patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=None):
        _turn([gemini_reply(MockPart(text="Kế hoạch ở trên, bạn bấm Áp dụng nhé."))], "chào Lavi, cho hỏi kế hoạch", conv)
        remember_card(conv, owner, [CARD])
        _, sent, _ = _turn([DONE], "xịt ridomil được không", conv)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert ("ĐÃ ĐƯỢC LƯU" in prompt) is saved and ("ĐÃ soạn một thẻ kế hoạch" in prompt) is not saved


def _turn(replies, message, conv):
    return run_agent(replies, message=message, owner_id=f"user:{base.USER}", conversation_id=conv)


CORN = {
    "op": "create_plan", "title": "Ngô Đắk Lắk", "plant_name": "Ngô (Bắp)", "disease_name_vi": "Bệnh cháy lá lớn ngô",
    "disease_code": "Corn_(maize)___Northern_Leaf_Blight", "location": "Đắk Lắk", "harvest_date": "2099-01-22", "steps": [],
}
TOMATO_PLAN = {**base._full_plan(), "title": "Vườn cà chua", "plant_name": "Cà chua", "days_to_harvest": 8, "location": "Đà Nẵng"}


@pytest.mark.parametrize("message, own", [
    ("pha bao nhiêu một bình", True), ("vườn cà chua phun gì được", False), ("hôm nay tôi cần làm gì", False),
])
def test_follow_up_stays_with_the_card_not_another_garden(message, own):
    """Web thật 23/12: thẻ ngô hái 22/01, câu sau Lavi nói "chỉ còn 1 tuần, hái 31/12" vì lấy ngày hái của Vườn cà chua."""
    conv = f"conv-{uuid.uuid4().hex[:8]}"
    remember_card(conv, f"user:{base.USER}", [CORN])
    quick = [{"id": base.PLAN_A, "title": "Vườn cà chua", "plant_name": "Cà chua", "days_to_harvest": 8}]
    with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick", return_value=quick), \
            patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=TOMATO_PLAN):
        _, sent, _ = _turn([DONE], message, conv)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert ("Đà Nẵng" not in prompt and "Đắk Lắk" in prompt) is own


def test_applied_card_is_the_plan_of_the_conversation():
    conv = f"conv-{uuid.uuid4().hex[:8]}"
    remember_card(conv, f"user:{base.USER}", [CORN])
    quick = [{"id": base.PLAN_A, "title": "Vườn cà chua", "plant_name": "Cà chua"},
             {"id": base.PLAN_B, "title": CORN["title"], "plant_name": "Ngô (Bắp)"}]
    with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick", return_value=quick), \
            patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=None) as fetch:
        _turn([DONE], "pha bao nhiêu một bình", conv)
    assert fetch.call_args_list[0].args[1] == base.PLAN_B


def test_new_plan_prunes_before_spraying():
    def order(*steps):
        ops = prune_before_spray({"operations": [{"op": "create_plan", "steps": list(steps)}]})["operations"]
        return [(s["title"], s["scheduled_date"][-2:]) for s in ops[0]["steps"]]
    spray, prune = _step("SPRAY", "Phun Amistar", 24), _step("CULTURAL", "Tỉa lá bệnh sát gốc", 26)
    assert order(spray, prune) == [("Tỉa lá bệnh sát gốc", "24"), ("Phun Amistar", "24")]
    early = _step("CULTURAL", "Tỉa lá bệnh", 23)
    assert order(early, spray) == [("Tỉa lá bệnh", "23"), ("Phun Amistar", "24")]
    drain = _step("CULTURAL", "Khơi rãnh thoát nước", 26)
    assert order(spray, drain) == [("Phun Amistar", "24"), ("Khơi rãnh thoát nước", "26")]


def test_unsaved_move_keeps_the_real_date():
    """Web thật 23/12: chưa bấm Áp dụng mà Lavi kể "24/12: phun (theo lịch đã dời sang 26/12)"."""
    conv, owner = f"conv-{uuid.uuid4().hex[:8]}", f"user:{base.USER}"
    plan = base._full_plan()
    remember_edit(conv, owner, plan["id"], [{"op": "update_step", "step_id": "s2", "scheduled_date": "2026-12-26"}])
    text = "\n".join(pending_move_lines(conv, owner, plan))
    assert "Cắt lá già" in text and "vẫn là 20/12/2026" in text and "dời sang 26/12/2026" in text
    assert pending_move_lines(conv, "user:khac", plan) == [] and pending_move_lines("conv-khac", owner, plan) == []
    assert pending_move_lines(conv, owner, {**plan, "id": base.PLAN_B}) == []
    saved = {**plan, "steps": [{**s, "scheduled_date": "2026-12-26"} if s["id"] == "s2" else s for s in plan["steps"]]}
    assert pending_move_lines(conv, owner, saved) == []


def test_unsaved_move_reaches_the_prompt():
    conv, owner = f"conv-{uuid.uuid4().hex[:8]}", f"user:{base.USER}"
    plan = base._full_plan()
    remember_edit(conv, owner, plan["id"], [{"op": "update_step", "step_id": "s2", "scheduled_date": "2026-12-26"}])
    with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick", return_value=[plan]), \
            patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=plan):
        for message in ("tuần này phải làm gì", "hôm nay tôi cần làm gì"):
            _, sent, _ = _turn([DONE], message, conv)
            assert sent[0][-1]["parts"][0]["text"].count("ĐỀ XUẤT DỜI NGÀY CHƯA ĐƯỢC LƯU") == 1
        for message in ("lá có vết dài màu xám là bệnh gì", "thuốc đó có ảnh hưởng tới ong không", "pha bao nhiêu một bình"):
            _, sent, _ = _turn([DONE], message, conv)
            assert "ĐỀ XUẤT DỜI NGÀY" not in sent[0][-1]["parts"][0]["text"]


def test_change_request_makes_a_new_card():
    conv = f"conv-{uuid.uuid4().hex[:8]}"
    remember_card(conv, f"user:{base.USER}", [CARD])
    _, sent, _ = _turn([CREATE, DONE], "doi sang ridomil trong ke hoach giup tui", conv)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert "SỬA THẺ KẾ HOẠCH" in prompt and "Phun sinh học" in prompt and "TẠO KẾ HOẠCH CHĂM VƯỜN" in prompt


def test_no_card_and_no_tool_means_no_claim():
    resp, _, _ = _turn([gemini_reply(MockPart(text="Lavi đã cập nhật kế hoạch sang Ridomil. Nhớ mang bảo hộ."))],
                       "doi sang ridomil giup tui", f"conv-{uuid.uuid4().hex[:8]}")
    assert CARD_NOT_CHANGED_NOTE in resp.final_answer and "đã cập nhật" not in resp.final_answer


def test_spray_dose_is_not_copied_to_fertilizing():
    dose = "25 g cho bình 16 lít"
    ops = [{"op": "create_plan", "steps": [
        _step("SPRAY", "Phun", 24, product_id=1, dosage_text=dose), _step("FERTILIZE", "Bón", 25, dosage_text=dose),
        _step("FERTILIZE", "Bón gốc", 26, dosage_text="100–500 g/gốc"), _step("FERTILIZE", "Bón bột", 27, product_id=2, dosage_text=dose)]}]
    _drop_misplaced_doses(ops)
    assert [s.get("dosage_text") for s in ops[0]["steps"]] == [dose, None, "100–500 g/gốc", dose]


@pytest.mark.parametrize("answer, expected", [
    ("Đã thêm Ridomil (liều 37 g cho bình 16 lít; cách ly 7 ngày) vào ngày 25/12.", "Đã thêm Ridomil (cách ly 7 ngày) vào ngày 25/12."),
    ("Đã thêm Ridomil (liều 37 g/bình) vào ngày 25/12.", "Đã thêm Ridomil vào ngày 25/12."),
])
def test_dose_filter_keeps_the_rest_of_the_sentence(answer, expected):
    out = strip_unsourced_dosage(answer, [])
    assert out.startswith(expected) and "37" not in out and "Đã lược bỏ" in out


# Web thật 24/12: thẻ ghi Lâm Đồng, bác nói vườn ở Thái Bình thì Lavi vẫn bảo bấm Áp dụng thẻ cũ
@pytest.mark.parametrize("text, expected", [
    ("vườn này của tôi ở Thái Bình thì sao", True),
    ("tôi ở Thái Bình mà", True),
    ("vuon nha tui o thai binh", True),
    ("ruộng nằm tại tỉnh Thái Bình", True),
    ("Thái Bình có mưa không", False),
    ("tôi hỏi thời tiết ở Thái Bình", False),
    ("vườn tôi ở Cần Thơ", False),
    ("vườn tôi ở Thái Bình thì khi nào phun", False),
    ("xịt lúc mấy giờ", False),
])
def test_recognises_the_real_place(text, expected):
    assert corrects_card_place(CARD, text) is expected


def test_card_without_a_place_takes_the_one_said():
    assert corrects_card_place({**CARD, "location": None}, "vườn tôi ở Thái Bình")


def test_new_place_replaces_the_old_one_in_the_request():
    text = card_request(CARD, "đổi lịch đó sang Thái Bình nhé")
    assert "Cần Thơ" not in text and place_from_text(text) == "Thái Bình"
    assert "Thái Bình" in new_place_line(CARD, "đổi lịch đó sang Thái Bình nhé")
    assert new_place_line(CARD, "đổi sang ridomil") is None
    # Chỉ đổi thuốc thì vẫn giữ nơi của thẻ
    assert place_from_text(card_request(CARD, "đổi sang ridomil")) == "Cần Thơ"


def test_unlisted_place_typed_by_the_user_is_kept():
    args = {"operations": [{"op": "create_plan", "location": "Kỳ Anh"}]}
    assert names_op_place(args, "đổi lịch sang Kỳ Anh nhé")
    assert not names_op_place(args, "đổi sang ridomil")


@pytest.mark.parametrize("text", ["vườn này của tôi ở Thái Bình thì sao", "đổi lịch đó sang Thái Bình nhé"])
def test_saying_the_place_remakes_the_card_there(text):
    conv = f"conv-{uuid.uuid4().hex[:8]}"
    remember_card(conv, f"user:{base.USER}", [CARD])
    _, sent, _ = _turn([CREATE, DONE], text, conv)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert "SỬA THẺ KẾ HOẠCH" in prompt and "Nơi trồng đúng là Thái Bình" in prompt
    assert "Vị trí địa lý vườn cây: Thái Bình" in prompt


def test_question_says_which_place_is_used_and_accepts_another():
    asked = plan_question_text(["harvest"], "Lâm Đồng")
    assert "Lâm Đồng" in asked and OTHER_PLACE_HINT in asked and OTHER_PLACE_HINT not in plan_question_text(["harvest"])
    history = [{"role": "user", "content": "Lập giúp tôi kế hoạch chăm cây cà chua"}, {"role": "assistant", "content": asked}]
    assert place_from_text(answered_plan_request(history, "vườn tôi ở Thái Bình")) == "Thái Bình"
