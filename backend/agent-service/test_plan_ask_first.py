"""UAT 23/12 (bác Sáu): Lavi hỏi trước khi soạn kế hoạch, và không lẫn bệnh của vườn này sang vườn khác."""
import uuid
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

import pytest

import test_lavi_dates_harvest as base
from app.agent.disease_mentions import bi_means_affected, describes_symptoms, disease_from_text
from app.agent.harvest_text import extract_harvest_days_from_text, mark_harvest_reply
from app.agent.plan_intent import (chooses_chemical, 
    PLAN_QUESTION_HEAD,
    answered_plan_request,
    made_plan_card,
    missing_plan_info,
    names_task_days,
    plan_question_form,
    plan_question_text,
)
from app.agent.place_text import place_from_reply
from app.agent.vn_dates import today_vn
from app.agent.react_agent import drop_vague_plan_location
from app.agent.resilience import circuit_breaker
from app.observability.prompt_registry import DEFAULT_PROMPT_VERSION
from app.mcp.tools import _drop_guessed_harvest_steps, _drop_misplaced_doses, _fix_last_year_dates, _keep_one_medicine
from test_plan_intent import CREATE, DONE, _run
from test_react_guardrails import MockPart, gemini_reply, run_agent

BAC_SAU = "len ke hoach cham ca chua bi moc suong giup tui, vuon o Can Tho"


@pytest.fixture(autouse=True)
def _reset():
    circuit_breaker.reset()
    with patch("app.agent.react_agent._is_real_streaming_enabled", return_value=False):
        yield


@pytest.mark.parametrize("text, days, disease, expected", [
    ("Tạo kế hoạch giúp mình", None, False, ["crop", "harvest"]),
    ("tao ke hoach giup minh", None, False, ["crop", "harvest"]),
    ("lên kế hoạch chăm cà chua đi", None, False, ["harvest"]),
    (BAC_SAU, None, True, ["severity", "harvest", "medicine"]),
    (BAC_SAU + ", moi vai la thoi", None, True, ["harvest", "medicine"]),
    (BAC_SAU, 38, True, ["severity", "medicine"]),
    ("Lập kế hoạch cà chua bị mốc sương, 1 tháng nữa hái, không phun thuốc", 30, True, []),
    ("Tạo kế hoạch cà chua, ngày mai cắt tỉa lá", None, True, []),
])
def test_what_is_still_missing(text, days, disease, expected):
    assert missing_plan_info(text, days, disease) == expected


@pytest.mark.parametrize("text, days, expected", [
    ("lập kế hoạch cà chua bị mốc sương", None, ["severity", "place", "harvest", "medicine"]),
    ("lập kế hoạch cà chua bị mốc sương, 1 tháng nữa hái", 30, ["severity", "place", "medicine"]),
    ("lập kế hoạch cà chua bị mốc sương, không phun thuốc", None, ["severity", "harvest"]),
    ("lập kế hoạch cà chua bị mốc sương, 1 tháng nữa hái, có phun thuốc", 30, []),
])
def test_place_is_asked_only_along_with_other_questions(text, days, expected):
    assert missing_plan_info(text, days, True, has_crop=True, has_place=False) == expected


@pytest.mark.parametrize("reply, place", [
    ("Mới vài lá bị, ở Kỳ Anh, 1 tháng nữa hái, có phun thuốc", "Kỳ Anh"),
    ("Mới vài lá bị, chưa nói nơi trồng, 1 tháng nữa hái", None),
    ("lập kế hoạch cho cây, ở vườn sau nhà, hái tháng sau", None),
])
def test_typed_place_is_kept_word_for_word(reply, place):
    assert place_from_reply(reply) == place


@pytest.mark.parametrize("message, named", [
    ("lập kế hoạch cà chua bị sương mai. Mới vài lá bị, ở Lâm Đồng, hái ngày 20/01/2027, có phun thuốc", False),
    ("lap ke hoach ca chua suong mai, 1 thang nua hai, co phun thuoc", False),
    ("Lập kế hoạch cà chua, bắt đầu từ ngày mai", False),
    ("Tạo kế hoạch cà chua, ngày mai cắt tỉa lá", True),
    ("cà chua mốc sương, ngày 25 phun Ridomil, ngày 31 phun Aliette", True),
    ("lập kế hoạch, thứ bảy bón phân", True),
    ("lập kế hoạch cà chua, cứ 3 ngày một lần tưới", True),
    ("Lập lại kế hoạch chăm Cà chua, thu hoạch ngày 20/01/2027. ngày 27 phun nha", True),
])
def test_days_the_farmer_named_are_not_rearranged(message, named):
    assert names_task_days(message) is named


