"""Mốc ngày theo giờ Việt Nam đưa vào ngữ cảnh, để Lavi không tự đoán "hôm nay", "ngày mai" là ngày nào."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Optional

VN_TZ = timezone(timedelta(hours=7))
_WEEKDAYS = ("Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ nhật")


def today_vn() -> date:
    return datetime.now(VN_TZ).date()


def build_date_context(today: Optional[date] = None) -> str:
    """Hôm nay kèm 14 ngày tới (có thứ), đủ để tra "thứ hai tuần sau" mà không phải tự tính."""
    base = today or today_vn()
    upcoming = [base + timedelta(days=i) for i in range(1, 15)]
    table = "; ".join(f"{_WEEKDAYS[d.weekday()]} {d.isoformat()}" for d in upcoming)
    return (
        f"- Hôm nay (giờ Việt Nam): {_WEEKDAYS[base.weekday()]}, {base.isoformat()}. "
        "Mọi ngày tương đối (ngày mai, tuần sau, còn N ngày) phải tính từ ngày này; không đặt lịch vào ngày đã qua.\n"
        f"- 14 ngày tới: {table}."
    )


def _fold(text: str) -> str:
    import unicodedata

    t = unicodedata.normalize("NFD", text or "")
    t = "".join(ch for ch in t if unicodedata.category(ch) != "Mn")
    return t.replace("đ", "d").replace("Đ", "D").lower()


_START_PREFIX = r"(?:bat dau|khoi dau|tu)\s+(?:tu\s+)?(?:ngay\s+)?"


def extract_start_date_from_text(text: str, today: Optional[date] = None) -> Optional[date]:
    """
    Lỗi 19: ngày bắt đầu người dùng nói rõ ("bắt đầu từ ngày mai", "từ ngày kia", "từ 20/12").
    Chỉ nhận khi đi sau "bắt đầu" / "từ", để câu như "ngày mai có mưa không" không bị hiểu nhầm. Không thấy thì None.
    """
    import re

    base = today or today_vn()
    t = _fold(text)
    if re.search(_START_PREFIX + r"mai\b", t):
        return base + timedelta(days=1)
    if re.search(_START_PREFIX + r"(?:kia|mot)\b", t):
        return base + timedelta(days=2)
    m = re.search(_START_PREFIX + r"(\d{1,2})\s*[/-]\s*(\d{1,2})(?:\s*[/-]\s*(\d{4}))?", t)
    if m:
        day, month = int(m.group(1)), int(m.group(2))
        year = int(m.group(3)) if m.group(3) else base.year
        try:
            found = date(year, month, day)
        except ValueError:
            return None
        if not m.group(3) and found < base:
            try:
                found = date(base.year + 1, month, day)
            except ValueError:
                return None
        return found
    return None
