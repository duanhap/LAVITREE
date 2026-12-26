"""
Đọc số ngày tới kỳ thu hoạch từ câu chat. Kết quả dùng để chặn thuốc theo thời gian cách ly (PHI),
nên khi có nhiều cách hiểu thì lấy số nhỏ nhất, và ngày không chắc chắn thì bỏ qua (coi như chưa rõ).
"""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import List, Optional

from app.agent.vn_dates import today_vn

# "cắt tỉa lá", "cắt cành"... là việc chăm sóc, không phải thu hoạch
_PRUNING = r"(?!\s+(?:tỉa|bỏ|lá|cành|ngọn|chồi|nhánh|cỏ|giảm|nước)(?!\w))"
# "20 ngày nữa tôi đào củ" (khoai tây) cũng là ngày thu hoạch
_DIG_UP = r"(?:(?:đào|nhổ|dỡ)\s+(?:củ|khoai)|dao\s+(?:cu|khoai))"
HARVEST_WORDS = rf"{_DIG_UP}|thu hoạch|thu hoach|thu trái|thu trai|(?:hái|cắt){_PRUNING}"
# B2: "hai" không dấu vừa là "hái" vừa là số 2, nên chỉ coi là "hái" khi đứng ngay sau "mới / nữa / thì / sẽ / được"
_HAI_UNACCENTED = r"(?:(?<=moi )|(?<=mới )|(?<=nua )|(?<=nữa )|(?<=thi )|(?<=thì )|(?<=se )|(?<=sẽ )|(?<=duoc )|(?<=được ))hai"
# UAT 20/12 lỗi 3: "3 ngay nua toi hai roi" (tôi hái rồi), "mai hai roi". Sau "toi" mà đi kèm đơn vị đếm ("toi hai ngay") là số 2
_HAI_SUBJECT = (
    r"(?:(?<=toi )|(?<=minh )|(?<=em )|(?<=nha )|(?<=la ))hai"
    r"(?!\s+(?:ngay|tuan|thang|nam|lan|cay|vuon|lo|loai|vu|sao|ba|muoi|tram|dua|vo|ben|mat|goc|canh|thuoc|ngày|tuần|tháng|lần|cây))"
    r"|hai(?=\s+roi(?!\w))"
)

