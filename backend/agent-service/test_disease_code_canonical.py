"""loi-code/26 (18/12/2026): mã bệnh Gemini đoán gần đúng phải về mã chuẩn của danh mục."""

from unittest.mock import MagicMock, patch

import pytest

from app.rag.disease_codes import canonical_disease_code
from app.rag.pipeline import ALL_38_MODEL_CLASSES as CODES


@pytest.mark.parametrize("guess,expected", [
    ("Citrus___Huanglongbing", "Orange___Haunglongbing_(Citrus_greening)"),
    ("Orange___Huanglongbing", "Orange___Haunglongbing_(Citrus_greening)"),
    ("Citrus___Greening", "Orange___Haunglongbing_(Citrus_greening)"),
    ("Huanglongbing", "Orange___Haunglongbing_(Citrus_greening)"),
    ("tomato___late_blight", "Tomato___Late_blight"),
    ("Corn___Common_rust", "Corn_(maize)___Common_rust_"),
    ("Pepper___Bacterial_spot", "Pepper,_bell___Bacterial_spot"),
    ("Grape___Black_Measles", "Grape___Esca_(Black_Measles)"),
    ("Tomato___Late_blight", "Tomato___Late_blight"),
])
def test_doi_ve_ma_chuan(guess, expected):
    assert canonical_disease_code(guess, CODES) == expected


@pytest.mark.parametrize("guess", [
    "Rice___Blast",          # lúa không có trong danh mục
    "Tomato___Blight",       # mơ hồ: Late hay Early
    "Tomato___Powdery_mildew",  # cà chua không có bệnh này
    "Orange___Canker",
])
def test_giu_nguyen_khi_khong_chac(guess):
    assert canonical_disease_code(guess, CODES) == guess


def test_rong_giu_nguyen():
    assert canonical_disease_code("", CODES) == ""
    assert canonical_disease_code(None, CODES) is None


def test_cong_cu_tra_so_tay_dung_ma_chuan():
    from app.mcp import tools
    rag = MagicMock()
    rag.lookup_disease_knowledge.return_value = MagicMock(
        top_chunks=[], disease_code="Orange___Haunglongbing_(Citrus_greening)", disease_name="Vàng lá gân xanh")
    client = MagicMock()
    client.fetch_symptom_images.return_value = []
    with patch.object(tools, "get_rag_pipeline", return_value=rag), \
         patch.object(tools, "CoreApiClient", return_value=client):
        tools.lookup_disease_knowledge("Citrus___Huanglongbing", "cách chữa")
    assert rag.lookup_disease_knowledge.call_args.kwargs["disease_code"] == "Orange___Haunglongbing_(Citrus_greening)"
    client.fetch_symptom_images.assert_called_with("Orange___Haunglongbing_(Citrus_greening)")
