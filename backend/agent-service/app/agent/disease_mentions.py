"""
UAT Gemini 14/12 (loi-code/20, P0-2): nhận ra tên bệnh người dùng (hoặc câu trả lời) nói bằng tiếng Việt.

Dùng để:
- câu hỏi nêu rõ bệnh ("bị mốc sương thì dùng thuốc gì") ghi đè bệnh đang theo dõi trong phiên;
- lấy bệnh của kết luận cuối khi chọn ảnh mẫu và ghi bộ nhớ.

Bảo thủ: nêu từ hai bệnh trở lên, hoặc không biết là cây nào mà tên bệnh có ở nhiều cây, thì trả None
(giữ nguyên bệnh đang theo dõi).
"""

from __future__ import annotations

import re
import unicodedata
from typing import Dict, List, Optional, Tuple

from app.agent.crop_diseases import crop_diseases_named

# Tên bệnh (đã chuẩn hóa chữ thường) -> hậu tố mã bệnh. Tên dài đặt trước để "mốc sương" không bị
# "mốc lá" bắt nhầm.
_DISEASE_NAMES: List[Tuple[str, str]] = [
    ("mốc sương", "Late_blight"),
    ("sương mai", "Late_blight"),
    ("héo xanh sương mai", "Late_blight"),
    # Đặt trước "đốm vòng". "Đốm mắt chim" là tên cũ trên web, nông dân vẫn có thể gõ lại
    ("đốm vòng đồng tâm corynespora", "Target_Spot"),
    ("đốm vòng", "Early_blight"),
    ("cháy lá sớm", "Early_blight"),
    ("úa sớm", "Early_blight"),
    ("đốm mục tiêu", "Target_Spot"),
    ("đốm mắt chim", "Target_Spot"),
    ("đốm lá corynespora", "Target_Spot"),
    ("target spot", "Target_Spot"),
    ("đốm vi khuẩn", "Bacterial_spot"),
    ("đốm lá septoria", "Septoria_leaf_spot"),
    ("đốm lá nhỏ", "Septoria_leaf_spot"),
    ("mốc lá", "Leaf_Mold"),
    ("nấm mốc lá", "Leaf_Mold"),
    ("xoăn vàng lá", "Tomato_Yellow_Leaf_Curl_Virus"),
    ("vàng xoăn lá", "Tomato_Yellow_Leaf_Curl_Virus"),
    ("khảm lá", "Tomato_mosaic_virus"),
    ("nhện đỏ", "Spider_mites Two-spotted_spider_mite"),
    ("gỉ sắt", "Common_rust_"),
    ("cháy lá lớn", "Northern_Leaf_Blight"),
    ("đốm lá xám", "Cercospora_leaf_spot Gray_leaf_spot"),
]

# Từ chỉ cây -> tiền tố mã
_PLANTS: List[Tuple[str, str]] = [
    ("cà chua", "Tomato"),
    ("khoai tây", "Potato"),
    ("ngô", "Corn_(maize)"),
    ("bắp", "Corn_(maize)"),
    ("ớt chuông", "Pepper,_bell"),
    ("ớt", "Pepper,_bell"),
]

# Mã hợp lệ theo từng hậu tố (chỉ các lớp model có)
_CODES_BY_SUFFIX: Dict[str, List[str]] = {
    "Late_blight": ["Tomato___Late_blight", "Potato___Late_blight"],
    "Early_blight": ["Tomato___Early_blight", "Potato___Early_blight"],
    "Target_Spot": ["Tomato___Target_Spot"],
    "Bacterial_spot": ["Tomato___Bacterial_spot", "Pepper,_bell___Bacterial_spot", "Peach___Bacterial_spot"],
    "Septoria_leaf_spot": ["Tomato___Septoria_leaf_spot"],
    "Leaf_Mold": ["Tomato___Leaf_Mold"],
    "Tomato_Yellow_Leaf_Curl_Virus": ["Tomato___Tomato_Yellow_Leaf_Curl_Virus"],
    "Tomato_mosaic_virus": ["Tomato___Tomato_mosaic_virus"],
    "Spider_mites Two-spotted_spider_mite": ["Tomato___Spider_mites Two-spotted_spider_mite"],
    "Common_rust_": ["Corn_(maize)___Common_rust_"],
    "Northern_Leaf_Blight": ["Corn_(maize)___Northern_Leaf_Blight"],
    "Cercospora_leaf_spot Gray_leaf_spot": ["Corn_(maize)___Cercospora_leaf_spot Gray_leaf_spot"],
}

