"""
Ưu tiên nguồn khi nhiều đoạn tài liệu khớp câu hỏi ngang nhau. Chủ dự án duyệt thứ tự ngày 22/12/2026:
1. Độ khớp với câu hỏi luôn đứng đầu: chỉ đổi chỗ các đoạn có điểm sát nhau (RAG_SOURCE_TIE_RATIO).
2. Hỏi về thuốc, liều lượng: nguồn Việt Nam trước, vì thuốc được phép và khí hậu mỗi nước khác nhau.
3. Cơ quan nhà nước, viện, trường, tạp chí khoa học trước trang công ty và trang bán hàng.
4. Bài mới hơn trước. Bài không ghi ngày không bị loại, chỉ xếp sau.
Hai nguồn vẫn trái nhau thì Lavi nói rõ, xem quy tắc 16 trong prompt.
"""

from __future__ import annotations

import re
from typing import List, Tuple
from urllib.parse import urlparse

from app.rag.schema import RetrievalChunk

SCOPE_VIETNAM = "Việt Nam"
SCOPE_INTERNATIONAL = "Quốc tế"

TRUST_OFFICIAL = "Cơ quan nhà nước, viện, trường"
TRUST_OTHER = "Công ty hoặc trang tổng hợp"

# Trang quốc tế có bản tiếng Việt, người nhập hay ghi nhầm là nguồn trong nước
_INTERNATIONAL_HOSTS = ("plantix.net",)
_OFFICIAL_SUFFIXES = (".gov", ".gov.vn", ".edu", ".edu.vn", ".ac.vn")
_OFFICIAL_HOSTS = ("fao.org", "frontiersin.org")

_FULL_DATE = re.compile(r"(?<!\d)(\d{1,2})/(\d{1,2})/((?:19|20)\d{2})(?!\d)")
_MONTH_YEAR = re.compile(r"(?<![\d/])(\d{1,2})/((?:19|20)\d{2})(?!\d)")
_YEAR = re.compile(r"(?<![\d/])((?:19|20)\d{2})(?!\d)")

NO_DATE = (0, 0, 0)


def _host(url: str) -> str:
    return (urlparse((url or "").strip()).hostname or "").lower()


def _is_host(host: str, domain: str) -> bool:
    return host == domain or host.endswith("." + domain)


def resolve_scope(source_url: str, declared: str) -> str:
    """Phạm vi nguồn: theo người nhập, trừ các trang quốc tế đã biết. Rỗng = chưa rõ."""
    if any(_is_host(_host(source_url), h) for h in _INTERNATIONAL_HOSTS):
        return SCOPE_INTERNATIONAL
    return (declared or "").strip()


def source_trust(source_url: str) -> str:
    """Xét theo tên miền, vì tên cơ quan do người nhập tự gõ."""
    host = _host(source_url)
    if host.endswith(_OFFICIAL_SUFFIXES) or any(_is_host(host, h) for h in _OFFICIAL_HOSTS):
        return TRUST_OFFICIAL
    return TRUST_OTHER


def is_unfilled(text: str) -> bool:
    """Chữ mẫu chưa điền của bảng nhập liệu, ví dụ "<Ngày hoặc năm…>"."""
    value = (text or "").strip()
    return value.startswith("<") and value.endswith(">")


def clean_date(text: str) -> str:
    return "" if is_unfilled(text) else (text or "").strip()


def latest_date(text: str) -> Tuple[int, int, int]:
    """Ngày mới nhất ghi trong chuỗi, dạng (năm, tháng, ngày). Không ghi ngày thì NO_DATE."""
    value = clean_date(text)
    if not value or value.lower().startswith("không ghi ngày"):
        return NO_DATE
    found = [(int(y), int(m), int(d)) for d, m, y in _FULL_DATE.findall(value) if 1 <= int(m) <= 12 and 1 <= int(d) <= 31]
    found += [(int(y), int(m), 0) for m, y in _MONTH_YEAR.findall(value) if 1 <= int(m) <= 12]
    found += [(int(y), 0, 0) for y in _YEAR.findall(value)]
    return max(found, default=NO_DATE)


def _score(chunk: RetrievalChunk) -> float:
    return chunk.rerank_score if chunk.rerank_score is not None else chunk.rrf_score


def apply_source_priority(chunks: List[RetrievalChunk], is_medicine_question: bool, tie_ratio: float) -> List[RetrievalChunk]:
    """
    `chunks` đã xếp theo độ khớp giảm dần. Mỗi nhóm "ngang nhau" gồm các đoạn có điểm từ `tie_ratio` lần điểm
    của đoạn đứng đầu nhóm trở lên; chỉ xếp lại bên trong nhóm. `tie_ratio` >= 1 thì giữ nguyên thứ tự.
    """
    if tie_ratio >= 1 or len(chunks) < 2:
        return list(chunks)

    def priority(chunk: RetrievalChunk):
        vietnam = resolve_scope(chunk.source_url, chunk.source_scope) == SCOPE_VIETNAM
        return (
            is_medicine_question and vietnam,
            source_trust(chunk.source_url) == TRUST_OFFICIAL,
            latest_date(chunk.published_date),
        )

    ordered: List[RetrievalChunk] = []
    start = 0
    while start < len(chunks):
        floor = _score(chunks[start]) * tie_ratio
        end = start + 1
        while end < len(chunks) and _score(chunks[end]) >= floor:
            end += 1
        # sorted() ổn định, kể cả khi reverse: ưu tiên bằng nhau thì giữ thứ tự độ khớp
        ordered.extend(sorted(chunks[start:end], key=priority, reverse=True))
        start = end
    return ordered
