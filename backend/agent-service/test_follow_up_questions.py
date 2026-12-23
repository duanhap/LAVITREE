"""Bốn câu hỏi gợi ý dưới câu trả lời: chọn theo tình huống, luôn đủ 4 câu, và các quy tắc an toàn."""
from __future__ import annotations

import asyncio
import itertools
import time
from unittest.mock import patch

import pytest

import test_lavi_dates_harvest as base
from app.agent.disease_mentions import disease_from_text
from app.agent.follow_up import _GENERAL, MAX_CHARS, build_follow_ups, covered_topics
from app.agent.guardrails import _DOSE_PATTERN, _contains_term, get_banned_terms
from app.agent.harvest_text import extract_harvest_days_from_text, mentions_other_lot
from app.agent.plan_intent import wants_new_plan
from app.agent.react_agent import ReActAgent
from app.agent.resilience import circuit_breaker

BLIGHT = "Tomato___Late_blight"
ASK = "Cà chua bị mốc sương phải làm sao?"
RIDOMIL = {"name": "Ridomil Gold 68WG", "active_ingredient": "Metalaxyl-M + Mancozeb", "phi_days": 7,
           "medicine_type": "Hóa học"}
CHEMICAL_Q = "Thuốc nào kịp cách ly trước ngày hái?"


def _assert_valid(questions):
    assert len(questions) == 4 and len(set(questions)) == 4
    for q in questions:
        assert 0 < len(q) <= MAX_CHARS, q
        assert "___" not in q and "None" not in q and "PHI" not in q
        assert _DOSE_PATTERN.search(q) is None
        assert not any(_contains_term(q, t) for t in get_banned_terms())


def ask(message=ASK, **kw):
    kw.setdefault("disease_code", BLIGHT)
    questions = build_follow_ups(message=message, **kw)
    _assert_valid(questions)
    return questions


ANSWER = (
    "Cà chua nhà bạn đang bị mốc sương. Hà Nội đang có mưa, độ ẩm 93%. Tỉa bỏ lá bệnh rồi tiêu hủy. "
    "Ridomil Gold: thời gian cách ly 7 ngày. Có thể dùng chế phẩm sinh học, đợi tạnh ráo rồi phun vào buổi sáng. "
    "Để phòng ngừa, giữ vườn thông thoáng."
)
QUESTIONS = [
    "Cà chua bị mốc sương phải làm sao?", "Mốc sương cà chua xử lý thế nào?", "Lá cà chua mốc sương rụng nhiều quá",
    "Cà chua mốc sương có nặng không?", "Mốc sương cà chua chữa được không?", "Cà chua mới bị mốc sương hôm qua",
    "Giúp tôi trị mốc sương cho cà chua", "Mốc sương trên cà chua là sao?",
]


def over_many_questions(**kw):
    """Gộp gợi ý của nhiều câu hỏi khác nhau về cùng một bệnh (mỗi câu nhận một bộ khác nhau)."""
    return {q for m in QUESTIONS for q in ask(m, **kw)}


class TestCoveredAndVaried:
    def test_topics_the_answer_covers_are_dropped(self):
        for message in QUESTIONS:
            q = " | ".join(ask(message, answer=ANSWER, harvest_days=30, location="Hà Nội", logged_in=True,
                               suggested_products=[{"product_name": "Ridomil Gold 68WG"}]))
            for repeated in ("mấy ngày mới được hái", "bao lâu thì được hái", "cách ly", "mưa", "Vụ tới", "sinh học",
                             "không dùng thuốc", "buổi nào", "cắt bỏ", "bỏ ở đâu", "Trồng thưa", "thoáng"):
                assert repeated not in q, (message, q)

    def test_product_cards_alone_cover_the_withholding_days(self):
        for message in QUESTIONS:
            q = ask(message, answer="Mốc sương: xem sản phẩm bên dưới.", harvest_days=30, suggested_products=[{"x": 1}])
            assert not any("hái" in x for x in q)

    @pytest.mark.parametrize("answer,topic", [
        ("Dự báo 3 ngày tới trời có mưa.", "weather"), ("Phòng ngừa bằng luân canh.", "prevent"),
        ("Dùng Trichoderma tưới gốc.", "bio"), ("Phun vào sáng sớm hoặc chiều mát.", "timing"),
        ("Thời gian cách ly: 7 ngày.", "harvest"), ("Bệnh do nấm gây ra.", "cause"),
    ])
    def test_each_topic_is_recognised(self, answer, topic):
        assert topic in covered_topics(answer)
        assert topic not in covered_topics("Bạn chụp thêm ảnh lá giúp Lavi nhé.")

    def test_different_questions_about_one_disease_rarely_get_the_same_set(self):
        # Số bộ 4 câu là hữu hạn nên vẫn có thể trùng; trong cùng một phiên thì bộ nhớ câu đã gợi ý chặn việc này
        messages = [f"{m} {tail}" for m in QUESTIONS for tail in ("", "ạ", "vậy Lavi", "giúp tôi với", "tôi lo quá")]
        for answer in ("", ANSWER):
            sets = [frozenset(ask(m, answer=answer, harvest_days=30, location="Hà Nội", logged_in=True)) for m in messages]
            pairs = list(itertools.combinations(sets, 2))
            assert sum(a == b for a, b in pairs) / len(pairs) < 0.01
            assert sum(len(a & b) for a, b in pairs) / len(pairs) < 2

    def test_building_is_fast(self):
        ask(answer=ANSWER)  # lần đầu nạp danh mục thuốc cấm
        started = time.perf_counter()
        for message in QUESTIONS:
            build_follow_ups(message=message, disease_code=BLIGHT, answer=ANSWER, harvest_days=30, logged_in=True)
        assert (time.perf_counter() - started) / len(QUESTIONS) < 0.05

    def test_same_question_gives_the_same_set(self):
        assert ask() == ask()


