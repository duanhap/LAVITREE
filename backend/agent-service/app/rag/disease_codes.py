"""
Đưa mã bệnh LLM tự đoán về mã chuẩn của danh mục 38 lớp (loi-code/26, 18/12/2026).

Gemini hay đặt mã theo hiểu biết chung, ví dụ "Citrus___Huanglongbing", trong khi mã của hệ thống là
"Orange___Haunglongbing_(Citrus_greening)". Sai một chữ là bộ lọc theo mã trả 0 tài liệu.

Bảo thủ: chỉ đổi khi tìm được đúng một mã của cùng cây và mọi chữ có nghĩa của mã đoán đều có trong mã đó.
Cây không có trong danh mục (ví dụ lúa) hoặc khớp mơ hồ thì giữ nguyên mã cũ.
"""

from __future__ import annotations

import difflib
import re
from typing import Iterable, List, Optional, Set

# Tên cây hay gặp -> chữ đầu của mã chuẩn
_PLANT_ALIASES = {
    "citrus": "orange", "cam": "orange", "orange": "orange",
    "maize": "corn", "corn": "corn", "ngo": "corn",
    "pepper": "pepper", "capsicum": "pepper", "bell": "pepper",
    "tomato": "tomato", "potato": "potato", "apple": "apple", "grape": "grape",
    "peach": "peach", "cherry": "cherry", "squash": "squash", "pumpkin": "squash", "zucchini": "squash", "strawberry": "strawberry",
    "blueberry": "blueberry", "raspberry": "raspberry", "soybean": "soybean",
}

# Tên bệnh viết khác nhau -> chữ có trong mã chuẩn
_DISEASE_ALIASES = {
    "huanglongbing": "haunglongbing", "hlb": "haunglongbing", "greening": "haunglongbing",
    "measles": "esca", "isariopsis": "leaf_blight",
}

# Chữ không mang nghĩa phân biệt bệnh
_STOP = {"including", "sour", "disease", "the", "of", "and", "bell", "maize", "citrus", "two", "spotted"}


def _tokens(text: str) -> List[str]:
    out = []
    for t in re.findall(r"[a-z]+", text.lower()):
        t = _DISEASE_ALIASES.get(t, t)
        out.extend(t.split("_"))
    return [t for t in out if t not in _STOP]


def _plant_of(text: str) -> Optional[str]:
    for t in re.findall(r"[a-z]+", text.lower()):
        if t in _PLANT_ALIASES:
            return _PLANT_ALIASES[t]
    return None


def _has(token: str, pool: Set[str]) -> bool:
    if token in pool:
        return True
    return any(len(token) >= 4 and difflib.SequenceMatcher(None, token, p).ratio() >= 0.85 for p in pool)


def canonical_disease_code(code: Optional[str], valid_codes: Iterable[str]) -> Optional[str]:
    """Mã chuẩn gần nhất với `code`, hoặc chính `code` khi không chắc."""
    if not code or not code.strip():
        return code
    raw = code.strip()
    valid = list(valid_codes)
    if raw in valid:
        return raw
    by_lower = {v.lower(): v for v in valid}
    if raw.lower() in by_lower:
        return by_lower[raw.lower()]

    if "___" in raw:
        plant_part, disease_part = raw.split("___", 1)
    else:
        plant_part, disease_part = raw, raw
    plant = _plant_of(plant_part)
    wanted = [t for t in _tokens(disease_part) if plant is None or _PLANT_ALIASES.get(t) != plant]
    if not wanted:
        return raw

    candidates = valid
    if plant is not None:
        candidates = [v for v in valid if _plant_of(v.split("___", 1)[0]) == plant]
        if not candidates:
            return raw  # cây không có trong danh mục
    if "healthy" not in wanted:
        candidates = [v for v in candidates if not v.endswith("___healthy")]

    matches = []
    for v in candidates:
        pool = set(_tokens(v.split("___", 1)[1]))
        if all(_has(t, pool) for t in wanted):
            matches.append(v)
    return matches[0] if len(matches) == 1 else raw