_NUMBER_WORDS = {
    "một": 1, "hai": 2, "ba": 3, "bốn": 4, "năm": 5,
    "sáu": 6, "bảy": 7, "tám": 8, "chín": 9, "mười": 10,
    "mười lăm": 15, "hai mươi": 20, "ba mươi": 30,
    # không dấu (B2). Không có "mot" đơn lẻ trong _RELATIVE_DAYS để "mot thang" không bị hiểu là "mốt"
    "mot": 1, "bon": 4, "nam": 5, "sau": 6, "bay": 7, "tam": 8, "chin": 9, "muoi": 10,
    "muoi lam": 15, "hai muoi": 20, "ba muoi": 30,
}
_RELATIVE_DAYS = {
    "hôm nay": 0, "bữa nay": 0, "ngày mai": 1, "mai": 1, "ngày kia": 2,
    "ngày mốt": 2, "mốt": 2, "tuần sau": 7, "tuần tới": 7,
    "nửa tháng": 15, "tháng rưỡi": 45, "nửa tuần": 3,
    "hom nay": 0, "ngay mai": 1, "ngay kia": 2, "ngay mot": 2, "tuan sau": 7, "tuan toi": 7,
    "nua thang": 15, "thang ruoi": 45, "nua tuan": 3,
}
_UNIT_DAYS = {"ngày": 1, "ngay": 1, "tuần": 7, "tuan": 7, "tháng": 30, "thang": 30}
_NUMBER = r"\d+|" + "|".join(sorted(_NUMBER_WORDS, key=len, reverse=True))
_UNIT = "|".join(_UNIT_DAYS)
_HALF = r"(?:\s+(rưỡi|ruoi))?"
_GAP = r"[^.,;!?\n]{0,20}?"
_RELATIVE = "|".join(sorted(_RELATIVE_DAYS, key=len, reverse=True))
_HARVEST = rf"(?<!\w)(?:{HARVEST_WORDS}|{_HAI_UNACCENTED}|{_HAI_SUBJECT})(?!\w)"
_SAYS_HARVEST = re.compile(_HARVEST, re.IGNORECASE)
_COUNT_PATTERNS = [
    re.compile(rf"(?<!\w)({_NUMBER})\s*({_UNIT})(?!\w){_HALF}{_GAP}{_HARVEST}", re.IGNORECASE),
    re.compile(rf"{_HARVEST}{_GAP}(?<!\w)({_NUMBER})\s*({_UNIT})(?!\w){_HALF}", re.IGNORECASE),
]
# "cuối tháng", "đầu tháng sau"...: tính theo lịch từ hôm nay, lấy ngày sớm nhất của khoảng (bảo thủ)
_MONTH_PHRASES = {
    "cuối tháng sau": "end_next", "cuối tháng tới": "end_next", "cuoi thang sau": "end_next", "cuoi thang toi": "end_next",
    "cuối tháng này": "end_this", "cuối tháng": "end_this", "cuoi thang nay": "end_this", "cuoi thang": "end_this",
    "đầu tháng sau": "start_next", "đầu tháng tới": "start_next", "dau thang sau": "start_next", "dau thang toi": "start_next",
    "giữa tháng sau": "mid_next", "giữa tháng tới": "mid_next", "giua thang sau": "mid_next", "giua thang toi": "mid_next",
}
_MONTH = "|".join(sorted(_MONTH_PHRASES, key=len, reverse=True))
_MONTH_PATTERNS = [
    re.compile(rf"(?<!\w)({_MONTH})(?!\w){_GAP}{_HARVEST}", re.IGNORECASE),
    re.compile(rf"{_HARVEST}{_GAP}(?<!\w)({_MONTH})(?!\w)", re.IGNORECASE),
]
_RELATIVE_PATTERNS = [
    re.compile(rf"(?<!\w)({_RELATIVE})(?!\w){_GAP}{_HARVEST}", re.IGNORECASE),
    re.compile(rf"{_HARVEST}{_GAP}(?<!\w)({_RELATIVE})(?!\w)", re.IGNORECASE),
]

_DATE = (
    r"(?<![\w/.-])(?:(?P<iso_y>\d{4})-(?P<iso_m>\d{1,2})-(?P<iso_d>\d{1,2})"
    r"|(?P<d>\d{1,2})(?:\s*[/-]\s*|\s+(?:tháng|thang)\s+)(?P<m>\d{1,2})(?:(?:\s*[/-]\s*|\s+(?:năm|nam)\s+)(?P<y>\d{4}))?)(?![\w/-])"
)
# Chỉ cho phép từ đệm giữa "thu hoạch" và ngày: "thu hoạch xong phun ngày 20/01" không phải ngày thu hoạch
_FILLER = (
    r"(?:\s|:|(?<!\w)(?:dự kiến|vào|ngày|hôm|khoảng|tầm|là|sẽ|thứ hai|thứ ba|thứ tư|thứ năm|thứ sáu|thứ bảy|chủ nhật"
    r"|mới|thì|moi|thi|du kien|vao|ngay|khoang|tam|la|se)(?!\w))*"
)
# UAT 20/12: "ngay 15/2/2027 hai" (không dấu). "hai" đứng sát một ngày cụ thể là "hái", trừ khi sau nó là thứ để đếm ("15/2 hai lô")
_HAI_NEXT_TO_DATE = (
    r"(?<!\w)hai(?!\w)"
    r"(?!\s+(?:tuan|thang|nam|lan|cay|vuon|lo|loai|vu|sao|muoi|tram|dua|vo|ben|mat|goc|canh|thuoc|nguoi|luong|lit|kg|bao|goi|chai"
    r"|tuần|tháng|năm|lần|cây|vườn|lô|loại|vụ|người|luống|lít|gói|bên))"
)
_DATE_AFTER = re.compile(rf"(?P<harvest>{_HARVEST}|{_HAI_NEXT_TO_DATE}){_FILLER}{_DATE}", re.IGNORECASE)
_DATE_BEFORE = re.compile(rf"{_DATE}{_FILLER}(?P<harvest>{_HARVEST}|{_HAI_NEXT_TO_DATE}(?!\s+ngay))", re.IGNORECASE)
# "Tháng 2 mới hái": chỉ biết tháng. "15 tháng 2" là ngày cụ thể, "2 tháng" là đếm
_NAMED_MONTH = r"(?<!\w)(?<!\d )(?:tháng|thang)\s+(?P<named>1[0-2]|[1-9])(?!\d)(?:\s*(?:/|năm|nam)\s*(?P<named_y>\d{4}))?(?![\w/])"
_NAMED_MONTH_PATTERNS = [
    re.compile(rf"{_NAMED_MONTH}{_FILLER}{_HARVEST}", re.IGNORECASE),
    re.compile(rf"{_HARVEST}{_FILLER}{_NAMED_MONTH}", re.IGNORECASE),
]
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


