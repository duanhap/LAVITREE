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
TITLE_MATCH = "title_match"
MANY = "many"
NONE = "none"


_KNOWN_CROP_PAIRS: Tuple[Tuple[str, str], ...] = (
    ("cà chua", "ca chua"),
    ("khoai tây", "khoai tay"),
    ("ngô", "ngo"),
    ("bắp", "bap"),
    ("ớt chuông", "ot chuong"),
    ("ớt", "ot"),
    ("anh đào", "anh dao"),
    ("cherry", "cherry"),
    ("táo", "tao"),
    ("nho", "nho"),
    ("đào", "dao"),
    ("cam", "cam"),
    ("dâu tây", "dau tay"),
    ("bí ngô", "bi ngo"),
    ("bí đỏ", "bi do"),
    ("đậu tương", "dau tuong"),
    ("đậu nành", "dau nanh"),
    ("việt quất", "viet quat"),
    ("mâm xôi", "mam xoi"),
    ("sầu riêng", "sau rieng"),
    ("cà phê", "ca phe"),
    ("hồ tiêu", "ho tieu"),
    ("thanh long", "thanh long"),
    ("xoài", "xoai"),
    ("lúa", "lua"),
    ("hoa hồng", "hoa hong"),
    ("dưa leo", "dua leo"),
    ("dưa chuột", "dua chuot"),
    ("dưa hấu", "dua hau"),
    ("bắp cải", "bap cai"),
    ("xà lách", "xa lach"),
)

# Tên cây dễ trùng từ thường gặp (cả khi có dấu lẫn không dấu)
_AMBIGUOUS_ACCENTED_CROPS = frozenset({"cam", "đào", "nho", "ngô", "bắp", "táo", "ớt", "lúa", "cà phê"})
_AMBIGUOUS_FOLDED_CROPS = frozenset({"cam", "dao", "nho", "ngo", "bap", "tao", "ot", "lua", "ca phe"})

_ACCENTED_CONTEXT_PREFIXES = ("cây", "vườn", "ruộng", "giống", "trái", "quả", "lá")
_FOLDED_CONTEXT_PREFIXES = ("cay", "vuon", "ruong", "giong", "trai", "qua", "la")
_ACCENTED_PREFIX_RE = "|".join(_ACCENTED_CONTEXT_PREFIXES)
_FOLDED_PREFIX_RE = "|".join(_FOLDED_CONTEXT_PREFIXES)

_ACCENTED_DISEASE_WORDS = (
    "bị", "bệnh", "mốc", "sương mai", "phấn trắng", "vàng lá", "đốm", "thối",
    "héo", "rỉ sắt", "thán thư", "xoăn", "sâu", "rầy", "nấm", "khuẩn", "virus",
)

