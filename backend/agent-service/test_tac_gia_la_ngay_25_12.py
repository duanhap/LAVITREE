"""Trên web thật có 4 nguồn ghi "(Tác giả: June 23, 2026)": AI lấy ngày đăng làm tên tác giả."""
import pytest

from app.rag.pipeline import _filter_metadata


@pytest.mark.parametrize("author", ["June 23, 2026", "23/06/2026", "Ngày 23 tháng 6 năm 2026", "Dec. 5, 2025", "2026"])
def test_ngay_thang_khong_phai_tac_gia(author):
    meta = _filter_metadata({"organization": "UMN Extension", "author": author})
    assert meta.organization == "UMN Extension"


@pytest.mark.parametrize("author", ["Madeline Wimmer", "Nguyễn Văn Năm", "April May", "June Smith, 2026", "Nhóm 4T"])
def test_ten_nguoi_van_giu(author):
    meta = _filter_metadata({"organization": "UMN Extension", "author": author})
    assert meta.organization == f"UMN Extension (Tác giả: {author})"
