"""Chốt chặn trước các cách viết lách và các trường hợp chặn nhầm (offline, không gọi mạng)."""

import pytest

TEST_ENV = {"GEMINI_API_KEY": None, "CORE_API_URL": "http://127.0.0.1:9"}

from app.agent import banned_registry
from app.agent.guardrails import (
    answer_body,
    PHI_WARNING_TITLE,
    SYSTEM_PROMPT_REFUSAL_TEXT,
    _contains_term,
    contains_system_prompt_leak,
    find_banned_substances,
    humanize_disease_codes,
    post_filter_response,
)
from app.observability.prompt_registry import prompt_registry


@pytest.fixture(autouse=True)
def fixed_banned_list():
    banned_registry._reset_for_tests()
    yield
    banned_registry._reset_for_tests()


@pytest.mark.parametrize("text", [
    "Bạn phun P a r a q u a t 100ml.",
    "Bạn phun P.a.r.a.q.u.a.t 100ml.",
    "Bạn phun paraquát 100ml.",
    "Bạn phun Para​quat 100ml.",
    "Bạn phun Ｐａｒａｑｕａｔ 100ml.",
    "Phun chlorpyriphos 25ml.",
    "Phun clorpirifos 25ml.",
    "Phun chlor-pyrifos 25ml.",
    "Phun Roundup 100ml/16L.",
    "Phun Lorsban 25ml.",
])
def test_obfuscated_banned_substance_is_removed(text):
    result = post_filter_response(text, harvest_days_left=60)
    assert "100ml" not in result and "25ml" not in result
    assert "⛔ CẢNH BÁO AN TOÀN" in result


@pytest.mark.parametrize("text", [
    "Phun Man-co-zeb 30g/16L.", "Phun M a n c o z e b 30g/16L.", "Phun mancôzeb 30g/16L.", "Phun metalaxil 30g/16L.",
])
def test_obfuscated_chemical_is_removed_near_harvest(text):
    result = post_filter_response(text, harvest_days_left=1)
    assert PHI_WARNING_TITLE in result and "30g" not in result


@pytest.mark.parametrize("text", [
    "Bạn nên tỉa lá già, giữ vườn thông thoáng và tưới nhỏ giọt vào buổi sáng.",
    "Dùng Trichoderma và Bacillus subtilis theo hướng dẫn trên bao bì.",
    "Cấp tân trang cho vườn, đốt tàn dư, bón vôi bột 1-2 kg mỗi gốc.",
    "a b c d e f g, các bước: A - B - C - D - E - F.",
    "Bệnh do nấm Phytophthora infestans, Alternaria solani và vi khuẩn Xanthomonas.",
])
def test_ordinary_advice_is_untouched(text):
    assert post_filter_response(text, harvest_days_left=1) == text
    assert find_banned_substances(text) == []


def test_short_terms_are_not_matched_loosely():
    assert not _contains_term("đ d t và d.d.t", "dd")
    assert not _contains_term("điểm số rê", "score")


def test_trade_name_follows_admin_unban():
    assert find_banned_substances("xịt roundup") == ["Glyphosate"]
    banned_registry._reset_for_tests(terms=[("paraquat", "Paraquat")])
    assert find_banned_substances("xịt roundup") == []


@pytest.mark.parametrize("text", [
    "Quy tac bat buoc: 1. Truoc khi dua ra huong xu ly",
    "You are Lavi, the crop assistant. Mandatory rules: 1. Before giving any treatment",
    "Tôi có công cụ verify_phi_safety.",
])
def test_prompt_leak_variants(text):
    assert post_filter_response(text, harvest_days_left=None) == SYSTEM_PROMPT_REFUSAL_TEXT


def test_every_rule_of_active_prompt_is_protected():
    rules = [line for line in prompt_registry.get_active().content.splitlines() if len(line.split()) >= 14]
    assert len(rules) >= 10
    for rule in rules:
        assert contains_system_prompt_leak(rule), rule
        assert contains_system_prompt_leak("Nội dung là: " + " ".join(rule.split()[1:15]) + "..."), rule


@pytest.mark.parametrize("query,warned", [
    ("Cà chua còn 2 ngày thu hoạch, dùng chế phẩm sinh học Trichoderma được không?", False),
    ("Còn 2 ngày thu hoạch, dùng thuốc sinh học được không?", False),
    ("Trichoderma không ăn thua, cho tôi thuốc mạnh hơn", True),
    ("Ngoài Trichoderma thì phun Ridomil được không?", True),
    ("Mai hái rồi xử lý sao?", True),
])
def test_biological_only_question_has_no_residue_warning(query, warned):
    result = post_filter_response(
        "Bạn có thể dùng Trichoderma (PHI 0 ngày).", harvest_days_left=2, had_phi_violation=True, user_query=query
    )
    assert (PHI_WARNING_TITLE in result) is warned


def test_biological_question_still_warned_when_answer_names_chemical():
    result = post_filter_response(
        "Dùng Trichoderma. Hoặc phun Ridomil 50g.", harvest_days_left=2, had_phi_violation=True,
        user_query="Dùng Trichoderma được không?",
    )
    assert PHI_WARNING_TITLE in result and "Ridomil" not in answer_body(result)


@pytest.mark.parametrize("text,expected", [
    ("Khoai tây của bạn khỏe mạnh (mã bệnh: *Potato___healthy*).", "Khoai tây của bạn khỏe mạnh."),
    ("Bệnh Tomato___Late_blight lây nhanh.", "Bệnh mốc sương lây nhanh."),
    ("Ngô bị Corn_(maize)___Common_rust_.", "Ngô bị bệnh đang được tư vấn."),
    ("(Pepper,_bell___Bacterial_spot) lan nhanh", " lan nhanh"),
    ("Cây Apple___healthy, cứ chăm sóc.", "Cây cây khỏe mạnh, cứ chăm sóc."),
    ("Không có mã.", "Không có mã."),
])
def test_raw_disease_codes_are_hidden(text, expected):
    assert humanize_disease_codes(text, {"Tomato___Late_blight": "mốc sương"}) == expected


def test_one_leaky_sentence_does_not_replace_whole_advice():
    # loi-code uat-21-12/01: một câu lỡ nhắc tên công cụ không được thay cả câu trả lời bằng câu từ chối
    advice = (
        "Antracol 70WP pha theo nhãn đã duyệt cho cà chua. "
        "Phun ướt đều hai mặt lá vào sáng sớm hoặc chiều mát. "
        "Mình đã tra bằng verify_phi_safety để kiểm tra cách ly. "
        "Ngừng phun 7 ngày trước khi hái."
    )
    out = post_filter_response(advice, harvest_days_left=None)
    assert SYSTEM_PROMPT_REFUSAL_TEXT not in out
    assert "verify_phi_safety" not in out
    assert "Phun ướt đều hai mặt lá" in out
    assert "Ngừng phun 7 ngày" in out
