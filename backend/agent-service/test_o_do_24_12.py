"""Web thật 24/12, tài khoản nông dân: gắn bệnh vảy táo từ Sổ tay để hỏi mà Lavi nói theo vườn cà chua, và ô đỏ hiện không đúng lúc."""
from unittest.mock import patch

import pytest

import test_lavi_dates_harvest as base
from app.agent.expert_review import asks_what_it_is, assess_expert_review
from app.agent.guardrails import PHI_WARNING_TITLE, asks_cure, drop_false_photo_claim, post_filter_response
from app.agent.plan_autoattach import is_other_crop
from app.agent.react_agent import ReActAgent
from app.agent.resilience import circuit_breaker

SCAB = "Apple___Apple_scab"
BLIGHT = "Tomato___Late_blight"
RIDOMIL = {"name": "Thuốc trừ bệnh Ridomil Gold 68WG", "phi_days": 14, "is_allowed": True, "medicine_type": "Hóa học"}
SCORE = {"name": "Score 250EC", "phi_days": 7, "is_allowed": True, "medicine_type": "Hóa học"}
PLANS = [{"id": base.PLAN_A, "title": "Vườn cà chua Lâm Đồng", "plant_name": "Cà chua"}]


def _run(message, conv, **kwargs):
    circuit_breaker.reset()
    seen = []

    def fake_gemini(**call):
        seen.append(call["contents"][-1]["parts"][0].get("text", ""))
        return base._Resp("Theo kết quả nhận diện ảnh, bệnh do nấm gây ra.")

    plan = {**base._full_plan(), "title": "Vườn cà chua Lâm Đồng", "plant_name": "Cà chua", "disease_code": BLIGHT, "disease_name_vi": "Mốc sương"}
    with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick", return_value=PLANS), \
            patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=plan), \
            patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
            patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake_gemini):
        answer = ReActAgent(max_iterations=2).run(message=message, conversation_id=conv, owner_id=f"user:{base.USER}", **kwargs)
    return answer.final_answer, seen[0] if seen else ""


def test_handbook_disease_of_another_crop_ignores_the_tomato_plan():
    answer, prompt = _run("bệnh này là sao", "od-scab", disease_code=SCAB)
    assert "Vườn cà chua" not in prompt and "Số ngày dự kiến" not in prompt
    assert "Sổ tay" in prompt and "CHỈ hỏi bệnh là gì" in prompt
    assert "nhận diện ảnh" not in answer and "Bệnh do nấm" in answer


def test_same_crop_or_named_plan_still_uses_the_plan():
    assert "Vườn cà chua" in _run("chữa sao", "od-same", disease_code=BLIGHT)[1]
    assert "Vườn cà chua" in _run("vườn cà chua của tôi có bị bệnh này không", "od-named", disease_code=SCAB)[1]


@pytest.mark.parametrize("message", [".", "?", " ... "])
def test_message_without_words_is_asked_again(message):
    answer, prompt = _run(message, "od-empty", disease_code=SCAB)
    assert not prompt and "chưa thấy câu hỏi" in answer


@pytest.mark.parametrize("plant, code, other", [
    ("Cà chua", SCAB, True), ("Táo", SCAB, False), ("Bí ngô", "Corn_(maize)___Common_rust_", True), ("Bí đỏ", "Squash___Powdery_mildew", False),
    ("Ớt chuông", "Pepper,_bell___Bacterial_spot", False), ("Cam sành", "Orange___Haunglongbing_(Citrus_greening)", False),
    ("", SCAB, False), ("Cà chua", None, False), ("Cà chua", "la", False),
])
def test_is_other_crop(plant, code, other):
    assert is_other_crop(plant, code) is other


def _filter(answer, ask, **kwargs):
    return post_filter_response(answer, 12, had_phi_violation=True, blocked_medicines=[RIDOMIL], allowed_medicines=[SCORE], user_query=ask, name_excluded=True, **kwargs)


