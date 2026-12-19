"""
UAT 20/12 lỗi 2: người dùng đính chính tên cây ("đây là cây cà chua chứ không phải khoai tây") vì máy khám nhầm cây.

Đây là lời sửa kết quả khám, không phải yêu cầu sửa kế hoạch. Mã bệnh đang theo dõi phải đổi sang đúng cây
(khoai tây đốm vòng -> cà chua đốm vòng); cây đó không có bệnh cùng tên thì bỏ mã cũ, không giữ bệnh của cây sai.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Optional, Tuple

from app.agent.plan_autoattach import _PLANT_PREFIX_NAMES, _own_plant_in_message, fold_text

# "không phải (là) (cây/lá) ...", "chứ không phải", "đâu phải", "có phải ... đâu" (so trên chữ bỏ dấu)
_NOT = re.compile(r"(?<!\w)(?:khong\s+phai|chang\s+phai|dau\s+(?:co\s+)?phai|ko\s+phai|k\s+phai|khong\s+la)(?!\w)")
_NEGATED_SPAN = 25
_SENTENCE_END = re.compile(r"[.,;!?\n]|(?<!\w)(?:ma|chu|nhung)(?!\w)")
# Nói rõ là đang sửa kế hoạch / vườn thì để Lavi sửa kế hoạch như cũ
_PLAN_WORDS = re.compile(r"(?<!\w)(?:ke\s+hoach|lich\s+cham|ten\s+vuon)(?!\w)")


@dataclass(frozen=True)
class CropCorrection:
    right: Optional[str]  # tiền tố mã của cây đúng; None khi người dùng chỉ nói "không phải khoai tây"
    wrong: str            # tiền tố mã của cây bị nhầm

    @property
    def right_name(self) -> Optional[str]:
        return _PLANT_PREFIX_NAMES.get(self.right) if self.right else None

    @property
    def wrong_name(self) -> str:
        return _PLANT_PREFIX_NAMES.get(self.wrong, self.wrong)


def _crops(text: str) -> List[str]:
    return [prefix for prefix, name in _PLANT_PREFIX_NAMES.items() if _own_plant_in_message(name, text)]


def _split_negated(message: str) -> Tuple[str, str]:
    """(phần khẳng định, phần bị phủ định). Cắt trên câu gốc để giữ dấu."""
    words = (message or "").split()
    folded = [fold_text(w) for w in words]
    joined, offsets = "", []
    for w in folded:
        joined += " " if joined else ""
        offsets.append(len(joined))
        joined += w
    keep, negated = [], []
    spans = []
    for m in _NOT.finditer(joined):
        tail = joined[m.end():m.end() + _NEGATED_SPAN]
        stop = _SENTENCE_END.search(tail)
        spans.append((m.start(), m.end() + (stop.end() if stop else len(tail))))
    for word, start in zip(words, offsets):
        (negated if any(s <= start < e for s, e in spans) else keep).append(word)
    return " ".join(keep), " ".join(negated)


def without_negated_crop(message: str) -> str:
    """Câu đã bỏ phần "không phải khoai tây", để không gắn nhầm kế hoạch của cây bị phủ định."""
    keep, negated = _split_negated(message)
    return keep if negated and _crops(negated) else (message or "")


def find_crop_correction(message: str) -> Optional[CropCorrection]:
    """Chỉ nhận khi câu phủ định đúng một cây trong danh mục, và nêu tối đa một cây khác."""
    if not message or _PLAN_WORDS.search(fold_text(message)):
        return None
    keep, negated = _split_negated(message)
    wrong = _crops(negated) if negated else []
    if len(wrong) != 1:
        return None
    right = [c for c in _crops(keep) if c != wrong[0]]
    if len(right) > 1:
        return None
    return CropCorrection(right=right[0] if right else None, wrong=wrong[0])


def correction_in_history(history: Iterable[Dict[str, Any]]) -> Optional[CropCorrection]:
    """Lời đính chính gần nhất trong cuộc trò chuyện (web có thể vẫn gửi kèm mã bệnh cũ của ảnh)."""
    for turn in reversed(list(history or [])):
        if turn.get("role") == "user":
            found = find_crop_correction(str(turn.get("content") or ""))
            if found:
                return found
    return None


def corrected_code(code: Optional[str], correction: CropCorrection, valid_codes: Iterable[str]) -> Optional[str]:
    """Mã bệnh sau đính chính. Mã không thuộc cây bị nhầm thì giữ nguyên; không có bệnh cùng tên thì None."""
    if not code or "___" not in code:
        return code
    prefix, suffix = code.split("___", 1)
    if prefix != correction.wrong:
        return code
    if not correction.right:
        return None
    wanted = f"{correction.right}___{suffix}"
    return wanted if wanted in set(valid_codes) else None
