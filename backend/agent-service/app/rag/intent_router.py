"""
Layer 2a: Lightweight Agronomic Query Intent Router (TASK-33).
Classifies Vietnamese farmer queries into target knowledge sections (`unit_type`)
and chemical/dosage focus in < 1ms without extra LLM calls.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Tuple

_INTENT_KEYWORDS = {
    "SYMPTOMS": (
        "triệu chứng", "trieu chung", "dấu hiệu", "dau hieu", "nhận biết", "nhan biet",
        "biểu hiện", "bieu hien", "vết bệnh", "vet benh", "đốm nâu", "đốm vàng", "vàng lá",
        "héo lá", "xoăn lá", "mốc trắng", "phấn trắng", "thối quả", "cháy lá", "rụng lá",
        "như thế nào", "trông ra sao", "mô tả bệnh",
    ),
    "CAUSE_CONDITIONS": (
        "nguyên nhân", "nguyen nhan", "tác nhân", "tac nhan", "do nấm", "do vi khuẩn",
        "do virus", "do nhện", "tại sao", "vì sao", "lây lan", "điều kiện phát sinh",
        "phát triển mạnh", "ẩm độ", "mùa mưa", "nhiệt độ thích hợp", "nấm nào", "khuẩn nào",
    ),
    "PREVENTION": (
        "phòng ngừa", "phong ngua", "phòng bệnh", "phong benh", "ngăn ngừa", "hạn chế bệnh",
        "biện pháp canh tác", "canh tác", "luân canh", "giống kháng", "vệ sinh vườn",
        "tỉa cành", "cắt tỉa", "thoát nước", "mật độ trồng", "bón phân cân đối", "phòng tránh",
    ),
    "TREATMENT": (
        "thuốc", "thuoc", "trị bệnh", "tri benh", "điều trị", "dieu tri", "đặc trị", "dac tri",
        "chữa bệnh", "chua benh", "phun gì", "phun thuốc", "xịt thuốc", "liều lượng", "lieu luong",
        "pha bình", "cách pha", "hoạt chất", "hoat chat", "chế phẩm sinh học", "thuốc sinh học",
        "thuốc hóa học", "cách trị", "xử lý bệnh", "thời gian cách ly", "phi", "bón vôi",
    ),
    "SUMMARY": (
        "tổng quan", "tong quan", "là bệnh gì", "bệnh gì", "giới thiệu", "tóm tắt",
        "nguy hiểm không", "tác hại",
    ),
}

_CHEMICAL_FOCUS_KEYWORDS = (
    "mancozeb", "metalaxyl", "chlorothalonil", "azoxystrobin", "difenoconazole",
    "cymoxanil", "fosetyl", "propineb", "copper", "đồng", "nano đồng", "abamectin",
    "emamectin", "imidacloprid", "hexaconazole", "tebuconazole", "carbendazim",
    "trichoderma", "bacillus", "neem", "chitosan", "validamycin", "kasugamycin",
    "ridomil", "antracol", "amistar", "score", "hoạt chất", "thuốc", "liều lượng",
    "pha bình", "cách ly", "phi", "ml", "gram",
)


@dataclass(frozen=True)
class QueryIntent:
    target_unit_types: Tuple[str, ...]
    is_chemical_focus: bool


def classify_query_intent(query: str) -> QueryIntent:
    """Detect target knowledge unit types and chemical/dosage focus from a Vietnamese query."""
    if not query or not query.strip():
        return QueryIntent(target_unit_types=(), is_chemical_focus=False)

    q_lower = query.lower()
    matched_units = []
    for unit_type, keywords in _INTENT_KEYWORDS.items():
        if any(kw in q_lower for kw in keywords):
            matched_units.append(unit_type)

    is_chem = any(kw in q_lower for kw in _CHEMICAL_FOCUS_KEYWORDS)
    return QueryIntent(
        target_unit_types=tuple(matched_units),
        is_chemical_focus=is_chem,
    )