def _asked(*keys):
    return [{"role": "user", "content": BAC_SAU}, {"role": "assistant", "content": plan_question_text(keys)}]


@pytest.mark.parametrize("reply, days, tail", [
    ("1 thang nua, co", 30, "co phun thuoc"),
    ("1 tháng nữa hái, không phun thuốc", 30, "không phun thuốc"),
    ("chua biet, khong xit", None, "khong xit"),
    ("khoang 2 tuan", 14, "2 tuan thu hoach"),
])
def test_reply_is_joined_to_the_request(reply, days, tail):
    joined = answered_plan_request(_asked("harvest", "medicine"), reply)
    assert joined.startswith(BAC_SAU) and joined.endswith(tail)
    assert extract_harvest_days_from_text(joined) == days


@pytest.mark.parametrize("reply", ["thôi", "mai có mưa không?", "thôi khỏi lập nữa", ""])
def test_other_talk_is_not_an_answer(reply):
    assert answered_plan_request(_asked("harvest", "medicine"), reply) is None


@pytest.mark.parametrize("severity", range(4))
@pytest.mark.parametrize("harvest, days", [(0, 14), (1, 30), (2, 60), (3, None), ("date", 28)])
@pytest.mark.parametrize("medicine", range(4))
def test_every_choice_of_the_form_is_understood(severity, harvest, days, medicine):
    """Chữ gửi đi từ hộp chọn phải đọc lại đúng ngày hái, không bị hiểu thành bệnh hay lời từ chối."""
    keys = ["severity", "place", "harvest", "medicine"]
    form = {q["key"]: q["options"] for q in plan_question_form(keys)}
    when = f"hái ngày {today_vn() + timedelta(days=28):%d/%m/%Y}" if harvest == "date" else form["harvest"][harvest]["value"]
    med = form["medicine"][medicine]["value"]
    reply = ", ".join([form["severity"][severity]["value"], form["place"][severity]["value"], when, med])
    joined = answered_plan_request(_asked(*keys), reply[0].upper() + reply[1:])
    assert joined and joined.endswith(med)
    assert extract_harvest_days_from_text(joined) == days
    assert disease_from_text(joined) == disease_from_text(BAC_SAU)
    assert describes_symptoms(joined) == describes_symptoms(BAC_SAU)


def test_asks_once_without_calling_the_model_then_creates():
    conv = f"conv-{uuid.uuid4().hex[:8]}"
    owner = f"user:{base.USER}"
    first, sent, calls = run_agent([CREATE, DONE], message=BAC_SAU, owner_id=owner, conversation_id=conv)
    assert PLAN_QUESTION_HEAD in first.final_answer and not first.plan_proposals
    assert not sent and calls == 0
    assert "1 tháng nữa hái, có phun thuốc" in first.follow_up_questions
    assert [q["key"] for q in first.to_dict()["plan_questions"]] == ["severity", "harvest", "medicine"]
    _, sent, _ = run_agent([CREATE, DONE], message="1 thang nua, co", owner_id=owner, conversation_id=conv)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert "TẠO KẾ HOẠCH CHĂM VƯỜN" in prompt and "kỳ thu hoạch: 30 ngày" in prompt
    assert "co phun thuoc" in prompt and "không phải giống cà chua bi" in prompt


def test_full_request_is_not_asked_again():
    resp, sent, _ = _run([CREATE, DONE], message="Lập kế hoạch cà chua bị mốc sương, 1 tháng nữa hái, có phun thuốc")
    assert sent and PLAN_QUESTION_HEAD not in resp.final_answer


def test_guessed_harvest_step_is_dropped():
    ops = [{"op": "create_plan", "steps": [{"step_type": "CULTURAL"}, {"step_type": "HARVEST"}]}]
    assert _drop_guessed_harvest_steps(ops) and len(ops[0]["steps"]) == 1
    ops = [{"op": "create_plan", "harvest_date": "2027-01-20", "steps": [{"step_type": "CULTURAL"}, {"step_type": "HARVEST"}]}]
    assert not _drop_guessed_harvest_steps(ops) and len(ops[0]["steps"]) == 2


