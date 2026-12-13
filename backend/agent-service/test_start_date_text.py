"""Lỗi 19: "bắt đầu từ ngày mai" phải thành ngày mai, câu hỏi thường về "ngày mai" thì không."""
from datetime import date

from app.agent.vn_dates import extract_start_date_from_text

TODAY = date(2026, 12, 13)


def test_bat_dau_tu_ngay_mai():
    assert extract_start_date_from_text("Lập lịch phun Antracol cho vườn cà chua, bắt đầu từ ngày mai", TODAY) == date(2026, 12, 14)
    assert extract_start_date_from_text("phun tu mai nhe", TODAY) == date(2026, 12, 14)


def test_ngay_kia_va_ngay_cu_the():
    assert extract_start_date_from_text("bắt đầu ngày kia", TODAY) == date(2026, 12, 15)
    assert extract_start_date_from_text("lên lịch từ 20/12", TODAY) == date(2026, 12, 20)
    assert extract_start_date_from_text("bắt đầu từ ngày 05/01", TODAY) == date(2027, 1, 5)
    assert extract_start_date_from_text("từ 05/01/2027", TODAY) == date(2027, 1, 5)


def test_khong_hieu_nham():
    assert extract_start_date_from_text("Ngày mai có mưa không?", TODAY) is None
    assert extract_start_date_from_text("Lập lịch phun Ridomil cho kế hoạch", TODAY) is None
    assert extract_start_date_from_text("bắt đầu từ 31/02", TODAY) is None
