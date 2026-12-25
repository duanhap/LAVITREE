"""
Chọn nguồn và đoạn trích khớp với câu trả lời (người dùng báo 23/12).

Hỏi "chuẩn VietGAP là gì" mà dưới câu trả lời lại trích triệu chứng đốm cháy lá dâu tây: sổ tay của bệnh đang nói tới
được tra sẵn mỗi lượt, rồi gắn hết vào câu trả lời dù câu đó không dùng. Đoạn trích lại luôn là 220 chữ đầu bài, nên hỏi
nguyên nhân vẫn thấy triệu chứng. Đo trên chat thật: đoạn không liên quan trùng 0-7% cụm hai chữ, đoạn đúng từ 13%.
"""

import re
import unicodedata
from typing import Any, Dict, Iterable, List, Set

EXCERPT_CHARS = 220
MIN_FIT = 0.10
# Câu hỏi không nói gì tới cây bệnh (chào hỏi, VietGAP là gì, thời tiết): chỉ giữ nguồn gần như được chép lại
MIN_FIT_OFF_TOPIC = 0.40

_ABOUT_PLANT_HEALTH = re.compile(
    r"(?<!\w)(?:bệnh|nấm|sâu|rầy|nhện|rệp|vi khuẩn|vi rút|virus|triệu chứng|dấu hiệu|nguyên nhân|lây|chữa|trị|phòng|"
    r"thuốc|phun|xịt|bón|tưới|tỉa|chăm|kế hoạch|lá|đốm|vết|héo|úa|thối|cháy|mốc|xoăn|"
    r"benh|nam|sau|ray|trieu chung|nguyen nhan|lay|chua|tri|phong|thuoc|phun|xit|bon|tuoi|tia|cham|ke hoach|la bi|dom|heo|thoi|chay|moc)(?!\w)",
    re.IGNORECASE,
)
_WORD = re.compile(r"[^\W_]+")
# Chữ chỉ tiếng Việt có. Tiếng Việt thường có trên 10% chữ loại này; tài liệu tiếng Anh gần như không có.
_VIETNAMESE = re.compile(r"[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉĩịọỏốồổỗộớờởỡợụủũứừửữựỳỵỷỹ]", re.IGNORECASE)


def _bigrams(text: str) -> Set[str]:
    words = _WORD.findall(unicodedata.normalize("NFC", text or "").lower())
    return {f"{a} {b}" for a, b in zip(words, words[1:])}


def _clean(text: str) -> str:
    text = re.sub(r"(?m)^\s*#{1,6}\s*", "", unicodedata.normalize("NFC", text or ""))
    return text.replace("**", "").strip()


def _passages(text: str) -> List[str]:
    """Các đoạn liền nhau, bắt đầu ở đầu câu, không dài quá EXCERPT_CHARS (câu đơn dài hơn thì cắt như cũ)."""
    sentences = [s.strip() for s in re.split(r"(?<=[.!?;])\s+|\n+", text) if len(s.strip()) > 1]
    result = []
    for i, sentence in enumerate(sentences):
        passage = sentence
        for nxt in sentences[i + 1:]:
            if len(passage) + 1 + len(nxt) > EXCERPT_CHARS:
                break
            passage += " " + nxt
        result.append(passage)
    return result


def _is_foreign(text: str) -> bool:
    return len(_VIETNAMESE.findall(text)) < 0.01 * len(text)


def _shorten(passage: str) -> str:
    if len(passage) <= EXCERPT_CHARS:
        return passage
    return passage[:EXCERPT_CHARS].rsplit(" ", 1)[0] + "..."


def fit_citations(citations: Iterable[Dict[str, Any]], question: str, answer: str) -> List[Dict[str, Any]]:
    """
    Bỏ nguồn mà câu trả lời không dùng tới; nguồn còn lại thì trích đúng đoạn gần câu hỏi và câu trả lời nhất.
    Trả bản sao, không sửa danh sách gốc (full_text vẫn cần để đối chiếu liều).
    """
    asked, said = _bigrams(question), _bigrams(answer)
    needed = MIN_FIT if _ABOUT_PLANT_HEALTH.search(unicodedata.normalize("NFC", question or "")) else MIN_FIT_OFF_TOPIC
    kept = []
    for citation in citations:
        text = _clean(citation.get("full_text") or citation.get("excerpt") or "")
        if text and _is_foreign(text):
            # Tài liệu tiếng Anh, câu trả lời tiếng Việt: so chữ luôn ra 0. Hỏi về cây bệnh thì giữ, trích đầu bài như cũ;
            # thà hiện thừa một nguồn đã tra còn hơn nói theo tài liệu mà không ghi nguồn.
            if needed == MIN_FIT:
                kept.append({**citation, "excerpt": _shorten(" ".join(text.split()))})
            continue
        best, best_score, best_fit = "", -1.0, 0.0
        for passage in _passages(text):
            shown = _shorten(passage)
            words = _bigrams(shown)
            if not words:
                continue
            in_answer = len(words & said)
            # Cộng 6 để tiêu đề ngắn ("Triệu chứng bệnh") không thắng một đoạn có nội dung
            score = (in_answer + 2 * len(words & asked)) / (len(words) + 6)
            if score > best_score:
                best, best_score, best_fit = shown, score, in_answer / len(words)
        if best and best_fit >= needed:
            kept.append({**citation, "excerpt": best})
    return kept


def with_original_links(citations: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Bài Sổ tay viết lại từ tài liệu nào thì hiện link tài liệu đó ngay sau (chủ dự án chọn 25/12: "đề xuất cả 2 link")."""
    citations = [dict(c) for c in citations]
    seen = {c.get("source_id") for c in citations}
    result = []
    for citation in citations:
        originals = citation.pop("also_sources", None) or []
        result.append(citation)
        for original in originals:
            if original.get("source_id") not in seen:
                seen.add(original.get("source_id"))
                result.append(dict(original))
    return result
