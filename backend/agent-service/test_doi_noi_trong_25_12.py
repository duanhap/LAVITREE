"""Web thật 25/12: "ké hoawjch" nên Lavi không hỏi mà mượn Đà Nẵng của vườn cà chua; "vường này ở Hưng Yên" thì nói đã đổi mà không có thẻ mới."""
import uuid

import pytest

import test_plan_card as base
from app.agent.place_text import own_place_from_text, place_from_text
from app.agent.plan_card import CARD_NOT_CHANGED_NOTE, card_request, correct_false_change, corrects_card_place, new_place_line, remember_card
from app.agent.plan_intent import PLAN_QUESTION_HEAD, wants_new_plan
from test_plan_card import _reset, _turn  # noqa: F401
from test_plan_intent import CREATE, DONE

CARD = {**base.CARD, "location": "Đà Nẵng"}


@pytest.mark.parametrize("text", [
    "nhưng vường này ở Hưng Yên", "đổi sang Hưng Yên", "vuon o hung yen", "sai rồi, ở Hưng Yên nhé", "Hưng Yên mới đúng",
    "không phải Đà Nẵng mà là Hưng Yên", "tôi không ở Đà Nẵng, tôi ở Hưng Yên", "đổi từ Đà Nẵng sang Hưng Yên",
])
def test_any_way_of_saying_the_real_place_remakes_the_card(text):
    assert corrects_card_place(CARD, text)
    assert place_from_text(card_request(CARD, text)) == "Hưng Yên"
    conv = f"conv-{uuid.uuid4().hex[:8]}"
    remember_card(conv, f"user:{base.base.USER}", [CARD])
    _, sent, _ = _turn([CREATE, DONE], text, conv)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert "SỬA THẺ KẾ HOẠCH" in prompt and "Nơi trồng đúng là Hưng Yên" in prompt


def test_place_outside_the_list():
    text = "vườn này ở Khoái Châu nhé"
    assert corrects_card_place(CARD, text) and "Khoái Châu" in new_place_line(CARD, text)
    assert "Đà Nẵng" not in card_request(CARD, text)
    assert own_place_from_text("vườn này ở gần nhà") is None


@pytest.mark.parametrize("text", [
    "Hưng Yên có mưa không", "mua thuốc ở Hưng Yên được không", "giá khoai ở Hưng Yên", "vườn tôi ở Đà Nẵng", "không phải Đà Nẵng",
    "tôi ở Hưng Yên hay Hà Nội",
])
def test_other_talk_about_places_keeps_the_card(text):
    assert not corrects_card_place(CARD, text)


@pytest.mark.parametrize("text, expected", [
    ("ok tôi muốn tạo ké hoawjch dung thuốc này", True), ("tạo kees hoachj cho tôi", True), ("lập ke hoahc", True),
    ("làm kê hoặc", False), ("tôi muốn kể hoặc hỏi", False),
])
def test_stuck_tone_keys_still_read_as_a_plan_request(text, expected):
    assert wants_new_plan(text) is expected


def test_long_claim_of_a_changed_card_is_removed():
    out = correct_false_change(
        "Lavi ghi nhận vườn ở Hưng Yên nhé!\n\nHệ thống đã tự động điều chỉnh lại vị trí vườn của bạn. Thẻ đề xuất kế hoạch chăm sóc khoai tây "
        "với thuốc **Antracol 70WP** đã được cập nhật lại cho phù hợp. Bạn có thể bấm nút **Áp dụng** bên dưới để lưu."
    )
    assert out.startswith(CARD_NOT_CHANGED_NOTE)
    assert "điều chỉnh lại vị trí" not in out and "đã được cập nhật" not in out and "Áp dụng" not in out


def test_model_drafting_on_its_own_still_asks_first():
    # Không có chữ "kế hoạch" nào đọc được, mô hình tự gọi tạo thẻ
    res, _, executed = _turn([CREATE, DONE], "ok sắp lịch cho vườn cà chua mốc sương của tôi đi", f"conv-{uuid.uuid4().hex[:8]}")
    assert PLAN_QUESTION_HEAD in res.final_answer
    assert not executed


