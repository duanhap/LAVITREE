"""
Câu hỏi về cây hoặc bệnh mà sổ tay không có: trả lời ngay bằng câu cố định, không gọi Gemini.

Bảo thủ: chỉ nhận khi câu hỏi rõ ràng là hỏi bệnh và không dính gì tới danh mục. Còn nghi ngờ (có nhắc cây trong danh mục,
tên thuốc, thời tiết, ngày hái...) thì trả None để Lavi xử lý như thường.
"""

from __future__ import annotations

import re
from typing import Any, Dict, Optional

from app.agent.disease_mentions import disease_from_text, mentioned_suffixes
from app.agent.expert_review import KIND_TREATMENT, REASON_NO_SOURCES
from app.agent.guardrails import (
    CHEMICAL_PESTICIDES_PHI,
    DRAFT_RECOMMENDATION_TAG,
    UNVERIFIED_CHEMICALS,
    _contains_term,
    find_banned_substances,
)
from app.agent.plan_autoattach import _UNLISTED_PLANTS, _crop_in_message, _prepare_message, fold_text

# Cây không có trong danh mục, hoặc danh mục chỉ có lớp "khỏe mạnh" nên không có bài về bệnh nào
_PLANTS_WITHOUT_HANDBOOK = (
    "sầu riêng", "cà phê", "hồ tiêu", "thanh long", "xoài", "lúa", "hoa hồng", "dưa leo", "dưa chuột", "dưa hấu",
    "bắp cải", "xà lách", "đậu tương", "đậu nành", "việt quất", "mâm xôi",
)
# Cây có bài về bệnh. So lỏng: chỉ cần chữ xuất hiện là thôi trả lời cố định
_PLANTS_WITH_HANDBOOK = (
    "cà chua", "khoai tây", "ngô", "bắp", "ớt", "táo", "nho", "đào", "cherry", "dâu tây", "dâu", "bí", "cam",
)
# Bệnh hay gặp nhưng không có trong 38 lớp của danh mục
_DISEASES_WITHOUT_HANDBOOK = (
    "đạo ôn", "thán thư", "héo xanh", "héo rũ", "khô vằn", "bạc lá", "lở cổ rễ", "chết cây con", "thối nhũn",
    "thối rễ", "tuyến trùng", "sưng rễ", "xì mủ", "lùn sọc đen", "lem lép hạt", "thối đáy quả", "thối đít quả",
)
_ASKS_DISEASE = re.compile(
    r"(?<!\w)(?:bị|bệnh|mốc|sương mai|phấn trắng|vàng lá|đốm|thối|héo|rỉ sắt|gỉ sắt|thán thư|xoăn|sâu|rầy|rệp|bọ trĩ|"
    r"nhện đỏ|nấm|khuẩn|virus|cháy lá|chữa|thuốc)(?!\w)"
)
_ASKS_DISEASE_FOLDED = re.compile(r"(?<!\w)(?:bi|benh|dom la|vang la|heo|nhen do|gi sat|ri sat|chua benh|thuoc)(?!\w)")
# Câu còn hỏi việc khác (thời tiết, ngày hái, mua bán, kế hoạch), phủ định / so sánh bệnh, hoặc có người ngộ độc
_OTHER_INTENT = re.compile(
    r"(?<!\w)(?:mua|thoi tiet|cach ly|thu hoach|ngay nua|tuan nua|ke hoach|don hang|gia bao nhieu|ngo doc|non|chong mat|"
    r"khong phai|khong bi|phan biet|khac nhau|khac gi|so voi)(?!\w)"
)


def _find(phrases, norm: str) -> Optional[str]:
    return next((p for p in phrases if re.search(rf"(?<!\w){re.escape(p)}(?!\w)", norm)), None)


def unsupported_subject(message: Optional[str]) -> Optional[str]:
    """Cụm mô tả thứ sổ tay chưa có ("bệnh trên cây lúa", "bệnh đạo ôn"), hoặc None nếu nên để Lavi trả lời như thường."""
    if not message or not message.strip():
        return None
    norm, folded, accented = _prepare_message(message)
    if _OTHER_INTENT.search(fold_text(message)) or find_banned_substances(message):
        return None
    if any(_contains_term(message, term) for term in [*CHEMICAL_PESTICIDES_PHI, *UNVERIFIED_CHEMICALS]):
        return None

    if accented:
        plant = _find(_PLANTS_WITHOUT_HANDBOOK, norm)
        if plant is None and (hit := _UNLISTED_PLANTS.search(norm)):
            plant = re.sub(r"^(?:cây|vườn|ruộng|lá|quả|trái|gốc|củ) ", "", hit.group(0))
        disease = _find(_DISEASES_WITHOUT_HANDBOOK, norm)
        text, with_handbook = norm, _PLANTS_WITH_HANDBOOK
        asks = bool(_ASKS_DISEASE.search(norm))
        known = [p for p in (*_PLANTS_WITHOUT_HANDBOOK, *_DISEASES_WITHOUT_HANDBOOK)]
    else:
        plant = next((p for p in _PLANTS_WITHOUT_HANDBOOK if _crop_in_message(p, fold_text(p), norm, folded, False)), None)
        disease = next((d for d in _DISEASES_WITHOUT_HANDBOOK if _find((fold_text(d),), folded)), None)
        # "bí" bỏ dấu trùng với "bị"
        text, with_handbook = folded, tuple(fold_text(p) for p in _PLANTS_WITH_HANDBOOK if p != "bí") + ("bi do", "bi ngo")
        asks = bool(_ASKS_DISEASE_FOLDED.search(folded))
        known = [fold_text(p) for p in (*_PLANTS_WITHOUT_HANDBOOK, *_DISEASES_WITHOUT_HANDBOOK)]
    # "bắp cải" không phải bắp, "dao on" (đạo ôn) không phải đào
    for name in known:
        text = re.sub(rf"(?<!\w){re.escape(name)}(?!\w)", " ", text)
    listed_plant = _find(with_handbook, text)

    if plant and not listed_plant and (asks or disease):
        return f"bệnh {disease} trên cây {plant}" if disease else f"bệnh trên cây {plant}"
    if disease and not mentioned_suffixes(message) and not disease_from_text(message):
        return f"bệnh {disease}"
    return None


def unsupported_answer(subject: str) -> str:
    return (
        f"{DRAFT_RECOMMENDATION_TAG} Lavi chưa có tài liệu đã kiểm chứng về {subject}, "
        "nên chưa thể hướng dẫn cách chữa hay gợi ý thuốc.\n\n"
        "Bạn có thể:\n"
        "- Bấm **Hỏi chuyên gia** ngay bên dưới để gửi câu hỏi này.\n"
        "- Cần gấp thì mang lá hoặc quả bị bệnh tới cán bộ khuyến nông hoặc trạm bảo vệ thực vật gần nhất.\n\n"
        "Khi chưa rõ bệnh, bạn đừng vội phun thuốc.\n\n"
        "Hiện Lavi có sổ tay bệnh cho: cà chua, khoai tây, ngô, ớt chuông, táo, nho, đào, anh đào, dâu tây, bí và cam."
    )


def unsupported_expert_review() -> Dict[str, Any]:
    return {
        "eligible": True,
        "kinds": [KIND_TREATMENT],
        "suggested": True,
        "reasons": [{"code": REASON_NO_SOURCES, "text": "Lavi chưa có tài liệu cho vấn đề bạn hỏi."}],
    }