def test_date_written_with_last_year_is_moved_forward():
    with patch("app.mcp.tools.today_vn", return_value=date(2026, 12, 23)):
        ops = [{"op": "create_plan", "harvest_date": "2026-01-22", "steps": [
            {"scheduled_date": "2026-01-22"}, {"scheduled_date": "2026-12-20"}, {"scheduled_date": "2026-12-25"}, {"scheduled_date": "2026-08-01"},
        ]}]
        _fix_last_year_dates(ops)
    assert ops[0]["harvest_date"] == "2027-01-22"
    assert [s["scheduled_date"] for s in ops[0]["steps"]] == ["2027-01-22", "2026-12-20", "2026-12-25", "2026-08-01"]


@pytest.mark.parametrize("message, products", [
    ("Nhiều lá bị, 1 tháng nữa hái, có phun thuốc", [11]),
    ("cà chua mốc sương, có phun thuốc luân phiên hai loại", [11, 12, 11]),
    ("cà chua mốc sương, ngày 25 phun Ridomil, ngày 31 phun Aliette", [11, 12, 11]),
])
def test_only_one_medicine_when_lavi_chooses(message, products):
    steps = [{"step_type": "SPRAY", "product_id": p, "scheduled_date": f"2026-12-2{i}"} for i, p in enumerate([11, 12, 11])]
    ops = [{"op": "create_plan", "steps": [{"step_type": "RECHECK"}, *steps]}]
    _keep_one_medicine(ops, message)
    assert [s["product_id"] for s in ops[0]["steps"] if s["step_type"] == "SPRAY"] == products
    assert ops[0]["steps"][0]["step_type"] == "RECHECK"


def test_single_spray_loses_its_number():
    ops = [{"op": "create_plan", "steps": [
        {"step_type": "SPRAY", "product_id": 11, "title": f"Phun Ridomil lần {n} (sáng)", "scheduled_date": f"2026-12-2{n}"} for n in (1, 2)
    ]}]
    assert _keep_one_medicine(ops, "Nhiều lá bị, có phun thuốc")
    assert [s["title"] for s in ops[0]["steps"]] == ["Phun Ridomil (sáng)"]


def test_dose_only_stays_on_spray_and_fertilizer():
    ops = [{"op": "create_plan", "steps": [{"step_type": t, "dosage_text": "100 g/gốc" if t == "FERTILIZE" else "25 g"} for t in ("CULTURAL", "SPRAY", "HARVEST", "FERTILIZE")]}]
    _drop_misplaced_doses(ops)
    assert ["dosage_text" in s for s in ops[0]["steps"]] == [False, True, False, True]


def test_tet_harvest_is_a_week_early():
    today = date(2026, 12, 23)
    assert extract_harvest_days_from_text("tet moi hai", today) == 38
    assert extract_harvest_days_from_text("hái bán Tết", today) == 38
    assert extract_harvest_days_from_text(mark_harvest_reply("truoc tet, co"), today) == 38
    assert extract_harvest_days_from_text("Tết năm ngoái cây bị bệnh", today) is None


def test_unaccented_disease_names():
    assert disease_from_text("ca chua bi moc suong") == "Tomato___Late_blight"
    assert disease_from_text("ca chua khong phai moc suong") is None
    assert bi_means_affected("ca chua bi moc suong") and not bi_means_affected("cà chua bi mốc sương")
    assert describes_symptoms("la bi dom nau den") and not describes_symptoms("thôi năm nay cây mọc tốt")


PLANS = [{"id": base.PLAN_A, "plant_name": "Cà chua", "days_to_harvest": 8}]


def _mite_plan():
    plan = base._full_plan()
    plan.update(disease_code="Tomato___Spider_mites Two-spotted_spider_mite", disease_name_vi="Nhện đỏ hại cà chua", days_to_harvest=8)
    return plan


def _turn(message, conv):
    with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick", return_value=PLANS), \
         patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=_mite_plan()):
        resp, sent, _ = run_agent([gemini_reply(MockPart(text="Lavi trả lời."))], message=message, owner_id=f"user:{base.USER}", conversation_id=conv)
    return resp, sent


def test_symptoms_are_not_answered_with_the_disease_of_the_plan():
    _, sent = _turn("ca chua nha tui la bi dom nau den, mua hoai, gio lam sao", f"conv-{uuid.uuid4().hex[:8]}")
    prompt = sent[0][-1]["parts"][0]["text"]
    assert "Mã bệnh chẩn đoán" not in prompt
    assert "KHÔNG phải kết quả chẩn đoán lần này" in prompt


