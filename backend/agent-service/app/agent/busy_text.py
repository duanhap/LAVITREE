"""Đọc ngày bận người dùng nói trong chat ("chiều nay tôi bận", "mai mốt bận cả ngày"), để không xếp việc vào đúng ngày đó."""
import re
from datetime import date, timedelta
from typing import Dict, Optional

from app.agent.plan_autoattach import fold_text
from app.agent.vn_dates import today_vn

# Không dấu thì "ban" còn là "bạn", "bán": chỉ nhận khi có chữ đi kèm nói rõ là bận
_BUSY = re.compile(
    r"(?<!\w)(?:bận|kẹt việc|mắc việc|đi vắng|không rảnh|ko rảnh|khong ranh|ko ranh|di vang|ket viec|mac viec"
    r"|ban (?:viec|ca ngay|roi|ko |khong |qua))(?!\w)",
    re.IGNORECASE,
)
_NOT_BUSY = re.compile(r"(?:không|ko|hết|chẳng|đâu có|khong|het)\s+$", re.IGNORECASE)
# Chữ báo hết phần nói về ngày bận: sau đó là việc muốn làm, ngày muốn dời tới
_AFTER_STOP = re.compile(r"(?<!\w)(?:doi|chuyen|lui|hoan|de|sang|qua ngay|phun|xit|nen|tinh|lap|len|xep|lam|thi|roi)(?!\w)")
_BEFORE_STOP = re.compile(r"(?<!\w)(?:vi|do|tai|boi|nhung|ma|sang ngay|sang bua)(?!\w)")
_CLAUSE = re.compile(r"[,;\n!?]|\.(?!\d)")

_PART = r"(?:(?P<part>sang|trua|chieu|toi) )?"
# "tuần này" không phải hôm nay; "một chút" không phải ngày mốt; "tôi" bỏ dấu trùng "tối" nên chỉ nhận "tối nay"
_NEAR = re.compile(
    r"(?<!\w)(?:(?:(?P<part>sang|trua|chieu)|hom|bua|ngay) (?P<day>nay|mai|mot|kia)|toi (?P<night>nay)|(?<!suong )(?<!hoa )(?P<bare>mai)|(?<=mai )(?P<mot>mot))(?!\w)"
)
_DM = re.compile(r"(?<![\d/])(\d{1,2})(?:/(\d{1,2}))?\s*(?:den|toi|-)\s*(?:ngay )?(\d{1,2})/(\d{1,2})|(?<![\d/])(\d{1,2})/(\d{1,2})|(?<!\w)ngay (\d{1,2})(?![\d/])")
_WD = r"(?:thu )?(hai|ba|tu|nam|sau|bay|[2-7]|chu nhat|cn)"
_WEEKDAY_RANGE = re.compile(r"(?<!\w)thu (hai|ba|tu|nam|sau|bay|[2-7]) (?:den|toi) " + _WD + r"(?!\w)")
_WEEKDAY = re.compile(r"(?<!\w)(?:thu (hai|ba|tu|nam|sau|bay|[2-7])|(chu nhat|cn))(?!\w)")
_NEXT_DAYS = re.compile(r"(?<!\w)(\d{1,2}|hai|ba|bon|nam) (?:ngay|hom|bua) (?:toi|nua|tiep)(?!\w)")
_NAMES = {"hai": 0, "ba": 1, "tu": 2, "nam": 3, "sau": 4, "bay": 5, "chu nhat": 6, "cn": 6, **{str(n): n - 2 for n in range(2, 8)}}
_NUMBERS = {"hai": 2, "ba": 3, "bon": 4, "nam": 5}
_PARTS = {"sang": "SANG_SOM", "chieu": "CHIEU_MAT"}
MAX_BUSY_DAYS = 14
ALL_DAY = ""


def _day_month(day: str, month: Optional[str], today: date) -> Optional[date]:
    """Ngày sắp tới gần nhất khớp "25/12" hoặc "ngày 25"."""
    try:
        if month:
            found = date(today.year, int(month), int(day))
            return found if found >= today else date(today.year + 1, int(month), int(day))
        found = today.replace(day=int(day))
        return found if found >= today else (today.replace(day=1) + timedelta(32)).replace(day=int(day))
    except ValueError:
        return None


def _days_in(text: str, today: date) -> Dict[date, str]:
    days: Dict[date, str] = {}
    for m in _NEAR.finditer(text):
        offset = {"nay": 0, "mai": 1}.get(m["day"] or m["night"] or m["bare"] or m["mot"], 2)
        days[today + timedelta(offset)] = _PARTS.get(m["part"] or "", ALL_DAY)
    for a, am, b, bm, d, mo, only in _DM.findall(text):
        first = _day_month(a or d or only, am or bm or mo or None, today)
        last = _day_month(b, bm, today) if b else first
        while first and last and first <= last and len(days) < MAX_BUSY_DAYS:
            days[first] = ALL_DAY
            first += timedelta(1)

    monday = today - timedelta(today.weekday())
    next_week = bool(re.search(r"tuan (?:sau|toi)", text))
    wanted = set()
    for a, b in _WEEKDAY_RANGE.findall(text):
        wanted.update(range(_NAMES[a], _NAMES[b] + 1))
    wanted.update(_NAMES[a or b] for a, b in _WEEKDAY.findall(text))
    if "cuoi tuan" in text:
        wanted.update((5, 6))
    if not wanted and next_week:
        wanted.update(range(7))
    for wd in wanted:
        day = monday + timedelta(wd + (7 if next_week else 0))
        days[day if day >= today else day + timedelta(7)] = ALL_DAY
    if not wanted and re.search(r"tuan nay|ca tuan(?! (?:sau|toi))", text):
        days.update({today + timedelta(i): ALL_DAY for i in range(7 - today.weekday())})
    for n in _NEXT_DAYS.findall(text):
        count = _NUMBERS.get(n) or int(n)
        days.update({today + timedelta(i): ALL_DAY for i in range(min(count, MAX_BUSY_DAYS - 1) + 1)})
    return days


def split_busy(message: str) -> tuple[str, str]:
    """(phần nói về lúc bận, phần còn lại của câu), đã bỏ dấu."""
    busy, rest = [], []
    for clause in _CLAUSE.split(re.sub(r"(?<!ngày )(?<!\w)mốt(?!\w)", "ngày mốt", message or "", flags=re.IGNORECASE)):
        m = _BUSY.search(clause)
        if not m or _NOT_BUSY.search(clause[: m.start()]):
            rest.append(clause)
            continue
        before, after = fold_text(clause[: m.start()]), fold_text(clause[m.end():])
        starts = list(_BEFORE_STOP.finditer(before))
        cut = starts[-1].start() if starts else 0
        stop = _AFTER_STOP.search(after)
        end = stop.start() if stop else len(after)
        busy.append(f"{before[cut:]} {after[:end]}")
        rest.extend((before[:cut], after[end:]))
    return " , ".join(busy), " , ".join(rest)


def busy_days(message: str, today: Optional[date] = None) -> Dict[date, str]:
    """Ngày bận -> buổi bận (SANG_SOM, CHIEU_MAT; rỗng là cả ngày). Câu không nói bận thì trả về rỗng."""
    today = today or today_vn()
    days = _days_in(split_busy(message)[0], today)
    return dict(sorted((d, p) for d, p in days.items() if d >= today)[:MAX_BUSY_DAYS])
