"""
Chặn câu trả lời vỡ chữ. Gemini Flash-Lite đôi khi chèn chữ cái hệ khác vào giữa từ tiếng Việt ("Xuعt hiệف", "Xuด hiện"),
nông dân không đọc được (lộ ra khi chấm lại 78 câu ngày 26/12/2026, sổ tay thì sạch).
Gặp thì cho mô hình viết lại; hết lượt vẫn hỏng thì bỏ câu hỏng, không để người dùng nhìn thấy.
"""
import json
import re
import unicodedata
from typing import Any, Iterable, List, Set

from app.agent.guardrails import DRAFT_RECOMMENDATION_TAG, split_stream_ready_segments

MAX_REWRITES = 2
# Đo 26/12 với Gemini thật: đổi nhiệt độ hay chỉ nhắc viết đúng chính tả thì vẫn hỏng khoảng một nửa số lần,
# hầu như luôn ở chữ "Xuất hiện" đầu dòng, nên phải bảo mô hình tránh hẳn chữ đó
REWRITE_NOTE = (
    "LƯU Ý CHÍNH TẢ: lần viết trước bị lẫn chữ cái của ngôn ngữ khác vào giữa từ. "
    "Viết lại toàn bộ bằng tiếng Việt có dấu, chỉ dùng chữ cái Latinh. "
    "TUYỆT ĐỐI KHÔNG dùng từ \"xuất hiện\"; thay bằng \"có\" hoặc \"thấy\" (ví dụ \"- Có các đốm nâu\")."
)

# Từ 3 chữ cái Latinh có dấu lạ (ṭ, ġ, ĥ...) trở lên mới tính, vì tên riêng nước ngoài có thể có một, hai chữ
MIN_ODD_LATIN = 3
# Bỏ câu hỏng xong mà còn ít hơn chừng này chữ thì coi như không có câu trả lời
MIN_KEPT_CHARS = 40
_FOREIGN_RANGES = (
    "\u0400-\u1aaf\u1b00-\u1cff"  # Kirin, Do Thái, Ả Rập, Ấn, Thái, Hangul Jamo...
    "\u1d00-\u1dbf"  # chữ hoa nhỏ phiên âm (ᴜ)
    "\u2c00-\u2c5f\u2c80-\u2dff\u3040-\u9fff\ua000-\ua6ff\uac00-\ud7ff"  # Nhật, Trung, Hàn...
    "\ue000-\uf8ff\uf900-\ufdff\ufe70-\ufefe"  # vùng riêng, dạng trình bày Ả Rập
    "\uff21-\uff3a\uff41-\uff5a\uff66-\uffdc\ufffd"  # chữ toàn khổ, ký tự hỏng
)
_FOREIGN = re.compile(f"[{_FOREIGN_RANGES}]")
# "Xu?? hiện" chỉ có thể là "Xuất hiện": nối lại luôn, khỏi gọi mô hình lần nữa
_BROKEN_XUAT = re.compile(rf"\b([Xx])u(?=\S{{0,3}}[{_FOREIGN_RANGES}])\S{{1,5}}(?=\s+hiện\b)")
# Đang chạy chữ mà mới tới "Xuع" hoặc "Xuع hi": chờ thêm mới biết nối được không
_MAYBE_XUAT = re.compile(rf"\b[Xx]u(?=\S{{0,3}}[{_FOREIGN_RANGES}])\S{{1,5}}(?:\s+(?:h|hi|hiệ)?)?$")
# Chữ Hy Lạp dùng thật trong tài liệu (TEF1α, β, µm); chữ khác (υ, ο, ν) là lẫn vào
_GREEK_OK = set("αβγδλμπσωΔΩ")
_VIETNAMESE = set("aăâbcdđeêghiklmnoôơpqrstuưvxyfjwz")
_TONES = set("\u0300\u0301\u0303\u0309\u0323")


class GarbledTextError(Exception):
    """Mô hình vừa viết ra chữ vỡ, cần viết lại lượt này."""


def _is_odd_latin(char: str) -> bool:
    if ord(char) < 0x0100 and char.lower() != "ç" or not char.isalpha():
        return False
    marks = unicodedata.normalize("NFD", char.lower())
    if not ("a" <= marks[0] <= "z" or marks[0] in _VIETNAMESE):
        return unicodedata.name(char, "").startswith("LATIN")
    base = unicodedata.normalize("NFC", "".join(c for c in marks if c not in _TONES))
    return base not in _VIETNAMESE or (len(marks) > 1 and marks[0] not in "aeiouy")


def repair(text: str) -> str:
    return _BROKEN_XUAT.sub(r"\1uất", unicodedata.normalize("NFC", text or ""))


def must_rewrite(text: str, known: Set[str] = frozenset(), partial: bool = False) -> bool:
    """Còn chữ vỡ sau khi đã nối lại những chữ chắc chắn. partial: chữ đang chạy ra dở dang."""
    text = repair(text)
    return is_garbled(_MAYBE_XUAT.sub("", text) if partial else text, known)


def known_letters(texts: Iterable[str]) -> Set[str]:
    """Chữ lạ có sẵn trong câu hỏi hoặc tài liệu đã tra thì mô hình được nhắc lại."""
    joined = unicodedata.normalize("NFC", " ".join(str(t) for t in texts if t))
    return {c for c in joined if ord(c) >= 0x80}


def is_garbled(text: str, known: Set[str] = frozenset()) -> bool:
    text = unicodedata.normalize("NFC", text or "")
    if text.isascii():
        return False
    odd = 0
    for char in text:
        if char in known or ord(char) < 0x80:
            continue
        if _FOREIGN.match(char):
            return True
        if "\u0370" <= char <= "\u03ff" and char.isalpha() and char not in _GREEK_OK:
            return True
        if _is_odd_latin(char):
            odd += 1
            if odd >= MIN_ODD_LATIN:
                return True
    return False


def has_garbled_args(function_calls: Iterable[Any], known: Set[str] = frozenset()) -> bool:
    """Chữ vỡ trong tham số công cụ sẽ vào thẳng thẻ kế hoạch hoặc câu tra cứu."""
    for call in function_calls:
        try:
            args = json.dumps(dict(getattr(call, "args", None) or {}), ensure_ascii=False, default=str)
        except (TypeError, ValueError):
            continue
        if is_garbled(args, known):
            return True
    return False


def drop_garbled_segments(text: str, known: Set[str] = frozenset()) -> str:
    """Bỏ từng câu hỏng, giữ các câu đọc được. Trả "" khi phần còn lại không đủ thành câu trả lời."""
    text = repair(text) if is_garbled(text, known) else text
    if not is_garbled(text, known):
        return text
    segments: List[str] = split_stream_ready_segments(text, flush=True)[0]
    # Chữ Latinh dấu lạ chỉ lộ khi gộp cả bài, nên lúc đã biết bài hỏng thì một chữ lạ cũng bỏ câu đó
    kept = [
        s for s in segments
        if not is_garbled(s, known)
        and not any(c not in known and _is_odd_latin(c) for c in unicodedata.normalize("NFC", s))
    ]
    result = re.sub(r"\n{3,}", "\n\n", "".join(kept)).strip()
    return result if len(result.replace(DRAFT_RECOMMENDATION_TAG, "").strip()) >= MIN_KEPT_CHARS else ""
