"""
Đọc số ngày tới kỳ thu hoạch từ câu chat. Kết quả dùng để chặn thuốc theo thời gian cách ly (PHI),
nên khi có nhiều cách hiểu thì lấy số nhỏ nhất, và ngày không chắc chắn thì bỏ qua (coi như chưa rõ).
"""

from __future__ import annotations

import re
from datetime import date
from typing import List, Optional

from app.agent.vn_dates import today_vn

# "cắt tỉa lá", "cắt cành"... là việc chăm sóc, không phải thu hoạch
_PRUNING = r"(?!\s+(?:tỉa|bỏ|lá|cành|ngọn|chồi|nhánh|cỏ|giảm|nước)(?!\w))"
HARVEST_WORDS = rf"thu hoạch|thu hoach|thu trái|(?:hái|cắt){_PRUNING}"

_NUMBER_WORDS = {
    "một": 1, "hai": 2, "ba": 3, "bốn": 4, "năm": 5,
    "sáu": 6, "bảy": 7, "tám": 8, "chín": 9, "mười": 10
}
_RELATIVE_DAYS = {
    "hôm nay": 0, "bữa nay": 0, "ngày mai": 1, "mai": 1, "ngày kia": 2,
    "ngày mốt": 2, "mốt": 2, "tuần sau": 7, "tuần tới": 7
}
_NUMBER = r"\d+|" + "|".join(_NUMBER_WORDS)
_GAP = r"[^.,;!?\n]{0,20}?"
_RELATIVE = "|".join(sorted(_RELATIVE_DAYS, key=len, reverse=True))
_HARVEST = rf"(?<!\w)(?:{HARVEST_WORDS})(?!\w)"
_COUNT_PATTERNS = [
    re.compile(rf"(?<!\w)({_NUMBER})\s*(ngày|ngay|tuần|tuan)(?!\w){_GAP}{_HARVEST}", re.IGNORECASE),
    re.compile(rf"{_HARVEST}{_GAP}(?<!\w)({_NUMBER})\s*(ngày|ngay|tuần|tuan)(?!\w)", re.IGNORECASE),
]
_RELATIVE_PATTERNS = [
    re.compile(rf"(?<!\w)({_RELATIVE})(?!\w){_GAP}{_HARVEST}", re.IGNORECASE),
    re.compile(rf"{_HARVEST}{_GAP}(?<!\w)({_RELATIVE})(?!\w)", re.IGNORECASE),
]

_DATE = (
    r"(?<![\w/.-])(?:(?P<iso_y>\d{4})-(?P<iso_m>\d{1,2})-(?P<iso_d>\d{1,2})"
    r"|(?P<d>\d{1,2})(?:\s*[/-]\s*|\s+tháng\s+)(?P<m>\d{1,2})(?:(?:\s*[/-]\s*|\s+năm\s+)(?P<y>\d{4}))?)(?![\w/-])"
)
# Chỉ cho phép từ đệm giữa "thu hoạch" và ngày: "thu hoạch xong phun ngày 20/01" không phải ngày thu hoạch
_FILLER = r"(?:\s|:|(?<!\w)(?:dự kiến|vào|ngày|hôm|khoảng|tầm|là|sẽ|thứ hai|thứ ba|thứ tư|thứ năm|thứ sáu|thứ bảy|chủ nhật)(?!\w))*"
_DATE_AFTER = re.compile(rf"(?P<harvest>{_HARVEST}){_FILLER}{_DATE}", re.IGNORECASE)
_DATE_BEFORE = re.compile(rf"{_DATE}{_FILLER}(?P<harvest>{_HARVEST})", re.IGNORECASE)
# Ngày không ghi năm mà rơi quá xa thì nhiều khả năng là ngày đã qua, không phải năm sau
_MAX_DAYS_WITHOUT_YEAR = 180


def _days_until(match: "re.Match[str]", today: date) -> Optional[int]:
    g = match.groupdict()
    try:
        if g["iso_y"]:
            target = date(int(g["iso_y"]), int(g["iso_m"]), int(g["iso_d"]))
        elif g["y"]:
            target = date(int(g["y"]), int(g["m"]), int(g["d"]))
        else:
            target = date(today.year, int(g["m"]), int(g["d"]))
            if target < today:
                target = target.replace(year=today.year + 1)
            if (target - today).days > _MAX_DAYS_WITHOUT_YEAR:
                return None
    except ValueError:
        return None
    return (target - today).days if target >= today else None


def extract_harvest_days_from_text(text: str, today: Optional[date] = None) -> Optional[int]:
    """
    Hiểu "2 ngày nữa thu hoạch", "thu hoạch sau hai ngày", "ngày mai hái" và "thu hoạch ngày 20/01/2027".
    Có nhiều giá trị thì lấy giá trị nhỏ nhất (bảo thủ).
    """
    base = today or today_vn()
    candidates: List[int] = []

    pattern = _DATE_AFTER if _DATE_AFTER.search(text) else _DATE_BEFORE
    for match in pattern.finditer(text):
        days = _days_until(match, base)
        if days is not None:
            candidates.append(days)
    # Bỏ ngày đã đọc, để "thu hoạch 20/01/2027 ngày mai làm cỏ" không bị hiểu là mai thu hoạch
    text = pattern.sub(lambda m: f"{m.group('harvest')}.", text)

    for pattern in _COUNT_PATTERNS:
        for number, unit in pattern.findall(text):
            value = int(number) if number.isdigit() else _NUMBER_WORDS[number.lower()]
            candidates.append(value * 7 if unit.lower() in ("tuần", "tuan") else value)
    for pattern in _RELATIVE_PATTERNS:
        candidates.extend(_RELATIVE_DAYS[word.lower()] for word in pattern.findall(text))
    return min(candidates) if candidates else None