_NEGATION = re.compile(r"(?:không\s+phải|chẳng\s+phải|không\s+bị|đâu\s+phải)\s+(?:là\s+)?(?:bệnh\s+)?$")


def _norm(text: Optional[str]) -> str:
    return re.sub(r"\s+", " ", (text or "").lower()).strip()


def _fold(text: str) -> str:
    t = unicodedata.normalize("NFD", text)
    return "".join(c for c in t if unicodedata.category(c) != "Mn").replace("đ", "d")


# Bỏ dấu thì trùng nghĩa khác ("mốc lá" / "mọc lá") nên câu không dấu không nhận các tên này
_AMBIGUOUS_FOLDED = {"moc la"}
_FOLDED_NAMES = [(f, suffix) for f, suffix in ((_fold(n), s) for n, s in _DISEASE_NAMES) if f not in _AMBIGUOUS_FOLDED]
_FOLDED_NEGATION = re.compile(r"(?:khong|ko|chang|dau)\s+(?:phai|bi)\s+(?:la\s+)?(?:benh\s+)?$")


def _word_in(text: str, phrase: str) -> List[int]:
    """Vị trí các lần xuất hiện đủ chữ (không khớp giữa chữ)."""
    out = []
    for m in re.finditer(re.escape(phrase), text):
        before = text[m.start() - 1] if m.start() > 0 else " "
        after = text[m.end()] if m.end() < len(text) else " "
        if not before.isalnum() and not after.isalnum():
            out.append(m.start())
    return out


def mentioned_suffixes(text: Optional[str]) -> List[str]:
    """Hậu tố bệnh được nêu khẳng định (bỏ qua "không phải mốc sương"), theo thứ tự xuất hiện, không trùng."""
    t = _norm(text)
    if not t:
        return []
    taken: List[Tuple[int, int]] = []
    found: List[Tuple[int, str]] = []
    names, negation = (_FOLDED_NAMES, _FOLDED_NEGATION) if t.isascii() else (_DISEASE_NAMES, _NEGATION)
    for phrase, suffix in names:
        for pos in _word_in(t, phrase):
            end = pos + len(phrase)
            if any(pos < e and end > s for s, e in taken):
                continue  # đã nằm trong một tên dài hơn
            taken.append((pos, end))
            if negation.search(t[max(0, pos - 25):pos]):
                continue
            found.append((pos, suffix))
    ordered: List[str] = []
    for _, suffix in sorted(found):
        if suffix not in ordered:
            ordered.append(suffix)
    return ordered


def _plant_prefix(text: str) -> Optional[str]:
    plain = text.isascii()
    prefixes = {prefix for word, prefix in _PLANTS if _word_in(text, _fold(word) if plain else word)}
    return next(iter(prefixes)) if len(prefixes) == 1 else None


def _plain_sentences(text: Optional[str]) -> str:
    """Các câu gõ không dấu nằm trong một đoạn lẫn câu có dấu; rỗng khi cả đoạn cùng một kiểu."""
    t = _norm(text)
    return "" if t.isascii() else ". ".join(s for s in re.split(r"[.!?\n]\s*", t) if s.strip() and s.isascii())


