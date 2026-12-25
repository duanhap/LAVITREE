"""
Tên bệnh của táo, nho, đào, anh đào, cam, bí, dâu tây.

Web thật 26/12: hỏi "bí đỏ bị phấn trắng, Antracol pha bao nhiêu" thì Lavi lấy liều bao bì và nói thuốc chưa ghi cho bệnh
này, dù kho có liều riêng cho bí: bảng tên bệnh chỉ có cà chua, khoai tây, ngô, ớt.

Các tên này trùng nhau giữa nhiều cây ("cháy lá" có ở nho, dâu tây, và cả cà chua, lúa), nên chỉ nhận khi biết cây: cây nêu
trong câu, hoặc cây của bệnh đang nói tới. Riêng tên chỉ một bệnh có thì không cần nêu cây.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Dict, List, Optional, Set, Tuple

from app.agent.plan_autoattach import _PLANT_PREFIX_NAMES, _own_plant_in_message, fold_text

_NAMES: Dict[str, Tuple[str, ...]] = {
    "Grape___Black_rot": ("thối đen",),
    "Grape___Esca_(Black_Measles)": ("sởi đen", "esca"),
    "Grape___Leaf_blight_(Isariopsis_Leaf_Spot)": ("cháy lá", "isariopsis"),
    "Apple___Apple_scab": ("vảy táo", "vẩy táo", "ghẻ", "đốm vảy", "scab"),
    "Apple___Black_rot": ("thối đen",),
    "Apple___Cedar_apple_rust": ("gỉ sắt", "rỉ sắt"),
    "Peach___Bacterial_spot": ("đốm vi khuẩn",),
    "Cherry_(including_sour)___Powdery_mildew": ("phấn trắng",),
    "Squash___Powdery_mildew": ("phấn trắng",),
    "Strawberry___Leaf_scorch": ("cháy lá", "đốm cháy lá"),
    "Orange___Haunglongbing_(Citrus_greening)": ("vàng lá gân xanh", "greening", "huanglongbing"),
}
# Tên không bệnh nào khác dùng: câu không nêu cây vẫn hiểu được
_UNIQUE_NAMES = {
    "vàng lá gân xanh": "Orange___Haunglongbing_(Citrus_greening)",
    "greening": "Orange___Haunglongbing_(Citrus_greening)",
    "huanglongbing": "Orange___Haunglongbing_(Citrus_greening)",
    "sởi đen": "Grape___Esca_(Black_Measles)",
    "esca": "Grape___Esca_(Black_Measles)",
    "vảy táo": "Apple___Apple_scab",
    "vẩy táo": "Apple___Apple_scab",
}

# Gõ không dấu "bi" thường là "bị": chỉ tính là cây bí khi viết đủ tên hoặc "bi bi ..."
_SQUASH_FOLDED = re.compile(r"(?<!\w)(?:bi (?:do|ngo|xanh|dao|dau|ngoi|bi)|(?:gian|ruong|vuon) bi)(?!\w)")
_STRAWBERRY_SHORT = re.compile(r"(?<!\w)dâu(?! tằm| da| tiên)(?!\w)")
# Hỏi "có phải ... không" hoặc phủ định thì chưa phải người dùng khẳng định bệnh
_NOT_STATED = re.compile(r"(?<!\w)phai(?!\w)|(?:khong|ko|chang)\s+(?:he\s+)?bi\s+(?:benh\s+)?$")


def _norm(text: Optional[str]) -> str:
    return " ".join(unicodedata.normalize("NFC", text or "").lower().split())


def crops_in(text: Optional[str]) -> List[str]:
    """Tiền tố mã của các cây trong danh mục được nêu trong câu."""
    raw = _norm(text)
    plain = raw.isascii()
    found = []
    for prefix, name in _PLANT_PREFIX_NAMES.items():
        if plain and prefix == "Squash":
            hit = _SQUASH_FOLDED.search(raw) is not None
        else:
            hit = _own_plant_in_message(name, raw)
        if not hit and prefix == "Strawberry" and not plain:
            hit = _STRAWBERRY_SHORT.search(raw) is not None
        if hit:
            found.append(prefix)
    if plain:
        # "bi ngo" không phải ngô, "anh dao" không phải đào
        if "Squash" in found and "Corn_(maize)" in found and not re.search(r"(?<!bi )(?<!\w)(?:ngo|bap)(?!\w)", raw):
            found.remove("Corn_(maize)")
        if "Cherry_(including_sour)" in found and "Peach" in found and not re.search(r"(?<!anh )(?<!\w)dao(?!\w)", raw):
            found.remove("Peach")
    return found


def _stated(name: str, raw: str) -> bool:
    phrase = fold_text(name) if raw.isascii() else name
    for hit in re.finditer(rf"(?<!\w){re.escape(phrase)}(?!\w)", raw):
        same_sentence = re.split(r"[.!?;\n]", raw[:hit.start()])[-1]
        if not _NOT_STATED.search(fold_text(same_sentence) + (" " if same_sentence.endswith(" ") else "")):
            return True
    return False


def crop_diseases_named(text: Optional[str], current_code: Optional[str] = None) -> Tuple[List[str], Set[str]]:
    """(các cây nêu trong câu, các mã bệnh trong bảng trên mà câu nêu khẳng định)."""
    raw = _norm(text)
    if not raw:
        return [], set()
    crops = crops_in(raw)
    prefixes = crops or [(current_code or "").split("___", 1)[0]]
    found = {code for code, names in _NAMES.items()
             if code.split("___", 1)[0] in prefixes and any(_stated(n, raw) for n in names)}
    if not found and not crops:
        found = {code for name, code in _UNIQUE_NAMES.items() if _stated(name, raw)}
    return crops, found