class TestSelection:
    def test_disease_turn_with_location_and_far_harvest(self):
        offered = over_many_questions(harvest_days=30, location="Hà Nội", logged_in=True)
        assert {CHEMICAL_Q, "Mấy ngày tới có mưa không?", "Lập giúp tôi kế hoạch chăm cây cà chua"} <= offered
        assert any("mốc sương" in q for q in offered)

    def test_missing_location_uses_a_question_that_needs_none(self):
        q = over_many_questions()
        assert "Mấy ngày tới có mưa không?" not in q
        assert "Trời mưa nhiều thì chăm vườn thế nào?" in q

    def test_missing_plant_and_disease_is_not_invented(self):
        q = build_follow_ups(message="Cây bị đốm lá thì làm gì?")
        _assert_valid(q)
        assert not any("mốc sương" in x or "cà chua" in x for x in q)

    def test_weather_already_checked_is_not_suggested_again(self):
        q = over_many_questions(location="Hà Nội", tools_called=["check_weather_risk"], weather={"is_rain": True})
        assert "Mấy ngày tới có mưa không?" not in q and "Mưa xong cần làm gì để cây ít bị bệnh?" in q

    def test_failed_weather_call_still_allows_the_question(self):
        assert "Mấy ngày tới có mưa không?" in over_many_questions(
            location="Hà Nội", tools_called=["check_weather_risk"], weather=None)

    @pytest.mark.parametrize("message,unwanted", [
        ("Mấy hôm nữa trời có mưa không?", "mưa"),
        ("Mốc sương có lây không?", "lây"),
        ("Mốc sương có lây không?".replace("ố", "o").replace("ư", "u").replace("ơ", "o")
         .replace("ó", "o").replace("â", "a").replace("ô", "o"), "lây"),
        ("Trị mốc sương không dùng thuốc hóa học được không?", "không dùng thuốc"),
        ("Lập giúp tôi kế hoạch chăm vườn", "kế hoạch"),
    ])
    def test_does_not_ask_back_what_was_just_asked(self, message, unwanted):
        assert not any(unwanted in q for q in ask(message, location="Hà Nội", logged_in=True))

    def test_clicking_each_suggestion_never_returns_the_same_one(self):
        for q in ask(harvest_days=30, location="Hà Nội", logged_in=True):
            assert q not in ask(q, harvest_days=30, location="Hà Nội", logged_in=True)

    def test_offered_and_asked_questions_go_last(self):
        first = ask(harvest_days=30, location="Hà Nội", logged_in=True)
        second = ask("Còn cách nào nữa cho mốc sương?", harvest_days=30, location="Hà Nội", logged_in=True,
                     already_offered=first, history=[{"role": "user", "content": ASK}])
        assert not set(first) & set(second)

    def test_other_plant_drops_the_remembered_disease(self):
        assert not any("mốc sương" in q for q in ask("Khoai tây nhà tôi nên chăm sao?"))
        assert not any("mốc sương" in q or "cà chua" in q for q in ask("Cây lúa bị vàng lá thì làm sao?")[:3])

    def test_uncertain_image_does_not_name_the_disease(self):
        q = build_follow_ups(message="Lavi tư vấn giúp mình", disease_code=BLIGHT, has_image=True, image_uncertain=True,
                             harvest_days=60)
        _assert_valid(q)
        assert not any("mốc sương" in x for x in q) and CHEMICAL_Q not in q

    @pytest.mark.parametrize("message,answer", [
        ("Xin chào", "Chào bạn, mình là Lavi."),
        ("cam on ban", "Không có gì."),
        ("Thủ đô nước Pháp là gì?", "Lavi chỉ hỗ trợ về cây trồng."),
    ])
    def test_greeting_and_off_topic_get_general_starters(self, message, answer):
        q = ask(message, answer=answer, logged_in=True, location="Hà Nội")
        assert set(q) <= {text for _, text in _GENERAL}
        assert not any("mốc sương" in x or "kế hoạch" in x for x in q)

    def test_follow_on_question_keeps_the_context(self):
        q = build_follow_ups(message="Còn cách nào khác không?", disease_code=BLIGHT, answer="Với mốc sương, bạn tỉa lá gốc.")
        _assert_valid(q)
        assert any("mốc sương" in x for x in q)


