"""Tên thuốc có chữ tiếng Việt thường gặp ("vườn", "đồng") không được làm lời khuyên bị xóa; ô đỏ không lặp lại."""
import pytest

from app.agent.guardrails import PHI_WARNING_TITLE, _medicine_terms, already_warned, post_filter_response


def med(name, ingredient, phi=7, kind="Hóa học"):
    return dict(name=name, active_ingredient=ingredient, phi_days=phi, medicine_type=kind, is_allowed=True)


NANO = med("Tẩy rong rêu, rửa vườn Nano Đồng – Eco Copper 250ml", "Nano Đồng (Nano CuO 500ppm) + Chitosan")
GIAP = med("Chế phẩm Giáp Đồng – Sát khuẩn, kháng nấm (Sinh Học Châu Á)", "Đồng (Cu): 15.000 mg/l (vi lượng Đồng hữu cơ)")
SPIDER = med("Thuốc trừ sâu, nhện sinh học Reasgant 5EC – Tictak 50EC (Abamectin)", "Abamectin 50 g/L")
ANTRACOL = med("Antracol 70WP", "Propineb 700g/kg + Kẽm (Zn++ khoảng 150g/kg)")
BISMER = med("Thuốc trừ vi khuẩn Bismer MKA 300WP (Bismerthiazol 300g/kg)", "Bismerthiazol 300 g/kg")
ALL = [NANO, GIAP, SPIDER, ANTRACOL, BISMER]


def run(text, warned=True, query="còn cách chữa nào nữa không", days=7):
    return post_filter_response(
        text, days, had_phi_violation=True, blocked_medicines=ALL, allowed_medicines=[],
        user_query=query, name_excluded=True, warned_before=warned,
    )


@pytest.mark.parametrize("text", [
    "Giữ vườn thông thoáng.", "Thăm đồng ruộng thường xuyên.", "Tỉa lá, đồng thời thoát nước tốt.", "Chi phí khoảng 2 triệu đồng.",
    "Bệnh do vi khuẩn gây ra.", "Chọn giống kháng bệnh.", "Nhện đỏ hay ở mặt dưới lá.", "Dọn rong rêu quanh gốc.", "Bón vôi (đá vôi) cho đất.",
])
def test_plain_advice_is_kept(text):
    assert run(text) == text


@pytest.mark.parametrize("text", [
    "Phun Nano Đồng cho cây.", "Phun Giáp Đồng cho cây.", "Dùng thuốc gốc đồng để phun.", "Phun đồng oxyclorua.", "Phun Eco Copper.",
    "Phun Reasgant 5EC.", "Phun Abamectin.", "Phun Antracol 70WP.", "Phun Bismerthiazol.",
])
def test_blocked_medicine_is_still_removed(text):
    first = run(text, warned=False)
    assert PHI_WARNING_TITLE in first and text not in first.split(PHI_WARNING_TITLE)[0]
    again = run(f"Tỉa lá bệnh.\n{text}")
    assert text not in again and PHI_WARNING_TITLE not in again and "từ 7 ngày trở lên vẫn chưa kịp" in again


def test_vietnamese_words_are_never_a_medicine_name_alone():
    for item in ALL:
        assert all(term.isascii() or " " in term for term in _medicine_terms(item))


def test_asking_for_the_blocked_medicine_warns_again():
    assert PHI_WARNING_TITLE in run("Bạn không nên phun Antracol 70WP.", query="phun Antracol được không")


def test_warned_only_counts_for_the_same_harvest_day():
    history = [{"role": "assistant", "content": run("Phun Abamectin.", warned=False)}]
    assert already_warned(history, 7)
    assert not already_warned(history, 5) and not already_warned([], 7)


def test_intro_without_items_is_dropped_but_headings_stay():
    out = run("Lưu ý chung.\n\nTrong lúc này:\n- Phun Abamectin.\n\nBiện pháp canh tác:\nTỉa lá bệnh.")
    assert "Trong lúc này:" not in out and "Biện pháp canh tác:\nTỉa lá bệnh." in out


def test_equal_days_says_more_is_needed():
    assert "(phải còn hơn 7 ngày)" in run("Phun Abamectin.", warned=False)