def disease_from_text(text: Optional[str], current_code: Optional[str] = None) -> Optional[str]:
    """
    Mã bệnh người dùng nêu rõ trong câu, hoặc None khi không nêu / mơ hồ.
    Cây lấy từ câu; câu không nói cây thì lấy cây của bệnh đang theo dõi (current_code).
    """
    suffixes = mentioned_suffixes(text)
    crops, by_crop = crop_diseases_named(text, current_code)
    if by_crop:
        # Nêu nhiều cây hoặc nhiều bệnh thì là mơ hồ. "Gỉ sắt" nằm trong cả hai bảng nên không tính là bệnh thứ hai
        code = next(iter(by_crop))
        same = {code.split("___", 1)[1]} | ({"Common_rust_"} if code == "Apple___Cedar_apple_rust" else set())
        return code if len(by_crop) == 1 and len(crops) <= 1 and set(suffixes) <= same else None
    plain = _plain_sentences(text)
    if not suffixes and plain:
        # Câu nhờ gõ không dấu ghép với câu trả lời có dấu từ hộp chọn: đọc riêng phần không dấu
        return disease_from_text(plain, current_code)
    if len(suffixes) != 1:
        return None
    candidates = _CODES_BY_SUFFIX.get(suffixes[0], [])
    if len(candidates) == 1:
        # "Táo bị đốm vòng": tên này trong danh mục chỉ có ở cây khác thì không gán
        other_crop = crops and not _norm(text).isascii() and candidates[0].split("___", 1)[0] not in crops
        return None if other_crop else candidates[0]
    prefix = _plant_prefix(_norm(text))
    if prefix is None and current_code and "___" in current_code:
        prefix = current_code.split("___", 1)[0]
    if prefix is None:
        return None
    return next((c for c in candidates if c.startswith(prefix + "___")), None)


def final_disease_code(
    main_code: Optional[str],
    looked_up_codes: List[str],
    disease_names: Dict[str, str],
    final_answer: Optional[str],
) -> Optional[str]:
    """
    P0-1: bệnh của KẾT LUẬN cuối lượt.
    1. Mã chính của lượt (ảnh, kế hoạch, người dùng nêu) nếu có.
    2. Trong các bệnh đã tra, bệnh được nhắc tên trong câu trả lời (tra sau cùng thắng).
    3. Bệnh tra sau cùng.
    4. Bệnh câu trả lời nêu tên (khi không tra gì).
    """
    if main_code:
        return main_code
    answer = _norm(final_answer)
    if looked_up_codes:
        affirmed = set(mentioned_suffixes(answer))
        first_pos: Dict[str, int] = {}
        for code in dict.fromkeys(looked_up_codes):
            positions: List[int] = []
            name = _norm(disease_names.get(code))
            if name:
                positions += [p for p in _word_in(answer, name) if not _NEGATION.search(answer[max(0, p - 25):p])]
            suffix = code.split("___", 1)[-1]
            if suffix in affirmed:
                positions += [
                    p for phrase, sfx in _DISEASE_NAMES if sfx == suffix
                    for p in _word_in(answer, phrase)
                    if not _NEGATION.search(answer[max(0, p - 25):p])
                ]
            if positions:
                first_pos[code] = min(positions)
        if first_pos:
            # Câu trả lời thường mở đầu bằng kết luận: bệnh được nêu (khẳng định) sớm nhất
            return min(first_pos, key=lambda c: first_pos[c])
        return looked_up_codes[-1]
    return disease_from_text(final_answer)


# Ảnh mẫu chỉ giúp khi bà con đang nhận mặt bệnh. Câu hỏi thuốc, thời tiết, kế hoạch mà kèm ảnh thì khung chat dài vô ích.
_ASKS_LOOK = re.compile(
    r"(?<!\w)(?:triệu chứng|dấu hiệu|nhận biết|nhận dạng|phân biệt|trông (?:như|thế|ra|giống)|nhìn (?:như|thế|ra|giống)|"
    # "ảnh hưởng", "tình hình", "hình như" không phải xin xem ảnh
    r"ảnh(?! hưởng)|(?<!tình )hình(?! như| thức| thành)|giống (?:bệnh|vậy|thế)|"
    r"bệnh gì|bị gì|bị sao|có phải (?:là|bị|bệnh|nấm|do)|phải bệnh|"
    r"trieu chung|dau hieu|nhan biet|phan biet|benh gi|bi gi|bi sao|co phai (?:la|bi|benh|nam|do))(?!\w)",
    re.IGNORECASE,
)
# Đang lo việc phải làm (thuốc, liều, lịch, thời tiết, hái...), so trên câu bỏ dấu
_ASKS_ACTION = re.compile(
    r"(?<!\w)(?:ke hoach|lich|thuoc|lieu|pha|phun|xit|tri|chua (?:benh|duoc|khoi|the nao|sao|cach nao)|cach chua|cach ly|mua|troi|thoi tiet|"
    r"thu hoach|hai|be|bon|tuoi|cat|tia|nho|chat|don|lay|phong|ngua|vi sao|tai sao|nguyen nhan|lam gi|lam sao|xu ly|khac phuc|doi|"
    r"an duoc|ban duoc|gia)(?!\w)"
)
_DESCRIBES_LOOK = re.compile(
    r"(?<!\w)(?:đốm|vết|úa|héo|thối|vàng lá|lá vàng|cháy lá|xoăn|phấn|lông tơ|dom|vet|heo|thoi|vang la|xoan)(?!\w)", re.IGNORECASE
)