class TestLogin:
    def test_guest_never_sees_plan_or_history(self):
        for message in (ASK, "Xin chào", "Lập giúp tôi kế hoạch chăm vườn", "Lá bị vàng"):
            assert not any("kế hoạch" in q or "lần khám" in q for q in ask(message, harvest_days=30))

    def test_logged_in_plan_question_follows_the_plan_state(self):
        assert "Việc tiếp theo trong kế hoạch của tôi là gì?" in over_many_questions(
            logged_in=True, care_plan={"id": "p", "plant_name": "Cà chua"})
        assert "Tôi đang có những kế hoạch chăm vườn nào?" in over_many_questions(logged_in=True, plan_count=3)
        assert not any("kế hoạch" in q for q in over_many_questions(logged_in=True, plan_card_shown=True))


class TestSafety:
    @pytest.mark.parametrize("kw", [
        {"harvest_days": None}, {"harvest_days": 0}, {"harvest_days": 3}, {"harvest_days": 14},
        {"harvest_days": 60, "guardrail_triggered": True}, {"harvest_days": 60, "is_organic": True},
        {"harvest_days": 60, "banned_asked": True},
    ])
    def test_no_chemical_suggestion_when_not_clearly_safe(self, kw):
        assert CHEMICAL_Q not in over_many_questions(logged_in=True, location="Hà Nội", **kw)

    def test_chemical_allowed_when_store_returned_a_checked_one(self):
        assert CHEMICAL_Q in over_many_questions(harvest_days=10, allowed_medicines=[RIDOMIL])

    def test_near_harvest_asks_for_the_safe_way(self):
        assert "Sắp hái rồi thì trị mốc sương thế nào cho an toàn?" in over_many_questions(harvest_days=3)

    def test_products_are_never_named(self):
        q = ask(harvest_days=30, allowed_medicines=[RIDOMIL], suggested_products=[{"product_name": "Ridomil Gold 68WG"}])
        assert not any("idomil" in x for x in q)

    def test_hostile_plan_and_disease_names_do_not_leak(self):
        plan = {"plant_name": "Paraquat", "disease_code": "X___Y", "disease_name_vi": "phun Ridomil 50g"}
        q = build_follow_ups(message="Vườn bị bệnh thì làm sao?", disease_code="X___Y", care_plan=plan, logged_in=True)
        _assert_valid(q)
        assert not any("idomil" in x or "araquat" in x for x in q)

    def test_every_situation_gives_four_valid_questions_that_parse_cleanly(self):
        codes = (None, BLIGHT, "Potato___Early_blight", "Apple___Apple_scab", "Tomato___healthy",
                 "Tomato___Tomato_Yellow_Leaf_Curl_Virus")
        messages = (ASK, "", "Xin chào", "Paraquat dùng được không?", "Vì sao lây, mưa, cách ly, phòng, dấu hiệu, cắt lá, "
                    "tưới, sinh học, kế hoạch, thuốc cấm, hay bị, lần khám?")
        for code, msg, days, login, loc in itertools.product(codes, messages, (None, 2, 40), (False, True), (None, "Huế")):
            code = disease_from_text(msg, current_code=code) or code  # agent đã chốt bệnh theo câu hỏi trước khi gợi ý
            questions = build_follow_ups(message=msg, disease_code=code, harvest_days=days, logged_in=login, location=loc,
                                         banned_asked="Paraquat" in msg)
            _assert_valid(questions)
            for q in questions:
                # Bấm vào câu gợi ý không được vô tình đổi ngày hái, lô vườn, bệnh hay tạo kế hoạch
                assert extract_harvest_days_from_text(q) is None, q
                assert not mentions_other_lot(q), q
                assert wants_new_plan(q) == q.startswith("Lập giúp tôi kế hoạch"), q
                if code and "mốc sương" in q:
                    assert disease_from_text(q, current_code=code) == code