def test_question_after_a_new_plan_stays_on_that_plan():
    conv = f"conv-{uuid.uuid4().hex[:8]}"
    _turn("Lập kế hoạch cà chua bị mốc sương, 1 tháng nữa hái, không phun thuốc", conv)
    _, sent = _turn("sao khong thay thuoc, xit thuoc nao", conv)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert "Mã bệnh chẩn đoán: Tomato___Late_blight" in prompt
    assert "Nhện đỏ" not in prompt and "KẾ HOẠCH CHĂM VƯỜN ĐANG CHỌN" not in prompt
    assert "kỳ thu hoạch: 30 ngày" in prompt


def test_remembers_the_card_it_just_made():
    done = {"role": "assistant", "content": "Lavi đã soạn kế hoạch, phun Ridomil. Bạn bấm **Áp dụng** để lưu nhé."}
    assert made_plan_card([{"role": "user", "content": BAC_SAU}, done])
    assert not made_plan_card(_asked("harvest", "medicine"))
    assert not made_plan_card([{"role": "user", "content": "kế hoạch áp dụng sao"}]) and not made_plan_card(None)


def test_compose_runs_the_default_prompt():
    """#209 thêm v1.7 nhưng docker-compose vẫn ghim v1.6 nên web thật chạy lời dặn cũ."""
    compose = Path(__file__).resolve().parents[2] / "docker-compose.yml"
    if not compose.exists():
        pytest.skip("Không có docker-compose.yml (chạy trong container)")
    assert f"ACTIVE_PROMPT_VERSION:-{DEFAULT_PROMPT_VERSION}}}" in compose.read_text(encoding="utf-8")


@pytest.mark.parametrize("text, expected", [
    ("Nhiều lá bị, 1 tháng nữa hái, có phun thuốc hóa học", True),
    ("phun thuốc hóa học giúp tui", True),
    ("có phun thuốc nhưng chỉ dùng thuốc sinh học", False),
    ("không dùng thuốc hóa học", False),
    ("hạn chế phun thuốc hóa học", False),
    ("có phun thuốc", False),
])
def test_chemical_only_when_the_farmer_says_so(text, expected):
    assert chooses_chemical(text) is expected


def test_question_says_why_biological_comes_first():
    plain, bio = (plan_question_form(["medicine"], bio_first=b)[0]["options"] for b in (False, True))
    assert "sinh học trước" in bio[0]["note"] and "sinh học trước" not in plain[0]["note"]
    assert [o["value"] for o in plain] == [o["value"] for o in bio]


@pytest.mark.parametrize("choice, bio_first, warns", [
    ("có phun thuốc hóa học", False, False),
    ("có phun thuốc nhưng chỉ dùng thuốc sinh học", True, True),
    ("có phun thuốc", True, True),
])
def test_choice_beats_the_garden_setting_for_this_plan(choice, bio_first, warns):
    conv, owner = f"conv-{uuid.uuid4().hex[:8]}", f"user:{base.USER}"
    run_agent([CREATE, DONE], message=BAC_SAU, owner_id=owner, conversation_id=conv, is_organic=True)
    _, sent, _ = run_agent([CREATE, DONE], message=f"Nhiều lá bị, 1 tháng nữa hái, {choice}", owner_id=owner, conversation_id=conv, is_organic=True)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert ("Vườn ưu tiên sinh học" in prompt) is bio_first
    assert ("thuốc sinh học có thể không đủ" in prompt) is warns
    assert ("medicine_type là Sinh học" in prompt) is bio_first


@pytest.mark.parametrize("bio_first", [True, False])
def test_copper_rule_is_always_sent(bio_first):
    _, sent, _ = run_agent([DONE], message="Nano Đồng có phải thuốc sinh học không", is_organic=bio_first)
    assert "là thuốc VÔ CƠ" in sent[0][-1]["parts"][0]["text"]


@pytest.mark.parametrize("place, kept", [("Chưa rõ", False), ("Kỳ Anh", True)])
def test_unknown_place_is_left_empty_on_the_card(place, kept):
    args = drop_vague_plan_location({"operations": [{"op": "create_plan", "title": "x", "location": place}]})
    assert ("location" in args["operations"][0]) is kept