def wants_reference_images(message: str, named_disease: Optional[str] = None) -> bool:
    """Hỏi cách nhận mặt bệnh, hoặc đang tả vết bệnh mà chưa biết tên: kèm ảnh mẫu để so. Còn lại thì không."""
    text = unicodedata.normalize("NFC", message or "")
    if _ASKS_LOOK.search(text):
        return True
    return not named_disease and bool(_DESCRIBES_LOOK.search(text)) and not _ASKS_ACTION.search(_fold(_norm(text)))


def pick_reference_images(
    images_by_code: Dict[str, List[Dict[str, object]]],
    code: Optional[str],
    limit: int = 3,
) -> List[Dict[str, object]]:
    """Ảnh mẫu của đúng bệnh kết luận, bỏ trùng đường dẫn và trùng chú thích, tối đa `limit` ảnh."""
    if not code:
        return []
    out: List[Dict[str, object]] = []
    seen_urls, seen_captions = set(), set()
    for img in images_by_code.get(code, []):
        url = str(img.get("image_url") or "").strip()
        caption = _norm(str(img.get("caption") or ""))
        if not url or url in seen_urls or (caption and caption in seen_captions):
            continue
        seen_urls.add(url)
        if caption:
            seen_captions.add(caption)
        out.append(img)
        if len(out) >= limit:
            break
    return out


# Người dùng đang tả vết bệnh nhìn thấy, chưa nói tên bệnh
_SYMPTOM = re.compile(
    r"(?<!\w)(?:dom|vet|vang la|la vang|vang het|xoan|quan la|heo (?:la|ngon|ru|xanh|dan)|bi heo|bi thoi|thoi (?:la|qua|trai|re|goc|than)|bi moc|len moc|chay la|kho la|rung la|lung lo|phan trang|bi nam)(?!\w)"
    r"|(?<!\w)(?:bi|benh)\s+(?:gi|sao|j)(?!\w)"
)


def describes_symptoms(text: Optional[str]) -> bool:
    return bool(_SYMPTOM.search(_fold(_norm(text))))


def bi_means_affected(text: Optional[str]) -> bool:
    """"ca chua bi moc suong" gõ không dấu: "bi" là "bị", không phải giống cà chua bi (UAT 23/12)."""
    t = _plain_sentences(text) or _norm(text)
    return t.isascii() and re.search(r"(?<!\w)bi\s+(?:benh\s+)?(?:moc|dom|vang|heo|thoi|xoan|chay|ri|gi|nhen|sau|ray|nam|kham|phan)(?!\w)", t) is not None


# Tên khác của cùng một bệnh trong tài liệu -> tên ghi trên Sổ tay và ảnh mẫu
_OTHER_NAMES = {
    "Corn_(maize)___Northern_Leaf_Blight": ("đốm lá lớn", "cháy lá lớn"),
}


def with_app_name(answer: str, disease_code: Optional[str]) -> str:
    """23/12: Lavi viết "đốm lá lớn" bên trên ảnh ghi "cháy lá lớn", người dùng tưởng là hai bệnh. Ghi cả hai tên một lần."""
    other, name = _OTHER_NAMES.get(disease_code or "", ("", ""))
    if not other or name in unicodedata.normalize("NFC", answer).lower():
        return answer
    return re.sub(rf"(?<!\w){other}(?!\w)", f"{name} (còn gọi là {other})", answer, count=1, flags=re.IGNORECASE)
