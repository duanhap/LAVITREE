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