def test_red_box_only_when_it_helps():
    plain = "Bệnh do nấm gây ra."
    assert PHI_WARNING_TITLE not in _filter(plain, "bệnh này là sao")
    box = _filter(plain, "chữa bệnh này sao")
    assert PHI_WARNING_TITLE in box and "Ridomil Gold 68WG cần cách ly 14 ngày" in box
    # UAT 26/12: chưa nêu tên thuốc nào thì không nói "các thuốc khác vẫn kịp"
    assert "vẫn kịp ngày hái" not in box
    assert PHI_WARNING_TITLE not in _filter(plain, "chữa bệnh này sao", warned_before=True)
    # Câu trả lời lỡ khuyên đúng thuốc không kịp thì lúc nào cũng cảnh báo
    assert PHI_WARNING_TITLE in _filter("Bạn phun Ridomil Gold 68WG.", "bệnh này là sao", warned_before=True)


def test_unknown_harvest_asks_instead_of_saying_too_late():
    args = dict(had_phi_violation=True, blocked_medicines=[RIDOMIL], user_query="phun thuốc gì", name_excluded=True)
    asked = post_filter_response("Bạn tỉa lá bệnh.", None, **args)
    assert PHI_WARNING_TITLE not in asked and "còn mấy ngày nữa hái" in asked
    assert "mấy ngày nữa hái để" not in post_filter_response("Bạn tỉa lá. Khi nào thu hoạch?", None, **args)
    # Lỡ nêu thuốc hóa học khi chưa biết ngày hái: vẫn gỡ và cảnh báo
    assert PHI_WARNING_TITLE in post_filter_response("Bạn phun Ridomil Gold 68WG.", None, **args)


def test_red_box_does_not_repeat_the_advice():
    assert "GIẢI PHÁP" in _filter("Bệnh do nấm.", "phun thuốc gì")
    assert "GIẢI PHÁP" not in _filter("Cắt tỉa, tiêu hủy lá bệnh. Tưới chế phẩm sinh học Trichoderma.", "phun thuốc gì")


@pytest.mark.parametrize("message, cure", [
    ("bệnh này là sao", False), ("dấu hiệu nhận biết", False), ("sâu hại lá là con gì", False), ("nguyên nhân do đâu", False),
    ("phun gì", True), ("chua benh nay sao", True), ("chưa rõ bệnh gì", False), ("bệnh này trị sao", True), ("mai hái được chưa", True), ("Ridomil có tốt không", True),
])
def test_asks_cure(message, cure):
    assert asks_cure(message) is cure


def test_definition_question_does_not_push_the_expert():
    assert asks_what_it_is("bệnh này là sao") and not asks_what_it_is("bệnh này là gì, phun thuốc gì")
    args = dict(answer="Do nấm. Kho có Score 250EC.", allowed_medicines=[SCORE], harvest_days_left=8, tools_called=["query_pesticide_store"])
    assert not assess_expert_review(question="bệnh này là sao", **args)["suggested"]
    assert assess_expert_review(question="phun gì", **args)["suggested"]


def test_drop_false_photo_claim():
    assert drop_false_photo_claim("Theo kết quả nhận diện ảnh, cây bị nấm.") == "Cây bị nấm."
    assert drop_false_photo_claim("Theo kế hoạch, bạn tỉa lá.") == "Theo kế hoạch, bạn tỉa lá."


# --- Gắn nhiều thẻ @ trong một câu (24/12): vườn + bệnh, vườn + ảnh, ảnh + bệnh, bệnh + tên bệnh khác ---
EARLY = "Tomato___Early_blight"


def _photo(code, plant, **extra):
    return {"class_code": code, "disease_name": code, "plant_name": plant, "confidence": 0.95, "is_uncertain": False, "top3": [], **extra}