# Cụm từ thường gặp dễ nhận nhầm thành tên cây
_EXCLUDED_ACCENTED_PHRASES_RE = re.compile(
    r"(?<!\w)(?:"
    r"màu\s+cam|"
    r"cam\s+kết|"
    r"đào\s+(?:rãnh|hố|đất)|"
    r"bã\s+cà\s+phê|"
    r"nho\s+nhỏ"
    r")(?!\w)"
)
_EXCLUDED_FOLDED_PHRASES_RE = re.compile(
    r"(?<!\w)(?:"
    r"mau\s+cam|"
    r"cam\s+ket|"
    r"dao\s+(?:ranh|ho|dat)|"
    r"ba\s+ca\s+phe|"
    r"nho\s+nho|"
    r"nho\s+qua"
    r")(?!\w)"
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


def _norm_keep_accents(text: str) -> str:
    return " ".join(unicodedata.normalize("NFC", text or "").lower().split())


def _phrase_in(phrase: str, text: str) -> bool:
    return bool(phrase and re.search(rf"(?<!\w){re.escape(phrase)}(?!\w)", text))


def _crop_in_message(
    accented_name: str,
    folded_name: str,
    norm_message: str,
    folded_message: str,
    has_diacritics: bool,
) -> bool:
    if has_diacritics:
        if accented_name in _AMBIGUOUS_ACCENTED_CROPS:
            if re.search(rf"(?<!\w)(?:{_ACCENTED_PREFIX_RE})\s+{re.escape(accented_name)}(?!\w)", norm_message):
                return True
            if re.match(rf"^{re.escape(accented_name)}(?!\w)", norm_message):
                return any(_phrase_in(w, norm_message) for w in _ACCENTED_DISEASE_WORDS)
            return False
        return _phrase_in(accented_name, norm_message)
    if folded_name in _AMBIGUOUS_FOLDED_CROPS:
        return bool(
            re.search(rf"(?<!\w)(?:{_FOLDED_PREFIX_RE})\s+{re.escape(folded_name)}(?!\w)", folded_message)
        )
    return _phrase_in(folded_name, folded_message)


def _plant_in_message(
    plant_name: str,
    norm_message: str,
    folded_message: str,
    has_diacritics: bool,
) -> bool:
    # "Cà chua" khớp "ca chua nha toi"; tên dạng "Bí đỏ / Bí ngô" thì khớp một trong các tên
    for name in re.split(r"[/,()]", plant_name or ""):
        accented = _norm_keep_accents(name)
        folded = fold_text(name)
        if _crop_in_message(accented, folded, norm_message, folded_message, has_diacritics):
            return True
    return False


def _prepare_message(message: str) -> Tuple[str, str, bool]:
    raw_norm = _norm_keep_accents(message)
    raw_folded = fold_text(raw_norm)
    has_diacritics = bool(raw_norm and raw_norm != raw_folded)
    clean_norm = " ".join(_EXCLUDED_ACCENTED_PHRASES_RE.sub(" ", raw_norm).split())
    clean_folded = " ".join(_EXCLUDED_FOLDED_PHRASES_RE.sub(" ", raw_folded).split())
    return clean_norm, clean_folded, has_diacritics


def _own_plant_in_message(plant_name: str, message: str) -> bool:
    """
    72-1c: chọn trong các kế hoạch người dùng ĐANG CÓ. Chỉ so nguyên từ, không đòi "cây / vườn..." đứng trước
    ("phun thuốc gì cho nho"). Câu có dấu thì so còn dấu ("nho" khác "nhỏ") và bỏ các cụm loại trừ.
    Quy tắc chặt _crop_in_message chỉ dùng để nhận "cây khác" khi cần bỏ kế hoạch.
    """
    norm, _, has_diacritics = _prepare_message(message)
    folded = fold_text(message)
    for name in re.split(r"[/,()]", plant_name or ""):
        accented = _norm_keep_accents(name)
        if not has_diacritics:
            if _phrase_in(fold_text(name), folded):
                return True
            continue
        # "bí ngô" không phải ngô, "anh đào" không phải đào
        text = norm
        for longer, _ in _KNOWN_CROP_PAIRS:
            if accented and longer.endswith(f" {accented}"):
                text = re.sub(rf"(?<!\w){re.escape(longer)}(?!\w)", " ", text)
        if _phrase_in(accented, text):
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
    norm, folded, has_diacritics = _prepare_message(message)
    if not folded or _plant_in_message(plant_label, norm, folded, has_diacritics):
        return False
    return any(
        _crop_in_message(accented, crop, norm, folded, has_diacritics)
        for accented, crop in _KNOWN_CROP_PAIRS
    ) or _mentions_unlisted_plant(plant_label, norm if has_diacritics else folded, has_diacritics)


def _mentions_unlisted_plant(plant_label: str, text: str, has_diacritics: bool) -> bool:
    """
    Cây ngoài danh mục cũng là cây khác. Web thật 25/12: hỏi ca bưởi mà Lavi lấy ngày hái của vườn cà chua,
    rồi soạn kế hoạch có phun thuốc cho bưởi mà không hỏi ngày hái.
    """
    hit = (_UNLISTED_PLANTS if has_diacritics else _UNLISTED_PLANTS_FOLDED).search(_PLANT_LEFTOVERS.sub(" ", text))
    if hit is None:
        return False
    # Kế hoạch cho bưởi, quýt, chanh được ghi vào loài "Cam / Cây có múi"
    return not ("co mui" in fold_text(plant_label) and re.search(r"(?<!\w)(?:buoi|quyt|chanh)(?!\w)", fold_text(hit.group(0))))


def names_any_plant(message: str) -> bool:
    """True nếu câu chat có tên cây, trong hay ngoài danh mục."""
    norm, folded, has_diacritics = _prepare_message(message)
    return names_a_crop(message) or _mentions_unlisted_plant("", norm if has_diacritics else folded, has_diacritics)


def is_other_crop(plant_name: Optional[str], disease_code: Optional[str]) -> bool:
    """True nếu mã bệnh là của cây khác hẳn cây trong kế hoạch. Không rõ tên cây thì False."""
    known = _PLANT_PREFIX_NAMES.get((disease_code or "").split("___", 1)[0])
    mine = [fold_text(n) for n in re.split(r"[/,()]", plant_name or "") if n.strip()]
    if not known or not mine:
        return False
    theirs = [fold_text(n) for n in known.split("/")]
    # "Cam sành" vẫn là cam, "Bí đỏ" vẫn là bí; "Bí ngô" thì không phải ngô
    return not any(a == b or a.startswith(f"{b} ") or b.startswith(f"{a} ") for a in mine for b in theirs)


def names_a_crop(message: str) -> bool:
    """True nếu câu chat có nhắc tên một loại cây."""
    return any(_own_plant_in_message(accented, message) for accented, _ in _KNOWN_CROP_PAIRS if message and not message.isascii()) or any(
        _crop_in_message(accented, folded, *_prepare_message(message)) for accented, folded in _KNOWN_CROP_PAIRS
    )


# Cây hay gặp nhưng không có trong danh mục và cũng không có trong _KNOWN_CROP_PAIRS
_UNLISTED_PLANTS = re.compile(
    r"(?<!\w)(?:bưởi|quýt|chuối|chôm chôm|măng cụt|dưa lưới|rau muống|rau cải|khoai mì|khoai lang|cây chè|cao su|"
    r"đu đủ|hoa lan|hoa cúc|cà tím|đậu phộng|đậu xanh"
    # Tên trùng chữ thường gặp ("điều trị", "nhãn thuốc", "tiến hành"): chỉ tính khi đi sau chữ chỉ cây
    r"|(?:cây|vườn|ruộng|lá|quả|trái|gốc|củ) (?:điều(?! trị| kiện| chỉnh| hòa)|nhãn(?! thuốc| mác)|vải|hành|lạc|"
    r"mít|ổi|chanh|tỏi|sắn|mía|mai))(?!\w)"
)
# Gõ không dấu: chỉ tính khi đi sau chữ cây / vườn / ruộng. Bỏ "tỏi, ổi, vải, nhãn, chè, sắn" vì trùng "vườn tôi", "cây vài lá"...
_UNLISTED_PLANTS_FOLDED = re.compile(
    r"(?<!\w)(?:cay|vuon|ruong) (?:buoi(?! sang| trua| chieu| toi| nay)|quyt|chuoi|chom chom|mang cut|dua luoi|rau muong|rau cai|khoai mi|khoai lang|cao su|"
    r"du du|hoa lan|hoa cuc|ca tim|dau phong|dau xanh|mit|chanh|mia)(?!\w)"
)
# "Vỏ chuối ủ phân", "bánh dầu đậu phộng" là đồ bón, không phải cây đang hỏi
_PLANT_LEFTOVERS = re.compile(r"(?<!\w)(?:vỏ|bã|xác|bánh dầu|khô dầu|vo|xac|banh dau|kho dau) (?:quả |trái )?\w+(?: \w+)?")


def names_unlisted_plant(disease_code: Optional[str], message: str) -> bool:
    """True nếu câu hỏi nói về cây khác cây của mã bệnh, kể cả cây ngoài danh mục. Câu có nhắc cây của mã thì False."""
    if message_mentions_other_crop(disease_code, message):
        return True
    if not disease_code or "___" not in disease_code or not message:
        return False
    norm, folded, has_diacritics = _prepare_message(message)
    prefix = disease_code.split("___", 1)[0]
    if _plant_in_message(_PLANT_PREFIX_NAMES.get(prefix, prefix.replace("_", " ")), norm, folded, has_diacritics):
        return False
    return _UNLISTED_PLANTS.search(norm) is not None


def pick_plan_for_message(
    plans: Optional[List[Dict[str, Any]]], message: str
) -> Tuple[Optional[Dict[str, Any]], str]:
    """Trả về (kế hoạch được chọn hoặc None, lý do: single / title_match / plant_match / many / none)."""
    items = [p for p in (plans or []) if isinstance(p, dict) and p.get("id")]
    if not items:
        return None, NONE
    if len(items) == 1:
        # Không chắc là cây khác thì vẫn giữ kế hoạch duy nhất để giữ nguyên ngày thu hoạch nhỏ hơn
        if message_mentions_other_crop(str(items[0].get("plant_name") or ""), message):
            return None, NONE
        return items[0], SINGLE
    # Gọi đúng tên một kế hoạch ("Vườn thử hôm nay làm gì?") thì chắc hơn đoán theo loại cây
    folded = f" {fold_text(message)} "
    titled = [p for p in items if len(fold_text(str(p.get("title") or ""))) >= 5
              and f" {fold_text(str(p.get('title')))} " in re.sub(r"[^\w\s]", " ", folded)]
    if len(titled) == 1:
        return titled[0], TITLE_MATCH
    matched = [p for p in items if _own_plant_in_message(str(p.get("plant_name") or ""), message)]
    if len(matched) == 1:
        return matched[0], PLANT_MATCH
    return None, MANY