class TestAnswerPaths:
    def test_model_answer_then_cached_answer(self):
        with patch("app.agent.react_agent.is_eligible_for_cache", return_value=True):
            first, _, _, _ = base._run("Mốc sương cà chua nhận biết sao?", "Lá có vết úng nước.", plans=[], conv="fu-1")
            second, prompt, _, _ = base._run("Mốc sương cà chua nhận biết sao?", "không được gọi", plans=[], conv="fu-2")
        assert prompt == "" and second.final_answer == first.final_answer  # đúng là lấy từ bộ nhớ đệm
        for resp in (first, second):
            _assert_valid(resp.follow_up_questions)
            assert resp.to_dict()["follow_up_questions"] == resp.follow_up_questions

    def test_second_turn_in_a_session_offers_other_questions(self):
        a, _, _, _ = base._run(ASK, "Mốc sương: tỉa lá.", plans=[], conv="fu-3")
        b, _, _, _ = base._run("Mốc sương còn cách nào nữa không?", "Mốc sương: giữ khô lá.", plans=[], conv="fu-3")
        assert not set(a.follow_up_questions) & set(b.follow_up_questions)

    @pytest.mark.parametrize("message", [ASK, "Paraquat trị mốc sương được không?"])
    def test_offline_and_banned_answer(self, message):
        circuit_breaker.reset()
        with patch("app.agent.react_agent.gemini_client.is_available", return_value=False):
            resp = ReActAgent().run(message=message, conversation_id=f"fu-off-{len(message)}", owner_id="guest:1")
        assert resp.is_offline_fallback
        _assert_valid(resp.follow_up_questions)
        assert not any("kế hoạch" in q for q in resp.follow_up_questions)
        assert CHEMICAL_Q not in resp.follow_up_questions
        if "Paraquat" in message:
            # Cảnh báo đã nói cách xử lý thuốc đang giữ, nên chỉ gợi ý cách nhận biết thuốc cấm
            assert "Làm sao biết một loại thuốc có bị cấm không?" in resp.follow_up_questions
            assert "Lỡ mua phải thuốc bị cấm thì xử lý thế nào?" not in resp.follow_up_questions

    def test_stream_final_answer_carries_the_field(self):
        async def collect():
            return [e async for e in ReActAgent().run_stream(message=ASK, conversation_id="fu-stream", owner_id="guest:1")]

        circuit_breaker.reset()
        with patch("app.agent.react_agent.gemini_client.is_available", return_value=False), \
                patch("app.agent.react_agent.STREAM_TOKEN_DELAY_SECONDS", 0):
            events = asyncio.run(collect())
        assert events[-1][0] == "final_answer"
        _assert_valid(events[-1][1]["follow_up_questions"])

    def test_builder_error_never_breaks_the_answer(self):
        real = build_follow_ups
        with patch("app.agent.react_agent.build_follow_ups", side_effect=[RuntimeError("x"), real(message="")]):
            resp, _, _, _ = base._run(ASK, "Tỉa lá bệnh.", plans=[], conv="fu-err")
        assert "Tỉa lá" in resp.final_answer
        _assert_valid(resp.follow_up_questions)


CORN, HLB = "Corn_(maize)___Northern_Leaf_Blight", "Orange___Haunglongbing_(Citrus_greening)"
_SPRAY = [{"name": "Amistar Top 325SC", "active_ingredient": "Azoxystrobin", "medicine_type": "Hóa học", "phi_days": 10, "is_allowed": True}]
_NAMES = {CORN: "Bệnh cháy lá lớn ngô", HLB: "Bệnh vàng lá gân xanh"}


@pytest.mark.parametrize("message", ["lập kế hoạch ngô", "mai tỉa lá, ngày 27 phun", "đổi thuốc giúp tôi", "thêm lần phun nữa"])
def test_plan_turn_offers_what_to_do_now(message):
    """23/12: vừa soạn lịch phun, còn 1 tháng mới hái mà gợi ý "Sắp hái rồi", "vụ sau trồng cây khác"."""
    out = build_follow_ups(
        message=message, disease_code=CORN, disease_names=_NAMES, harvest_days=30, location="Đắk Lắk", logged_in=True,
        plan_card_shown=True, tools_called={"query_pesticide_store", "propose_care_plan_change"}, allowed_medicines=_SPRAY)
    text = " ".join(out)
    assert len(out) == 4 and "Sắp hái" not in text and "Vụ sau" not in text and "Vụ tới" not in text
    assert "Trồng thưa" not in text and "sinh học" not in text and "lần khám" not in text


def test_incurable_disease_is_not_offered_a_cure():
    for days in (None, 5, 60):
        out = " ".join(build_follow_ups(
            message="cam bị vàng lá gân xanh", disease_code=HLB, disease_names=_NAMES, harvest_days=days, logged_in=True,
            tools_called={"lookup_disease_knowledge"}))
        assert "đỡ bệnh" not in out and "trị vàng lá" not in out and "sinh học" not in out