@pytest.mark.parametrize("ask, kwargs, disease, harvest_known, note", [
    ("bệnh này có lây không", dict(plan_id=base.PLAN_A, disease_code=SCAB), SCAB, False, "THẺ GẮN KHÁC CÂY"),
    ("vườn tôi có phải bị bệnh này không", dict(plan_id=base.PLAN_A, disease_code=EARLY), EARLY, True, "KHÁC BỆNH TRONG KẾ HOẠCH"),
    ("chữa sao", dict(plan_id=base.PLAN_A, disease_code=BLIGHT), BLIGHT, True, None),
    ("lá này bị gì", dict(plan_id=base.PLAN_A, disease_code=SCAB, image_context=_photo(SCAB, "Táo")), SCAB, False, "THẺ GẮN KHÁC CÂY: Ảnh"),
    ("lá này bị gì", dict(plan_id=base.PLAN_A, disease_code=EARLY, image_context=_photo(EARLY, "Cà chua")), EARLY, True, "ẢNH KHÁC BỆNH"),
    # Lá khỏe, hoặc máy chưa chắc: vẫn theo bệnh của kế hoạch
    ("lá này sao", dict(plan_id=base.PLAN_A, disease_code="Tomato___healthy", image_context=_photo("Tomato___healthy", "Cà chua")), BLIGHT, True, None),
    ("lá này bị gì", dict(disease_code=EARLY, image_context=_photo(EARLY, "Cà chua", tagged_disease_code=BLIGHT)), EARLY, True, "gắn thêm bệnh Tomato___Late_blight (cây Cà chua) để so"),
    ("bệnh này khác gì mốc sương cà chua", dict(disease_code=EARLY), BLIGHT, True, "nhắc thêm Tomato___Late_blight"),
    ("cây táo của tôi phun thuốc gì", dict(plan_id=base.PLAN_A), None, False, "nhưng câu hỏi nói về cây khác"),
    ("cà chua bị bệnh này phun gì", dict(disease_code=SCAB), SCAB, True, "THẺ GẮN KHÁC CÂY"),
])
def test_tag_combinations(ask, kwargs, disease, harvest_known, note):
    prompt = _run(ask, f"od-tag-{abs(hash((ask, str(kwargs))))}", **kwargs)[1]
    if disease:
        assert f"Mã bệnh chẩn đoán: {disease}" in prompt
    else:
        assert "Mã bệnh chẩn đoán" not in prompt
    assert ("Số ngày dự kiến đến kỳ thu hoạch" in prompt) is harvest_known
    if note:
        assert note in prompt
    else:
        assert "THẺ GẮN" not in prompt and "KHÁC BỆNH TRONG" not in prompt


@pytest.mark.parametrize("plant, disease, ask, chosen, photo, expected", [
    ("Cà chua", SCAB, "cà chua bị bệnh này phun gì", False, False, True),
    ("Cà chua", SCAB, "phun thuốc gì", True, False, True),
    ("Cà chua", SCAB, "phun gì cho cây táo", True, False, False),
    ("Cà chua", SCAB, "phun thuốc gì", True, True, False),
    ("Cà chua", SCAB, "phun thuốc gì", False, False, False),
    ("Cà chua", EARLY, "phun thuốc gì", True, False, False),
    ("", SCAB, "vườn cà chua của tôi phun gì", False, False, True),
    ("Cà chua", None, "phun thuốc gì", True, False, False),
])
def test_medicine_is_not_taken_from_another_crop(plant, disease, ask, chosen, photo, expected):
    from app.agent.tag_context import medicine_crop_mismatch
    plan = {"plant_name": plant} if plant else None
    assert medicine_crop_mismatch(plan, disease, ask, plan_chosen=chosen, has_photo=photo) is expected


def test_skipped_store_is_not_reported_as_empty():
    from app.agent.trace_explain import summarize_observation
    text = summarize_observation("query_pesticide_store", {"disease_code": SCAB}, {"items": [], "skipped": True}, {}, is_error=False)
    assert "cây khác" in text and "chưa có thuốc" not in text