def named_harvest_month(text: str, today: Optional[date] = None) -> Optional[date]:
    """
    Người dùng chỉ nói tháng hái ("tháng 2 mới hái"): trả về ngày sớm nhất còn lại của tháng đó, None nếu không phải.
    Ngày này chỉ là tạm tính (bảo thủ), phải nói rõ và hỏi lại ngày.
    """
    base = today or today_vn()
    for pattern in _NAMED_MONTH_PATTERNS:
        match = pattern.search(text or "")
        if not match:
            continue
        month = int(match.group("named"))
        year = int(match.group("named_y") or (base.year if month >= base.month else base.year + 1))
        first = date(year, month, 1)
        if (year, month) < (base.year, base.month):
            return None
        if not match.group("named_y") and (first - base).days > _MAX_DAYS_WITHOUT_YEAR:
            return None
        return max(first, base)
    return None


# Mùng 1 Tết theo dương lịch
_TET_DATES = (date(2027, 2, 6), date(2028, 1, 26), date(2029, 2, 13))
_TET_HARVEST = re.compile(
    rf"(?<!\w)(?:tết|tet)(?!\w)[^.,;!?\n]{{0,15}}?(?:{_HARVEST}|(?<!\w)(?:bán|ban)(?!\w))"
    rf"|{_HARVEST}[^.,;!?\n]{{0,15}}?(?<!\w)(?:tết|tet)(?!\w)",
    re.IGNORECASE,
)
# Hàng Tết thường hái trước Tết: tính sớm một tuần để thời gian cách ly không bị thiếu
TET_LEAD_DAYS = 7


_HARVEST_UNKNOWN = re.compile(
    r"(?<!\w)(?:chưa|không|chua|khong|ko|k) (?:biết|rõ|chắc|biet|ro|chac)(?: (?!trước|truoc)\w+){0,4}? (?:hái|thu hoạch|thu hoach|hai(?! (?:loai|thuoc|cay|benh|cach|vuon|lo)))(?!\w)"
    r"|(?<!\w)(?:hái|thu hoạch|thu hoach|hai)(?: \w+){0,3}? (?:chưa|không|chua|khong|ko|k) (?:biết|rõ|chắc|biet|ro|chac)(?!\w)"
    r"|(?:^|[.,;] ?)(?:chưa|không|chua|khong|ko|k) (?:biết|biet)(?: (?:nữa|nua|ạ|a|nhé|nhe))?(?= ?(?:[.,;!]|$))"
)


def harvest_is_unknown(text: str) -> bool:
    """Người dùng nói chưa biết ngày hái: số ngày còn nhớ hoặc web gửi kèm không dùng được nữa."""
    return bool(_HARVEST_UNKNOWN.search((text or "").lower().strip())) and extract_harvest_days_from_text(text) is None


def tet_harvest_date(text: str, today: Optional[date] = None) -> Optional[date]:
    """"Tết mới hái" -> một tuần trước mùng 1 (ngày tạm tính, phải nói rõ). "Sau Tết hái" cũng lấy ngày này cho an toàn."""
    base = today or today_vn()
    if not _TET_HARVEST.search(text or ""):
        return None
    first = next((d for d in _TET_DATES if d >= base), None)
    return max(first - timedelta(days=TET_LEAD_DAYS), base) if first else None


