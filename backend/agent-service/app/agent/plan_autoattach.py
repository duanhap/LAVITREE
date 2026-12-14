"""
B2 (UAT 13/12): người dùng đã có kế hoạch với ngày thu hoạch nhưng không chọn nó trong khung chat, nên Lavi
nói "chưa rõ ngày thu hoạch". Khi chat chưa chọn kế hoạch, tự gắn kế hoạch nếu chỉ có một cách hiểu:
người dùng chỉ có đúng 1 kế hoạch đang theo dõi, hoặc đúng 1 kế hoạch có loại cây được nhắc trong câu.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any, Dict, List, Optional, Tuple

SINGLE = "single"
PLANT_MATCH = "plant_match"
MANY = "many"
NONE = "none"


def fold_text(text: str) -> str:
    t = unicodedata.normalize("NFD", text or "")
    t = "".join(ch for ch in t if unicodedata.category(ch) != "Mn")
    return " ".join(t.replace("đ", "d").replace("Đ", "D").lower().split())


def _plant_in_message(plant_name: str, folded_message: str) -> bool:
    # "Cà chua" khớp "ca chua nha toi"; tên dạng "Bí đỏ / Bí ngô" thì khớp một trong các tên
    for name in re.split(r"[/,()]", plant_name or ""):
        folded = fold_text(name)
        if folded and re.search(rf"(?<!\w){re.escape(folded)}(?!\w)", folded_message):
            return True
    return False


def pick_plan_for_message(
    plans: Optional[List[Dict[str, Any]]], message: str
) -> Tuple[Optional[Dict[str, Any]], str]:
    """Trả về (kế hoạch được chọn hoặc None, lý do: single / plant_match / many / none)."""
    items = [p for p in (plans or []) if isinstance(p, dict) and p.get("id")]
    if not items:
        return None, NONE
    if len(items) == 1:
        return items[0], SINGLE
    folded = fold_text(message)
    matched = [p for p in items if _plant_in_message(str(p.get("plant_name") or ""), folded)]
    if len(matched) == 1:
        return matched[0], PLANT_MATCH
    return None, MANY
