"""23/12: nguồn dưới câu trả lời phải khớp câu trả lời, đoạn trích phải là đoạn được dùng."""
from app.agent.citation_fit import fit_citations
from app.agent.disease_mentions import with_app_name

SCORCH = {
    "source_id": "s1", "source_title": "Bệnh đốm cháy lá dâu tây",
    "full_text": "Triệu chứng nhận diện đặc trưng bao gồm các đốm màu tía sậm bất định rải rác trên mặt lá, lớn dần trông giống như "
                 "giọt nhựa hắc ín (các ổ quả đen - acervuli), lá chuyển sang màu nâu, khô và quăn mép tạo vẻ ngoài bị cháy.",
}
LONG = {
    "source_id": "s2", "source_title": "Bệnh gỉ sắt",
    "full_text": "### Triệu chứng bệnh gỉ sắt\nVết bệnh là những ổ nổi màu nâu đỏ nằm rải rác ở cả hai mặt lá, sờ vào thấy bột dính tay. "
                 "Lá bị nặng thì vàng rồi khô dần từ chóp xuống.\nNguyên nhân gây bệnh là nấm Puccinia sorghi. Nấm phát triển mạnh "
                 "khi trời mát, ẩm độ cao và sương đọng lâu trên lá.",
}


def test_vietgap_question_shows_no_disease_source():
    answer = ("VietGAP là bộ tiêu chuẩn sản xuất an toàn. Quản lý chặt việc sử dụng phân bón, thuốc bảo vệ thực vật. "
              "Bạn đã xem thẻ kế hoạch chăm sóc dâu tây chưa?")
    assert fit_citations([SCORCH], "chuẩn VietGap là j à", answer) == []


def test_greeting_shows_no_source():
    assert fit_citations([SCORCH], "oe oe đây là đâu", "Chào bạn, Lavi là trợ lý cây trồng. Vườn đang theo dõi bệnh.") == []


def test_source_used_by_the_answer_stays():
    answer = "Bệnh đốm cháy lá dâu tây do nấm, có đốm tía sậm trên lá, sau đó chuyển sang màu nâu, khô và quăn mép giống như bị cháy."
    assert [c["source_id"] for c in fit_citations([SCORCH], "bệnh này nguyên nhân do đâu", answer)] == ["s1"]


def test_excerpt_is_the_passage_that_answers_the_question():
    answer = "Bệnh gỉ sắt do nấm Puccinia sorghi gây ra, phát triển mạnh khi trời mát, ẩm độ cao."
    shown = fit_citations([LONG], "nguyên nhân gây bệnh gỉ sắt là gì", answer)[0]
    assert shown["excerpt"].startswith("Nguyên nhân gây bệnh là nấm Puccinia sorghi")
    assert "#" not in shown["excerpt"] and shown["excerpt"] in LONG["full_text"]
    assert "excerpt" not in LONG  # không sửa bản gốc


def test_long_sentence_is_cut_at_a_word():
    text = "đốm nâu trên lá cà chua " * 20
    shown = fit_citations([{"source_id": "x", "full_text": text}], "lá bị đốm nâu", "đốm nâu trên lá cà chua")[0]["excerpt"]
    assert shown.endswith("...") and len(shown) <= 223


def test_one_disease_is_not_shown_under_two_unrelated_names():
    code = "Corn_(maize)___Northern_Leaf_Blight"
    assert with_app_name("Có khả năng là bệnh đốm lá lớn. Bệnh đốm lá lớn do nấm.", code) == (
        "Có khả năng là bệnh cháy lá lớn (còn gọi là đốm lá lớn). Bệnh đốm lá lớn do nấm.")
    assert with_app_name("Bệnh cháy lá lớn, hay đốm lá lớn.", code) == "Bệnh cháy lá lớn, hay đốm lá lớn."
    assert with_app_name("Bệnh đốm lá lớn.", "Tomato___Late_blight") == "Bệnh đốm lá lớn."


def test_english_source_is_kept_for_a_plant_question():
    """Chấm lại 23/12: sổ tay tiếng Anh, Lavi trả lời tiếng Việt nên không trùng chữ nào, nguồn bị bỏ hết."""
    english = {
        "source_id": "en",
        "full_text": "## Symptoms and Signs: New infections occur only on succulent young leaves and start as small, white, powdery "
        "lesions on the lower leaf surface. Lesions expand into larger patches.",
    }
    answer = "Bệnh phấn trắng bắt đầu từ lá non, là các đốm nhỏ màu trắng như phấn ở mặt dưới lá."
    kept = fit_citations([english], "Bệnh phấn trắng trên cây anh đào bắt đầu ở đâu trên lá?", answer)
    assert [c["source_id"] for c in kept] == ["en"]
    assert kept[0]["excerpt"].startswith("Symptoms and Signs") and len(kept[0]["excerpt"]) <= 223
    assert fit_citations([english], "chuẩn VietGAP là gì", "VietGAP là quy trình trồng trọt an toàn.") == []


def test_vietnamese_source_not_used_is_still_dropped_next_to_an_english_one():
    vietnamese = {"source_id": "vi", "full_text": "Bón vôi trước khi trồng khoai tây và lên luống cao để thoát nước tốt."}
    english = {"source_id": "en", "full_text": "Black rot overwinters on infected fruit clusters. Remove mummified fruit."}
    kept = fit_citations([vietnamese, english], "Nho bị thối đen thì dọn vườn thế nào?", "Thu gom quả khô còn sót trên giàn nho.")
    assert [c["source_id"] for c in kept] == ["en"]
