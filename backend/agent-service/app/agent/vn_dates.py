"""Mốc ngày theo giờ Việt Nam đưa vào ngữ cảnh, để Lavi không tự đoán "hôm nay", "ngày mai" là ngày nào."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import re
from typing import List, Optional, Tuple

VN_TZ = timezone(timedelta(hours=7))
_WEEKDAYS = ("Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ nhật")


def today_vn() -> date:
    return datetime.now(VN_TZ).date()


def _dm(d: date) -> str:
    return d.strftime("%d/%m")


def _dmy(d: date) -> str:
    return d.strftime("%d/%m/%Y")


def build_date_context(today: Optional[date] = None) -> str:
    """
    Hôm nay, tuần này / tuần sau và 14 ngày tới (có thứ), đủ để tra "thứ hai tuần sau" mà không phải tự tính.
    B1 (UAT 13/12): hôm nay là Chủ nhật, Lavi từng hiểu "tuần này" là 14 → 20/12 rồi gọi 20/12 là "hôm nay",
    nên ghi rõ tuần tính từ Thứ Hai đến Chủ nhật và luật khi hôm nay là Chủ nhật.
    """
    base = today or today_vn()
    upcoming = [base + timedelta(days=i) for i in range(1, 15)]
    table = "; ".join(f"{_WEEKDAYS[d.weekday()]} {d.isoformat()} ({_dm(d)})" for d in upcoming)
    monday = base - timedelta(days=base.weekday())
    sunday = monday + timedelta(days=6)
    next_monday = monday + timedelta(days=7)
    next_sunday = monday + timedelta(days=13)
    lines = [
        f"- Hôm nay (giờ Việt Nam): {_WEEKDAYS[base.weekday()]}, {base.isoformat()} (viết cho nông dân: {_dmy(base)}). "
        "Mọi ngày tương đối (ngày mai, tuần sau, còn N ngày) phải tính từ ngày này; không đặt lịch vào ngày đã qua. "
        f"Chỉ ngày {_dmy(base)} mới được gọi là \"hôm nay\"; ngày mai là {_WEEKDAYS[upcoming[0].weekday()]} {_dm(upcoming[0])}.",
        f"- Tuần này (Thứ Hai → Chủ nhật): Thứ Hai {_dm(monday)} → Chủ nhật {_dm(sunday)}. "
        f"Tuần sau: Thứ Hai {_dm(next_monday)} → Chủ nhật {_dm(next_sunday)}.",
    ]
    if base.weekday() == 6:
        lines.append(
            f"- Hôm nay là Chủ nhật, ngày CUỐI của tuần này. Người dùng hỏi \"tuần này\" thì hiểu là hôm nay "
            f"({_dm(base)}) cùng 7 ngày tới đến hết Chủ nhật {_dm(next_sunday)}; khi liệt kê, ghi \"Hôm nay ({_dm(base)})\" "
            f"cho việc hôm nay và ghi đúng thứ, ngày cho các ngày sau (Chủ nhật {_dm(next_sunday)} là Chủ nhật TUẦN SAU, không phải hôm nay)."
        )
    lines.append(f"- 14 ngày tới: {table}.")
    return "\n".join(lines)


def relative_day_label(target: Optional[date], today: Optional[date] = None) -> str:
    """Nhãn tương đối do server tính, để Lavi không tự trừ ngày: hôm nay, ngày mai, còn N ngày, hôm qua, đã qua N ngày."""
    if target is None:
        return ""
    base = today or today_vn()
    diff = (target - base).days
    if diff == 0:
        return "hôm nay"
    if diff == 1:
        return "ngày mai"
    if diff > 1:
        return f"còn {diff} ngày"
    if diff == -1:
        return "hôm qua, đã qua 1 ngày"
    return f"đã qua {-diff} ngày"


def parse_iso_date(value: object) -> Optional[date]:
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value or "").strip()[:10])
    except ValueError:
        return None


def vn_datetime(value: object) -> Optional[datetime]:
    """Giờ Core gửi sang là giờ quốc tế. Ca khám 04:06 ngày 26/12 từng bị Lavi gọi là ca ngày 25/12."""
    try:
        found = datetime.fromisoformat(str(value or "").strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return (found if found.tzinfo else found.replace(tzinfo=timezone.utc)).astimezone(VN_TZ)


def vn_date(value: object) -> Optional[date]:
    found = vn_datetime(value)
    return found.date() if found else None


def describe_date(value: object, today: Optional[date] = None) -> str:
    """"2026-12-20" -> "Chủ nhật 20/12/2026 (2026-12-20, còn 7 ngày)"; giá trị lạ thì trả nguyên văn."""
    found = parse_iso_date(value)
    if found is None:
        return str(value or "")
    return f"{_WEEKDAYS[found.weekday()]} {_dmy(found)} ({found.isoformat()}, {relative_day_label(found, today)})"


# "Hôm nay (20/12/2026)", "Hôm nay, Chủ nhật 20/12", "hôm nay là ngày 20/12"
_TODAY_FILLER = (
    r"(?:\s|[(:,\-–]|(?<!\w)(?:là|ngày|thứ hai|thứ ba|thứ tư|thứ năm|thứ sáu|thứ bảy|chủ nhật)(?!\w))*"
)
_TODAY_MENTION = re.compile(
    rf"(?P<word>(?<!\w)hôm nay(?!\w)){_TODAY_FILLER}"
    r"(?<![\d/])(?P<d>\d{1,2})\s*/\s*(?P<m>\d{1,2})(?:\s*/\s*(?P<y>\d{4}))?(?![\d/])",
    re.IGNORECASE,
)


def fix_today_mentions(text: str, today: Optional[date] = None) -> Tuple[str, List[str]]:
    """
    Hậu kiểm B1: câu trả lời ghi "Hôm nay (dd/mm)" mà dd/mm không phải hôm nay thì đổi chữ "Hôm nay" thành
    nhãn đúng của ngày đó (ngày mai / còn N ngày / đã qua N ngày). Giữ ngày vì nội dung đi kèm thường là việc
    của ngày đó. Trả về (văn bản mới, danh sách ngày đã sửa) để ghi vào trace.
    """
    base = today or today_vn()
    fixed: List[str] = []

    def _replace(m: "re.Match[str]") -> str:
        day, month = int(m.group("d")), int(m.group("m"))
        year = int(m.group("y")) if m.group("y") else base.year
        try:
            said = date(year, month, day)
        except ValueError:
            return m.group(0)
        if not m.group("y") and said != base and abs((said - base).days) > 180:
            # "hôm nay 02/01" nói vào 31/12 là ngày của năm sau
            try:
                said = date(year + (1 if said < base else -1), month, day)
            except ValueError:
                return m.group(0)
        if said == base:
            return m.group(0)
        diff = (said - base).days
        label = {1: "ngày mai", -1: "hôm qua"}.get(diff) or (f"còn {diff} ngày nữa" if diff > 0 else f"{-diff} ngày trước")
        label = label[0].upper() + label[1:] if m.group("word")[0].isupper() else label
        fixed.append(said.isoformat())
        return label + m.group(0)[len(m.group("word")):]

    return _TODAY_MENTION.sub(_replace, text or ""), fixed


def fix_harvest_date_mismatch(
    text: str, harvest_days: Optional[int], plan_date: object, today: Optional[date] = None
) -> Tuple[str, bool]:
    """
    UAT 20/12 lỗi 3: người dùng nói "3 ngày nữa hái" nhưng kế hoạch ghi 20/01/2027, mô hình ghép thành
    "còn 3 ngày nữa là đến kỳ thu hoạch (ngày 20/01/2027)". Đổi ngày đứng sau "N ngày" thành hôm nay + N.
    Câu đang đối chiếu hai ngày ("chứ không phải 20/01", "kế hoạch ghi 20/01") thì giữ nguyên.
    """
    found = parse_iso_date(plan_date)
    if not text or harvest_days is None or found is None:
        return text, False
    base = today or today_vn()
    target = base + timedelta(days=harvest_days)
    if target == found:
        return text, False
    pattern = re.compile(
        rf"(?P<lead>(?<!\d){harvest_days}\s+ngày(?P<gap>[^.\n]{{0,70}}?))"
        rf"(?<!\d)0?{found.day}\s*/\s*0?{found.month}(?:\s*/\s*{found.year})?(?![\d/])",
        re.IGNORECASE,
    )
    changed = False

    def _replace(m: "re.Match[str]") -> str:
        nonlocal changed
        if re.search(r"(?<!\w)(?:không|khác|thay vì|nhưng|còn|kế hoạch|chứ)(?!\w)", m.group("gap"), re.IGNORECASE):
            return m.group(0)
        changed = True
        return m.group("lead") + _dmy(target)

    return pattern.sub(_replace, text), changed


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