def test_changing_only_the_place_keeps_the_chosen_spray():
    from datetime import date
    from app.agent.plan_card import keep_card_steps
    new = {"operations": [{"op": "create_plan", "title": "x", "harvest_date": "2099-01-22", "steps": [{"step_type": "RECHECK", "title": "Kiểm tra", "scheduled_date": "2098-12-27"}]}]}
    kept = keep_card_steps(new, CARD, "nhưng vường này ở Hưng Yên", date(2026, 12, 25))["operations"][0]["steps"]
    assert [s["title"] for s in kept if s.get("step_type") == "SPRAY"] == ["Phun sinh học"]
    other = keep_card_steps(new, CARD, "đổi sang Hưng Yên và thôi phun nữa", date(2026, 12, 25))["operations"][0]["steps"]
    assert not [s for s in other if s.get("step_type") == "SPRAY"]


def test_bare_potato_is_named_only_when_talking_about_potato():
    from app.agent.plan_intent import name_the_potato
    assert name_the_potato("xếp lịch cho vườn khoai này", "Potato___Early_blight") == "xếp lịch cho vườn khoai tây này"
    assert name_the_potato("vườn khoai lang", "Potato___Early_blight") == "vườn khoai lang"
    assert name_the_potato("vườn khoai này", "Tomato___Late_blight") == "vườn khoai này"


# --- Web thật 25/12 sau #254: báo nơi khác, ngày hái khác ngay lúc Lavi đang hỏi ---

ASKED = "cà chua của tôi bị đốm vòng, lập kế hoạch chăm sóc giúp tôi, 1 tháng nữa hái, ở Đà Nẵng"


def _history(request=ASKED, keys=("medicine",), place="Đà Nẵng"):
    from app.agent.plan_intent import plan_question_text
    return [{"role": "user", "content": request}, {"role": "assistant", "content": plan_question_text(keys, place)}]


@pytest.mark.parametrize("request_text", [
    ASKED, "lập kế hoạch cho vườn cà chua đốm vòng ở Đà Nẵng, 1 tháng nữa hái", "lap ke hoach ca chua dom vong o da nang, 1 thang nua hai",
    "Đà Nẵng, lập kế hoạch cà chua đốm vòng, 1 tháng nữa hái",
])
@pytest.mark.parametrize("reply", ["nhưng vường này ở Hưng Yên", "vườn ở Hưng Yên nhé, không phun", "vườn này ở Hưng Yên chứ không phải Đà Nẵng", "vuon o hung yen, thuoc sinh hoc"])
def test_place_said_while_answering_replaces_the_old_one(request_text, reply):
    from app.agent.harvest_text import extract_harvest_days_from_text
    from app.agent.plan_intent import answered_plan_request
    joined = answered_plan_request(_history(request_text), reply)
    assert place_from_text(joined) == "Hưng Yên"
    assert extract_harvest_days_from_text(joined) == 30
    assert wants_new_plan(joined)


def test_unlisted_place_said_while_answering():
    from app.agent.place_text import place_from_reply
    from app.agent.plan_intent import answered_plan_request
    joined = answered_plan_request(_history(), "vườn này ở Khoái Châu nhé")
    assert "Đà Nẵng" not in joined and place_from_reply(joined) == "Khoái Châu"


@pytest.mark.parametrize("reply, days", [("2 tháng nữa hái mới đúng", 60), ("5 ngày nữa hái, không phun", 5), ("chưa biết ngày hái, không phun", None), ("thuốc sinh học", 30)])
def test_harvest_said_while_answering_replaces_the_old_one(reply, days):
    from app.agent.harvest_text import extract_harvest_days_from_text
    from app.agent.plan_intent import answered_plan_request
    joined = answered_plan_request(_history(), reply)
    assert extract_harvest_days_from_text(joined) == days
    assert place_from_text(joined) == "Đà Nẵng"


@pytest.mark.parametrize("reply, place", [("nhưng vường này ở Hưng Yên", "Hưng Yên"), ("vườn này ở Khoái Châu nhé", "Khoái Châu")])
def test_card_carries_the_place_said_while_answering(reply, place):
    conv = f"conv-{uuid.uuid4().hex[:8]}"
    first, _, _ = _turn([CREATE, DONE], ASKED, conv)
    assert PLAN_QUESTION_HEAD in first.final_answer
    _, sent, _ = _turn([CREATE, DONE], reply, conv)
    assert f"Vị trí địa lý vườn cây: {place}" in sent[0][-1]["parts"][0]["text"]
