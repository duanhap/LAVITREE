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


# --- Lỗi 84: hỏi một thuốc thì chỉ nói thuốc đó ---
CHAMPION = med("Thuốc trừ bệnh Champion® 77WP (Copper Hydroxide 77% w/w)", "Copper Hydroxide (Đồng hydroxit) 77% w/w")
COC = med("Thuốc trừ bệnh COC 85WP (Curenox OC 85WP – Copper Oxychloride 85% w/w)", "Copper Oxychloride (Đồng oxyclorua) 85% w/w")
BORDEAUX = med("Thuốc trừ bệnh Bordeaux M 25WP (Copper Sulfate + Vôi)", "Bordeaux Mixture (Copper Sulfate + Vôi, chứa Đồng nguyên chất)")
RIDOMIL = med("Thuốc trừ bệnh Ridomil Gold 68WG", "Metalaxyl-M (Mefenoxam) 40g/kg + Mancozeb 640g/kg", phi=14)
DITHANE = med("Thuốc trừ bệnh Dithane M-45 80WP", "Mancozeb 800 g/kg")
STORE = [NANO, GIAP, CHAMPION, COC, BORDEAUX, RIDOMIL, DITHANE]


def ask(query, answer="Bạn tỉa lá bệnh.", days=7):
    return post_filter_response(
        answer, days, had_phi_violation=True, blocked_medicines=STORE, allowed_medicines=[], user_query=query, name_excluded=True,
    )


@pytest.mark.parametrize("query, wanted", [
    ("phun Nano Đồng Eco Copper được không", ["Nano Đồng"]),
    ("phun Nano Đồng được không", ["Nano Đồng"]),
    ("Eco Copper dùng được không", ["Nano Đồng"]),
    ("Giáp Đồng dùng được không", ["Giáp Đồng"]),
    ("Champion gốc đồng phun được không", ["Champion"]),
    ("Champion 77WP phun cho vườn được không", ["Champion"]),
    ("Curenox dùng được không", ["COC 85WP"]),
    ("Ridomil Gold dùng được không", ["Ridomil"]),
    ("Dithane M-45 mancozeb phun được không", ["Dithane"]),
    ("Champion với Ridomil thuốc nào dùng được", ["Champion", "Ridomil"]),
])
def test_only_the_asked_medicine_is_answered(query, wanted):
    direct = ask(query).split("Bạn tỉa lá bệnh.")[0]
    marks = ["Nano Đồng", "Giáp Đồng", "Champion", "COC 85WP", "Bordeaux", "Ridomil", "Dithane"]
    assert [m for m in marks if m in direct] == wanted
    assert direct.count("Không nên dùng") == len(wanted)


@pytest.mark.parametrize("query, label, days", [
    ("thuốc gốc đồng phun cho vườn được không", "thuốc gốc đồng (5 loại trong kho)", "cách ly 7 ngày"),
    ("copper dùng được không", "", "cách ly 7 ngày"),
    ("mancozeb dùng được không", "thuốc có hoạt chất mancozeb (2 loại trong kho)", "cách ly từ 7 đến 14 ngày"),
])
def test_asking_an_ingredient_gives_one_line(query, label, days):
    direct = ask(query).split("Bạn tỉa lá bệnh.")[0]
    assert label in direct and days in direct and direct.count("Không nên dùng") == 1


def test_box_names_only_the_medicine_in_the_removed_sentence():
    box = ask("chữa sao", "Tỉa lá bệnh.\nPhun Champion 77WP gốc đồng.").split(PHI_WARNING_TITLE)[1]
    assert box.count("Không kịp:") == 1 and "Champion" in box
    assert "Champion" not in ask("chữa sao", "Phun Champion 77WP gốc đồng.").split(PHI_WARNING_TITLE)[0]


# --- Lỗi 85: số ngày cách ly viết sẵn không được thấp hơn kho ---
@pytest.mark.parametrize("text", ["Phun Ridomil Gold cho cây.", "Phun Metalaxyl cho cây."])
@pytest.mark.parametrize("days, blocked", [(10, True), (14, True), (15, False)])
def test_ridomil_needs_fourteen_days_even_without_store_data(text, days, blocked):
    out = post_filter_response(text, days, user_query="phun thuốc gì")
    assert (PHI_WARNING_TITLE in out) is blocked


def test_offline_cache_matches_the_store_for_ridomil():
    import json
    from pathlib import Path
    import app.agent.resilience as resilience
    raw = json.loads((Path(resilience.__file__).parent / "offline_ipm_cache.json").read_text(encoding="utf-8"))
    found = [m["phi_days"] for d in raw.values() if isinstance(d, dict) for m in d.get("chemical_measures") or [] if "Ridomil" in m["product_name"]]
    assert found and set(found) == {14}


# --- Lỗi 86: hỏi đích danh thuốc không kịp ngày hái thì ô đỏ luôn hiện, dù AI không nhắc lại tên thuốc ---
@pytest.mark.parametrize("query, name", [
    ("phun Score 250EC được không", "Score"), ("dùng Ridomil được không", "Ridomil"), ("Mancozeb xịt được không", "Mancozeb"),
])
@pytest.mark.parametrize("warned", [False, True])
def test_box_shows_even_when_the_answer_does_not_repeat_the_name(query, name, warned):
    out = post_filter_response("Bạn tỉa lá bệnh và thu gom tiêu hủy.", 3, user_query=query, name_excluded=True, warned_before=warned)
    direct, box = out.split(PHI_WARNING_TITLE)
    assert name in direct and "Bạn tỉa lá bệnh" in direct
    assert box.count("Không kịp:") == 1 and name in box


@pytest.mark.parametrize("query, days", [
    ("phun Score được không", 30), ("phun Score được không", None), ("lá bị đốm là bệnh gì", 3), ("dùng Trichoderma được không", 3),
])
def test_no_box_when_the_asked_medicine_is_not_too_late(query, days):
    assert PHI_WARNING_TITLE not in post_filter_response("Bạn tỉa lá bệnh.", days, user_query=query, name_excluded=True)


def test_banned_question_keeps_only_the_banned_warning():
    out = post_filter_response("Bạn tỉa lá bệnh.", 3, user_query="phun Paraquat được không", name_excluded=True)
    assert PHI_WARNING_TITLE not in out and "cấm" in out
