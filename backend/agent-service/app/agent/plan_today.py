"""
Việc quá hạn khi người dùng hỏi "hôm nay tôi phải làm gì?" (UAT 20/12, bác Tư).
Lavi hay chỉ kể việc của đúng hôm nay và bỏ sót việc đã trễ, nên hệ thống tự kiểm tra và nhắc thêm.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any, Dict, List, Optional

from app.agent.harvest_text import _fold_vi
from app.agent.vn_dates import parse_iso_date, today_vn

_ASKS_TODAY = re.compile(
    r"(?<!\w)(?:hom nay|bua nay|gio|bay gio)(?!\w).{0,40}(?<!\w)(?:lam gi|viec gi|lam viec|can lam|phai lam|co viec)(?!\w)"
    r"|(?<!\w)(?:lam gi|viec gi|can lam|phai lam|co viec)(?!\w).{0,40}(?<!\w)(?:hom nay|bua nay)(?!\w)"
    r"|(?<!\w)(?:qua han|tre han|con sot|viec tre)(?!\w)"
)
_PLAN_WORDS = re.compile(r"(?<!\w)(?:vuon|ke hoach|lich|viec|toi|minh)(?!\w)")
_ASKS_OVERDUE = re.compile(r"(?<!\w)(?:qua han|tre han|con sot|viec tre)(?!\w)")
_MAX_LISTED = 4
# Cùng mốc với STALE_AFTER_DAYS ở frontend/web/src/features/garden/gardenNav.ts
STALE_AFTER_DAYS = 7


def asks_today_tasks(message: str) -> bool:
    folded = _fold_vi(message)
    return bool(_ASKS_TODAY.search(folded) and _PLAN_WORDS.search(folded))


def overdue_steps(plan: Optional[Dict[str, Any]], today: Optional[date] = None) -> List[Dict[str, Any]]:
    base = today or today_vn()
    found = []
    for step in (plan or {}).get("steps") or []:
        if not isinstance(step, dict) or str(step.get("status", "TODO")).upper() in ("DONE", "SKIPPED"):
            continue
        day = parse_iso_date(step.get("scheduled_date"))
        if day is not None and day < base:
            found.append({"title": str(step.get("title") or "").strip(), "date": day})
    return sorted(found, key=lambda s: s["date"])


def asks_overdue(message: str) -> bool:
    """Hỏi đích danh việc quá hạn: kể đủ từng việc, kể cả việc trễ lâu."""
    return bool(_ASKS_OVERDUE.search(_fold_vi(message)))


def _is_stale(step: Dict[str, Any], base: date) -> bool:
    return (base - step["date"]).days > STALE_AFTER_DAYS


def overdue_note(message: str, plans: List[Dict[str, Any]], answer: str, today: Optional[date] = None) -> Optional[str]:
    """Câu nhắc việc quá hạn mà câu trả lời chưa nói tới; không có gì để nhắc thì None.

    Việc mới trễ được kể tên. Việc trễ lâu chỉ báo số lượng, vì thường là làm rồi mà quên đánh dấu.
    """
    if not asks_today_tasks(message):
        return None
    base = today or today_vn()
    list_all = asks_overdue(message)
    folded_answer = _fold_vi(answer)
    missing: List[tuple[date, str]] = []
    stale = 0
    for plan in plans:
        title = str(plan.get("title") or "").strip()
        for step in overdue_steps(plan, base):
            if not list_all and _is_stale(step, base):
                stale += 1
                continue
            day = f"{step['date']:%d/%m}"
            # Đã nói tới nếu có tên việc kèm ngày trễ hoặc chữ "quá hạn / đã qua / trễ"
            named = _fold_vi(step["title"]) in folded_answer
            if named and (day in answer or f"{step['date'].day}/{step['date'].month}" in answer
                          or re.search(r"qua han|da qua|tre", folded_answer)):
                continue
            where = f", {title}" if title and len(plans) > 1 else ""
            missing.append((step["date"], f"- {step['title']} (hẹn ngày {day}{where})"))
    parts: List[str] = []
    if missing:
        missing.sort(key=lambda m: m[0], reverse=True)  # mới trễ đứng trước, giống trang Vườn của tôi
        extra = f"\n- và {len(missing) - _MAX_LISTED} việc khác, xem ở Vườn của tôi" if len(missing) > _MAX_LISTED else ""
        head = "Việc quá hạn chưa làm" if list_all else "Ưu tiên, việc vừa quá hạn"
        parts.append(
            f"**{head}:**\n" + "\n".join(line for _, line in missing[:_MAX_LISTED]) + extra
            + "\n\nLàm rồi thì bấm \"Đã làm rồi\" trong Vườn của tôi. Chưa làm thì nhờ Lavi dời ngày."
        )
    if stale and "danh dau" not in folded_answer:
        parts.append(
            f"Còn {stale} việc trễ hơn {STALE_AFTER_DAYS} ngày, có thể bạn làm rồi mà quên đánh dấu. Xem lại ở Vườn của tôi."
        )
    return "\n\n".join(parts) or None


def today_context_lines(plans: List[Dict[str, Any]], today: Optional[date] = None, message: str = "") -> List[str]:
    """Việc hôm nay và việc quá hạn của mọi kế hoạch đang theo dõi, do hệ thống tính sẵn."""
    base = today or today_vn()
    list_all = asks_overdue(message)
    stale = 0
    lines = ["", "[VIỆC HÔM NAY VÀ VIỆC QUÁ HẠN (hệ thống tính sẵn)]"]
    for plan in plans:
        overdue = overdue_steps(plan, base)
        shown = overdue if list_all else [s for s in overdue if not _is_stale(s, base)]
        stale += len(overdue) - len(shown)
        late = [f"{s['title']} (hẹn {s['date']:%d/%m})" for s in sorted(shown, key=lambda s: s["date"], reverse=True)]
        due = [
            str(s.get("title") or "").strip() for s in plan.get("steps") or []
            if isinstance(s, dict) and str(s.get("status", "TODO")).upper() not in ("DONE", "SKIPPED")
            and parse_iso_date(s.get("scheduled_date")) == base
        ]
        lines.append(
            f"- {plan.get('title') or 'Kế hoạch'}: QUÁ HẠN: {'; '.join(late) or 'không có'}. HÔM NAY: {'; '.join(due) or 'không có'}."
        )
    if stale:
        lines.append(
            f"- TRỄ LÂU (hơn {STALE_AFTER_DAYS} ngày): {stale} việc. Không kể tên, không coi là gấp. "
            "Cuối câu trả lời nhắc một câu: có thể làm rồi mà quên đánh dấu, xem lại ở Vườn của tôi."
        )
    lines.append(
        "Trả lời ngắn: kể việc quá hạn trước, rồi việc hôm nay, đủ mọi kế hoạch ở trên. Không cần gọi thêm công cụ kế hoạch."
    )
    return lines


_UNACCENTED_RAIN = re.compile(
    r"(?<!\w)(?:mai|hom nay|toi nay|chieu nay|sang mai|chieu mai|toi mai|may ngay toi|ngay mai|troi|tuan nay|tuan toi)\s+(?:co\s+)?(?:troi\s+)?mua"
    r"(?:\s+(?:ko|khong|kh|k|hong|hok|hem|nhieu|to|a))*\s*[?.!]*\s*$",
    re.IGNORECASE,
)


def means_rain(message: str) -> bool:
    """"mai mua ko" gõ không dấu: nông dân hỏi mưa, không phải đi mua (UAT 20/12, bác Tư). Có dấu thì không đoán."""
    text = " ".join((message or "").lower().split())
    return bool(_UNACCENTED_RAIN.search(text))