def _month_phrase_days(kind: str, today: date) -> int:
    first_next = date(today.year + (today.month == 12), today.month % 12 + 1, 1)
    if kind == "end_this":
        # "cuối tháng": 10 ngày cuối của tháng; lấy ngày đầu của khoảng đó, đã vào khoảng thì coi như ngay bây giờ
        target = first_next - timedelta(days=10)
    elif kind == "start_next":
        target = first_next
    elif kind == "mid_next":
        target = first_next + timedelta(days=10)
    else:
        first_after = date(first_next.year + (first_next.month == 12), first_next.month % 12 + 1, 1)
        target = first_after - timedelta(days=10)
    return max(0, (target - today).days)


def extract_harvest_days_from_text(text: str, today: Optional[date] = None) -> Optional[int]:
    """
    Hiểu "2 ngày nữa thu hoạch", "thu hoạch sau hai ngày", "ngày mai hái", "thu hoạch ngày 20/01/2027",
    và (B2) "1 tháng nữa mới hái", "nửa tháng", "tháng rưỡi", "1 tuần rưỡi", câu không dấu ("mot thang nua moi hai"),
    "cuối tháng", "đầu tháng sau". Có nhiều giá trị thì lấy giá trị nhỏ nhất (bảo thủ).
    """
    base = today or today_vn()
    text = text or ""
    candidates: List[int] = []

    pattern = _DATE_AFTER if _DATE_AFTER.search(text) else _DATE_BEFORE
    for match in pattern.finditer(text):
        days = _days_until(match, base)
        if days is not None:
            candidates.append(days)
    # Bỏ ngày đã đọc, để "thu hoạch 20/01/2027 ngày mai làm cỏ" không bị hiểu là mai thu hoạch
    text = pattern.sub(lambda m: f"{m.group('harvest')}.", text)

    tet = tet_harvest_date(text, base)
    if tet is not None:
        candidates.append((tet - base).days)

    named_month = named_harvest_month(text, base)
    if named_month is not None:
        candidates.append((named_month - base).days)
        text = re.sub(_NAMED_MONTH, ".", text, flags=re.IGNORECASE)

    for pattern in _COUNT_PATTERNS:
        for number, unit, half in pattern.findall(text):
            value = int(number) if number.isdigit() else _NUMBER_WORDS[" ".join(number.lower().split())]
            unit_days = _UNIT_DAYS[unit.lower()]
            candidates.append(value * unit_days + (unit_days // 2 if half else 0))
    for pattern in _MONTH_PATTERNS:
        candidates.extend(_month_phrase_days(_MONTH_PHRASES[p.lower()], base) for p in pattern.findall(text))
        text = pattern.sub(".", text)
    for pattern in _RELATIVE_PATTERNS:
        candidates.extend(_RELATIVE_DAYS[word.lower()] for word in pattern.findall(text))
    return min(candidates) if candidates else None


# UAT Gemini 14/12 (loi-code/20, P0-4): câu hỏi nói rõ về một lô / vườn / kế hoạch KHÁC thì ngày thu hoạch nhỏ nhất
# đã nhớ (của lô cũ) không áp cho lượt này. Chỉ nhận các cách nói rõ ràng; mơ hồ thì giữ cách bảo thủ cũ.
_OTHER_LOT_RE = re.compile(
    r"(?<![\wÀ-ỹ])(?:lô|luống|ruộng|vườn|đám|khu|thửa|liếp|nhà\s+lưới|vụ)"
    r"(?:\s+(?:cà\s+chua|khoai\s+tây|ớt|dưa\s+leo|rau|cây|trồng|đất)){0,2}"
    r"\s+(?:mới|khác|thứ\s+(?:hai|2|ba|3)|bên\s+cạnh|sau\s+nhà|kia|số\s+\d+)(?![\wÀ-ỹ])",
    re.IGNORECASE,
)


def _fold_vi(text: str) -> str:
    import unicodedata
    t = unicodedata.normalize("NFD", text or "")
    t = "".join(ch for ch in t if unicodedata.category(ch) != "Mn")
    return " ".join(t.replace("đ", "d").replace("Đ", "D").lower().split())


def mentions_other_lot(message: str, plan_titles: Optional[List[str]] = None, current_title: Optional[str] = None) -> bool:
    """
    True khi người dùng nói rõ là đang hỏi về lô khác: "lô mới", "lô cà chua mới", "vườn khác", "ruộng thứ hai",
    hoặc nêu đúng tên một kế hoạch khác kế hoạch đang xét.
    """
    if not message:
        return False
    if _OTHER_LOT_RE.search(message):
        return True
    folded = _fold_vi(message)
    current = _fold_vi(current_title or "")
    for title in plan_titles or []:
        t = _fold_vi(title or "")
        if len(t) >= 6 and t != current and t in folded:
            return True
    return False


# UAT2 Gemini P1-1: Lavi hỏi "còn bao lâu nữa thu hoạch?" và người dùng chỉ đáp "còn hơn 2 tuần".
# Câu trả lời ngắn chỉ gồm một khoảng thời gian (không có chữ thu hoạch/hái) mới được đọc, và chỉ khi lượt trước
# của Lavi đúng là hỏi về thời gian thu hoạch. Mọi trường hợp khác vẫn coi là chưa rõ (bảo thủ).
_BARE_DURATION = re.compile(
    rf"^\s*(?:(?:còn|con|khoảng|khoang|tầm|tam|chừng|chung|hơn|hon|độ|do|cỡ|co|chắc|chac|tầm khoảng)\s+){{0,3}}"
    rf"({_NUMBER})\s*({_UNIT})(?!\w){_HALF}(?:\s+(?:nữa|nua|hơn|hon|gì đó|gi do))?\s*(?:ạ|a|nha|nhé|nhe|á|đó|do)?\s*[.!]?\s*$",
    re.IGNORECASE,
)
_ASKS_HARVEST = re.compile(
    rf"(?:{HARVEST_WORDS})[^.!\n]{{0,60}}(?:\?|bao lâu|bao nhiêu ngày|khi nào|ngày nào|lúc nào)"
    rf"|(?:bao lâu|bao nhiêu ngày|khi nào|ngày nào|lúc nào)[^.!\n]{{0,60}}(?:{HARVEST_WORDS})",
    re.IGNORECASE,
)


def extract_bare_duration_days(text: str) -> Optional[int]:
    """"còn hơn 2 tuần", "khoảng 20 ngày nữa", "1 tháng rưỡi" -> số ngày; câu dài hoặc có ý khác -> None."""
    m = _BARE_DURATION.match(text or "")
    if not m:
        return None
    number, unit, half = m.group(1), m.group(2), m.group(3)
    value = int(number) if number.isdigit() else _NUMBER_WORDS[" ".join(number.lower().split())]
    unit_days = _UNIT_DAYS[unit.lower()]
    return value * unit_days + (unit_days // 2 if half else 0)


_SHORT_DURATION = re.compile(rf"(?<!\w)(?:{_NUMBER})\s*(?:{_UNIT})(?!\w)(?:\s+(?:rưỡi|ruoi))?(?:\s+(?:nữa|nua))?", re.IGNORECASE)


def mark_harvest_reply(reply: str) -> str:
    """Lavi vừa hỏi ngày hái, người dùng đáp "1 thang nua, co phun": ghi rõ khoảng thời gian đó là ngày hái."""
    text = reply or ""
    if extract_harvest_days_from_text(text) is not None:
        return text
    if re.search(r"(?<!\w)(?:tết|tet)(?!\w)", text, re.IGNORECASE):
        return f"{text}, tết hái"
    return _SHORT_DURATION.sub(lambda m: f"{m.group(0)} thu hoạch", text, count=1)


def assistant_asked_harvest(assistant_text: Optional[str]) -> bool:
    """Lượt trước của Lavi có hỏi thời gian thu hoạch không ("Còn bao lâu nữa bạn thu hoạch?")."""
    return bool(_ASKS_HARVEST.search(assistant_text or ""))


def says_harvest(text: str) -> bool:
    return bool(_SAYS_HARVEST.search(text or ""))


def drop_harvest_time(text: str) -> str:
    """Bỏ phần nói bao giờ hái khỏi câu. Không bỏ sạch được thì giữ nguyên câu, vì hiểu theo số nhỏ hơn thì an toàn hơn."""
    out = text or ""
    for pattern in [*_COUNT_PATTERNS, *_MONTH_PATTERNS, *_RELATIVE_PATTERNS, _DATE_AFTER, _DATE_BEFORE, *_NAMED_MONTH_PATTERNS]:
        out = pattern.sub(" ", out)
    out = re.sub(r"\s+([,.])", r"\1", " ".join(out.split()))
    return out if extract_harvest_days_from_text(out) is None else text
