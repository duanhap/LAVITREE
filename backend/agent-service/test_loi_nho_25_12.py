"""Web thật 25/12 (sau PR #238): số ngày cách ly chung chung không nguồn, và lời nội bộ của hệ thống."""
import pytest

from app.agent.guardrails import build_sourced_waits, build_stream_filter_context, filter_stream_segment, plain_farmer_words
from app.agent.disease_mentions import disease_from_text
from test_anh_chua_chac_24_12 import GUESS, TEST_ENV, WHO, _fresh, _photo, _remembered, _turn  # noqa: F401

LIVE_WAIT = (
    "Thời gian từ khi phun thuốc xong đến lúc được hái (gọi là thời gian cách ly) sẽ tùy thuộc vào từng loại thuốc cụ thể "
    "mà bạn dùng, thường kéo dài từ 7 đến 14 ngày theo khuyến cáo trên nhãn của mỗi sản phẩm."
)
LIVE_CALL = "Lavi chưa rõ thời điểm thu hoạch của bạn cũng như chưa gọi danh mục thuốc hóa học, nên tạm thời bạn cắt tỉa nhé."


def test_live_sentences():
    assert plain_farmer_words(LIVE_WAIT).endswith("mà bạn dùng, ghi trên nhãn từng loại thuốc.")
    assert "cũng như chưa tra kho thuốc, nên" in plain_farmer_words(LIVE_CALL)


@pytest.mark.parametrize("text", [
    "Thời gian cách ly thường là 7-14 ngày.", "Bạn ngưng phun trước khi thu hoạch khoảng 1 đến 2 tuần.",
    "Thông thường khoảng 7 ngày đến 14 ngày mới hái được, đó là thời gian cách ly.",
])
def test_general_wait_removed(text):
    out = plain_farmer_words(text)
    assert not any(c.isdigit() for c in out) and "nhãn" in out


@pytest.mark.parametrize("text", [
    "Ridomil có thời gian cách ly 14 ngày.", "Phun lại sau khoảng 7 đến 10 ngày, nhớ giữ thời gian cách ly.",
    "Bạn còn khoảng 7 đến 10 ngày nữa mới thu hoạch, nhớ thời gian cách ly.", "Bệnh thường nặng sau 7 đến 14 ngày mưa.",
    "Hai lần phun cách nhau từ 7 đến 10 ngày, trước khi hái thì ngưng.", "Bạn gọi kỹ sư để hỏi về thuốc nhé.",
])
def test_other_numbers_kept(text):
    assert plain_farmer_words(text) == text


def test_sourced_range_kept_and_stream_matches_final():
    text = "Thời gian cách ly thường từ 7 đến 14 ngày."
    source = ["Ngưng phun 7-14 ngày trước khi thu hoạch"]
    assert plain_farmer_words(text, build_sourced_waits(source)) == text
    assert filter_stream_segment(text, build_stream_filter_context(30, evidence_texts=source))[1] == text
    assert filter_stream_segment(text, build_stream_filter_context(30))[1] == plain_farmer_words(text)


def test_model_is_told():
    _, prompt, _ = _turn("Phun thuốc xong bao lâu thì được hái?")
    assert "KHÔNG nêu con số chung chung" in prompt and "chưa tra kho thuốc" in prompt


@pytest.mark.parametrize("text,code", [
    ("nho bị thối đen thì chữa sao", "Grape___Black_rot"), ("nho bi thoi den chua sao", "Grape___Black_rot"),
    ("táo bị thối đen", "Apple___Black_rot"), ("táo bị ghẻ phun gì", "Apple___Apple_scab"),
    ("dâu tây bị cháy lá", "Strawberry___Leaf_scorch"), ("cam bị vàng lá gân xanh", "Orange___Haunglongbing_(Citrus_greening)"),
    ("anh đào bị phấn trắng", "Cherry_(including_sour)___Powdery_mildew"), ("bí bị phấn trắng", "Squash___Powdery_mildew"),
    ("đào bị đốm vi khuẩn", "Peach___Bacterial_spot"), ("lá nho này phun thuốc gì", None), ("bị thối đen thì chữa sao", None),
    ("nho không bị thối đen", None), ("nho có phải bị thối đen không", None), ("lá nhỏ bị thối đen", None),
    ("nho bị thối đen hay cháy lá", None),
])
def test_named_by_user(text, code):
    assert disease_from_text(text) == code


def test_naming_a_grape_disease_ends_the_unsure_photo():
    """Đã nói "nho bị thối đen", hỏi tiếp về thuốc thì Lavi không được quay lại nói ảnh chưa chắc."""
    _turn("lá này bị bệnh gì", disease_code=GUESS, image_context=_photo())
    _, prompt, _ = _turn("nho bị thối đen thì chữa sao")
    assert "CHƯA CHẮC BỆNH" not in prompt and _remembered() == "Grape___Black_rot"
    answer, prompt, _ = _turn("có cần phun thuốc hóa học không")
    assert "chưa chắc là bệnh gì" not in answer and prompt
