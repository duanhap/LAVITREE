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


_KNOWN_CROPS: Tuple[str, ...] = (
    "ca chua", "khoai tay", "ngo", "bap", "ot chuong", "ot",
    "anh dao", "cherry", "tao", "nho", "dao", "cam", "dau tay",
    "bi ngo", "bi do", "dau tuong", "dau nanh", "viet quat", "mam xoi",
    "sau rieng", "ca phe", "ho tieu", "thanh long", "xoai", "lua",
    "hoa hong", "dua leo", "dua chuot", "dua hau", "bap cai", "xa lach",
)

_PLANT_PREFIX_NAMES: Dict[str, str] = {
    "Tomato": "Cà chua",
    "Potato": "Khoai tây",
    "Corn_(maize)": "Ngô / Bắp",
    "Pepper,_bell": "Ớt / Ớt chuông",
    "Cherry_(including_sour)": "Anh đào / Cherry",
    "Apple": "Táo",
    "Grape": "Nho",
    "Peach": "Đào",
    "Orange": "Cam",
    "Strawberry": "Dâu tây",
    "Squash": "Bí",
    "Soybean": "Đậu tương / Đậu nành",
    "Blueberry": "Việt quất",
    "Raspberry": "Mâm xôi",
}


def fold_text(text: str) -> str:
    t = unicodedata.normalize("NFD", text or "")
    t = "".join(ch for ch in t if unicodedata.category(ch) != "Mn")
    return " ".join(t.replace("đ", "d").replace("Đ", "D").lower().split())


def _phrase_in(phrase: str, folded_message: str) -> bool:
    return bool(phrase and re.search(rf"(?<!\w){re.escape(phrase)}(?!\w)", folded_message))


def _plant_in_message(plant_name: str, folded_message: str) -> bool:
    # "Cà chua" khớp "ca chua nha toi"; tên dạng "Bí đỏ / Bí ngô" thì khớp một trong các tên
    for name in re.split(r"[/,()]", plant_name or ""):
        folded = fold_text(name)
        if _phrase_in(folded, folded_message):
            return True
    return False


def message_mentions_other_crop(plant_name_or_code: Optional[str], message: str) -> bool:
    """True nếu câu chat nhắc rõ một loại cây trồng khác với plant_name / class_code đang theo dõi."""
    if not plant_name_or_code or not message:
        return False
    plant_label = plant_name_or_code
    if "___" in plant_label:
        prefix = plant_label.split("___", 1)[0]
        plant_label = _PLANT_PREFIX_NAMES.get(prefix, prefix.replace("_", " "))
    folded = fold_text(message)
    if not folded or _plant_in_message(plant_label, folded):
        return False
    return any(_phrase_in(crop, folded) for crop in _KNOWN_CROPS)


def pick_plan_for_message(
    plans: Optional[List[Dict[str, Any]]], message: str
) -> Tuple[Optional[Dict[str, Any]], str]:
    """Trả về (kế hoạch được chọn hoặc None, lý do: single / plant_match / many / none)."""
    items = [p for p in (plans or []) if isinstance(p, dict) and p.get("id")]
    if not items:
        return None, NONE
    if len(items) == 1:
        # Không tự gắn kế hoạch duy nhất (vd Vườn cà chua) khi người dùng đang hỏi rõ về cây khác
        if message_mentions_other_crop(str(items[0].get("plant_name") or ""), message):
            return None, NONE
        return items[0], SINGLE
    folded = fold_text(message)
    matched = [p for p in items if _plant_in_message(str(p.get("plant_name") or ""), folded)]
    if len(matched) == 1:
        return matched[0], PLANT_MATCH
    return None, MANY
