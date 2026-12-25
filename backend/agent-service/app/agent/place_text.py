"""Nhận ra địa điểm người dùng nói trong câu ("lập kế hoạch cà chua ở Đà Lạt").

UAT 20/12 lỗi 6: nhờ tạo kế hoạch ở Đà Lạt thì Lavi chép địa điểm Thái Bình của kế hoạch cũ đang gắn vào
cuộc trò chuyện. Địa điểm người dùng nói rõ trong câu phải thắng địa điểm của kế hoạch khác.
"""
import re
import unicodedata
from typing import List, Optional, Tuple

# 34 tỉnh, thành sau sáp nhập 2025, các tỉnh cũ vẫn còn quen gọi, và các vùng trồng rau, hoa, quả hay được nhắc.
_PLACES = [
    "Hà Nội", "Huế", "Đà Nẵng", "Hải Phòng", "Cần Thơ", "Hồ Chí Minh", "Sài Gòn",
    "Lai Châu", "Điện Biên", "Sơn La", "Lạng Sơn", "Quảng Ninh", "Thanh Hóa", "Nghệ An", "Hà Tĩnh", "Cao Bằng",
    "Tuyên Quang", "Lào Cai", "Thái Nguyên", "Phú Thọ", "Bắc Ninh", "Hưng Yên", "Ninh Bình", "Quảng Trị",
    "Quảng Ngãi", "Gia Lai", "Khánh Hòa", "Lâm Đồng", "Đắk Lắk", "Đồng Nai", "Tây Ninh", "Vĩnh Long",
    "Đồng Tháp", "Cà Mau", "An Giang",
    "Hà Giang", "Yên Bái", "Bắc Kạn", "Bắc Giang", "Hòa Bình", "Vĩnh Phúc", "Hải Dương", "Thái Bình", "Hà Nam",
    "Nam Định", "Quảng Bình", "Quảng Nam", "Kon Tum", "Bình Định", "Phú Yên", "Ninh Thuận", "Bình Thuận",
    "Đắk Nông", "Bình Phước", "Bình Dương", "Bà Rịa", "Vũng Tàu", "Long An", "Tiền Giang", "Bến Tre",
    "Trà Vinh", "Sóc Trăng", "Hậu Giang", "Kiên Giang", "Bạc Liêu", "Thừa Thiên Huế",
    "Đà Lạt", "Bảo Lộc", "Đơn Dương", "Đức Trọng", "Lạc Dương", "Mộc Châu", "Sa Pa", "Sapa", "Buôn Ma Thuột",
    "Pleiku", "Củ Chi", "Hóc Môn", "Đông Anh", "Mê Linh", "Văn Giang", "Tây Nguyên",
]


def _fold(text: str) -> str:
    text = unicodedata.normalize("NFD", text or "").lower().replace("đ", "d")
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    return " ".join(re.sub(r"[^a-z0-9]+", " ", text).split())


_FOLDED: List[Tuple[str, str]] = sorted(((_fold(p), p) for p in _PLACES), key=lambda x: -len(x[0]))


def places_in_text(text: str) -> List[str]:
    """Các địa điểm có trong câu, theo thứ tự xuất hiện, không lặp."""
    folded = f" {_fold(text)} "
    found: List[Tuple[int, str]] = []
    taken: List[Tuple[int, int]] = []
    for key, name in _FOLDED:
        for m in re.finditer(rf" {re.escape(key)} ", folded):
            start, end = m.start(), m.end()
            if any(start < e and s < end for s, e in taken):
                continue
            taken.append((start, end))
            found.append((start, name))
    seen, out = set(), []
    for _, name in sorted(found):
        if name not in seen:
            seen.add(name)
            out.append(name)
    return out


# "không phải (ở) X", "chứ không ở X", "đổi từ X sang Y": X là nơi cũ
_REJECTED = r"(?<!\w)(?:(?:khong|ko|dau|chang|dung) (?:phai |co )?(?:o |la |tai )?(?:tinh )?|(?:khong|ko) phai (?:la )?(?:vuon )?(?:o |tai ))"


def place_from_text(text: str) -> Optional[str]:
    """Một địa điểm duy nhất người dùng nêu trong câu; nêu hai nơi khác nhau thì không đoán. "Không phải Đà Nẵng mà là Hưng Yên" là Hưng Yên."""
    folded = _fold(text)
    names = [n for n in places_in_text(text) if not re.search(
        _REJECTED + re.escape(_fold(n)) + r"(?!\w)|(?<!\w)tu (?:tinh )?" + re.escape(_fold(n)) + r" (?:sang|qua|thanh)(?!\w)", folded)]
    return names[0] if len(names) == 1 else None


def same_place(a: Optional[str], b: Optional[str]) -> bool:
    fa, fb = _fold(a or ""), _fold(b or "")
    return bool(fa and fb) and (fa in fb or fb in fa)


# "vườn này ở Khoái Châu": nơi ngoài danh sách chỉ nhận khi viết hoa, vì "vườn ở gần nhà" cũng cùng dạng câu
_UNLISTED = re.compile(
    r"(?<!\w)(?:vườn|vường|ruộng|rẫy|đất|nhà|tôi|tui|mình|em)(?: \w+){0,4}? (?:ở|tại|dưới|trên) (?:tỉnh |huyện |xã )?"
    r"((?-i:[A-ZĐÀ-Ỹ])\w*(?: (?-i:[A-ZĐÀ-Ỹ])\w*){1,3})", re.IGNORECASE)


def own_place_from_text(text: str) -> Optional[str]:
    """Nơi trồng người dùng nói là của mình, kể cả xã, huyện ngoài danh sách."""
    listed = place_from_text(text)
    if listed or places_in_text(text):
        return listed
    m = _UNLISTED.search(unicodedata.normalize("NFC", text or ""))
    return m.group(1) if m else None


def drop_places(text: str) -> str:
    """Bỏ các tên tỉnh, thành (kèm chữ "ở") khỏi câu, gõ có dấu hay không dấu đều bỏ."""
    for name in places_in_text(text):
        both = "|".join(r"\s+".join(map(re.escape, form.split())) for form in (name, _fold(name)))
        text = re.sub(rf"(?:,\s*)?(?:(?<!\w)(?:ở|tại|o|tai)\s+)?(?:(?:tỉnh|tp|thành phố|tinh|thanh pho)\.?\s+)?(?<!\w)(?:{both})(?!\w)", "", text, flags=re.IGNORECASE)
    return " ".join(text.split())


_PLACE_CLAUSE = re.compile(r"(?:^|[,.])\s*ở\s+(?!(?:vườn|nhà|đây|đó|trên|dưới|ngoài|trong|chỗ|quê|lô)(?!\w))([^,.?!\n]{2,40}?)\s*(?=[,.]|$)", re.IGNORECASE)


def place_from_reply(text: str) -> Optional[str]:
    """Nơi trồng gõ tay trong hộp hỏi ("..., ở Kỳ Anh, 1 tháng nữa hái"): ngoài danh sách vẫn nhận nguyên chữ người dùng."""
    found = _PLACE_CLAUSE.findall(text or "")
    return found[0].strip() if len(found) == 1 else None
