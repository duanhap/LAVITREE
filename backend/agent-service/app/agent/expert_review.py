"""
TASK-71: câu trả lời nào được gửi cho chuyên gia, và khi nào Lavi nên đề nghị hỏi chuyên gia.

Quyết định dựa trên việc lượt này thật sự đã làm (công cụ đã gọi, thuốc đã nêu, ảnh đã khám, nội dung điều trị),
không dựa vào nhãn [DRAFT_RECOMMENDATION] vì nhãn đó gắn cho mọi câu trả lời, kể cả câu chào.
Kết quả được lưu cùng tin nhắn (`assistant_metadata.expert_review`); Core đọc lại từ đó để chặn ở máy chủ.
Lavi chỉ đề nghị, không bao giờ tự gửi: việc gửi chỉ xảy ra khi nông dân bấm nút.
"""
import re
from typing import Any, Dict, Iterable, List, Optional

from app.agent.guardrails import (
    CHEMICAL_PESTICIDES_PHI,
    UNVERIFIED_CHEMICALS,
    _contains_term,
    _extract_doses,
    find_banned_substances,
)

KIND_MEDICINE = "medicine"
KIND_TREATMENT = "treatment"
KIND_IMAGE = "image_diagnosis"

REASON_IMAGE_UNCERTAIN = "IMAGE_UNCERTAIN"
REASON_NO_SOURCES = "NO_SOURCES"
REASON_NEAR_HARVEST = "NEAR_HARVEST"

# Thuốc còn dư không quá số ngày này so với thời gian cách ly thì coi là sát ngày hái
NEAR_HARVEST_MARGIN_DAYS = 3

_TREATMENT_TOOLS = frozenset({
    "lookup_disease_knowledge", "query_pesticide_store",
    "propose_care_plan_change", "edit_care_plan", "suggest_care_schedule",
})

# Việc điều trị cụ thể trong câu trả lời. Mỗi mẫu là một loại việc; cần ít nhất hai loại khác nhau,
# để câu chào ("Lavi giúp bạn chọn thuốc…") hay câu thời tiết ("không nên phun hôm nay") không lọt vào.
_TREATMENT_ACTIONS = tuple(re.compile(p, re.IGNORECASE) for p in (
    r"(?:cắt|tỉa|ngắt|hái|nhổ|loại)\s+(?:bỏ|cành|lá|cây|sạch)",
    r"tiêu hủy|tiêu huỷ|đem đốt|chôn (?:lấp|sâu)|xa vườn|thu gom|dọn (?:sạch )?tàn dư",
    r"phun|xịt",
    r"bón\s+\w+|rải vôi|rắc vôi|bổ sung (?:phân|kali|canxi|vôi)",
    r"tưới (?:vào )?gốc|(?:không|tránh|hạn chế|ngừng|ngưng|giảm) tưới|thoát nước|tưới nhỏ giọt",
    r"luân canh|xử lý (?:đất|giống|hạt)|giống kháng",
    r"chế phẩm|trichoderma|bacillus|nấm đối kháng",
    r"cách ly (?:cây|khu|lô)|thông thoáng|giãn mật độ",
))

# Người dùng đang hỏi cách xử lý (không phải hỏi định nghĩa)
_ASKS_TREATMENT = re.compile(
    r"thuốc|phun|xịt|liều|pha\b|chữa|trị\b|xử lý|xử lí|khắc phục|phòng trừ|phòng bệnh|làm (?:sao|thế nào)|"
    r"(?:tuần|hôm|ngày|nên|phải|cần)\b.{0,12}làm gì|"
    r"cứu|bón|cách ly|phác đồ|bị (?:bệnh|đốm|vàng|héo|thối|mốc|xoăn|sâu|rệp|nấm|cháy|khô|rụng)",
    re.IGNORECASE,
)
# Hỏi khái niệm chung: "mốc sương là gì", "dấu hiệu nhận biết…", "do nấm gì gây ra"
_ASKS_DEFINITION = re.compile(
    r"\blà (?:gì|sao|j)\b|\bbệnh (?:này|đó) (?:như|thế) nào|nghĩa là|khái niệm|định nghĩa|khác (?:nhau|gì|với)|phân biệt|dấu hiệu|triệu chứng|nhận biết|"
    r"nguyên nhân|do (?:đâu|nấm gì|vi khuẩn gì|con gì)|gây ra bởi",
    re.IGNORECASE,
)
_STRONG_TREATMENT_ASK = re.compile(
    r"thuốc|phun|xịt|liều|chữa|trị\b|xử lý|xử lí|khắc phục|phòng trừ|làm (?:sao|thế nào)|cứu|phác đồ", re.IGNORECASE
)


def asks_what_it_is(question: str) -> bool:
    """Chỉ hỏi bệnh là gì, dấu hiệu, nguyên nhân; không hỏi cách chữa."""
    return bool(_ASKS_DEFINITION.search(question or "")) and not _STRONG_TREATMENT_ASK.search(question or "")


def _medicine_name(med: Dict[str, Any]) -> str:
    return str(med.get("name") or med.get("product_name") or "").strip()


def _mentioned(med: Dict[str, Any], answer: str) -> bool:
    """Thuốc có tên thương mại (bỏ hàm lượng ở cuối) xuất hiện trong câu trả lời."""
    name = re.sub(r"\s+\d[\w.,/%]*$", "", _medicine_name(med).lower()).strip()
    return len(name) >= 4 and _contains_term(answer.lower(), name)


def _phi_days(med: Dict[str, Any]) -> Optional[int]:
    try:
        return None if med.get("phi_days") is None else int(med["phi_days"])
    except (TypeError, ValueError):
        return None


def _has_medicine(answer: str, medicines: List[Dict[str, Any]], suggested_products: Iterable[Any]) -> bool:
    if list(suggested_products or []):
        return True
    if any(_mentioned(m, answer) for m in medicines):
        return True
    if _extract_doses(answer) and re.search(r"pha|phun|tưới|bón|rải|rắc", answer, re.IGNORECASE):
        return True
    if find_banned_substances(answer):
        return True
    return any(_contains_term(answer, term) for term in list(CHEMICAL_PESTICIDES_PHI) + UNVERIFIED_CHEMICALS)


def _treatment_action_count(answer: str) -> int:
    return sum(1 for pattern in _TREATMENT_ACTIONS if pattern.search(answer))


def assess_expert_review(
    *,
    question: str,
    answer: str,
    tools_called: Iterable[str] = (),
    failed_tools: Iterable[str] = (),
    allowed_medicines: Iterable[Dict[str, Any]] = (),
    blocked_medicines: Iterable[Dict[str, Any]] = (),
    suggested_products: Iterable[Any] = (),
    citations: Iterable[Any] = (),
    plan_proposals: Iterable[Any] = (),
    image_context: Optional[Dict[str, Any]] = None,
    harvest_days_left: Optional[int] = None,
    had_phi_violation: bool = False,
    unanswered: bool = False,
) -> Dict[str, Any]:
    """
    Trả {"eligible", "kinds", "suggested", "reasons": [{"code", "text"}]}.
    `eligible` = được gửi chuyên gia; `suggested` = Lavi chủ động đề nghị, kèm lý do.
    """
    question = question or ""
    answer = answer or ""
    tools = set(tools_called or ())
    allowed = list(allowed_medicines or ())
    blocked = list(blocked_medicines or ())

    asks_treatment = bool(_ASKS_TREATMENT.search(question))
    # Chỉ xem thời tiết ("hôm nay phun được không?") mà không nói tới bệnh nào: không phải tư vấn điều trị
    weather_only = tools == {"check_weather_risk"} and not re.search(r"bệnh|\bbị\b|chữa|trị\b", question, re.IGNORECASE)
    definition_only = asks_what_it_is(question)
    has_image = bool(image_context)

    kinds: List[str] = []
    if has_image:
        kinds.append(KIND_IMAGE)

    if _has_medicine(answer, allowed + blocked, suggested_products) and not (
        definition_only and not any(_mentioned(m, answer) for m in allowed + blocked) and not list(suggested_products or ())
    ):
        kinds.append(KIND_MEDICINE)

    # Không tìm thấy tài liệu cho câu hỏi cách chữa: vẫn là câu tư vấn điều trị, và là lúc cần chuyên gia nhất
    searched_without_source = (
        "lookup_disease_knowledge" in tools
        and "lookup_disease_knowledge" not in set(failed_tools or ())
        and not list(citations or ())
        and not definition_only
        and (asks_treatment or has_image)
    )
    if (
        list(plan_proposals or ())
        or searched_without_source
        # Lavi bận nên chưa trả lời: hỏi việc chăm, chữa cây thì vẫn gửi được cho chuyên gia
        or (unanswered and asks_treatment and not definition_only)
        or (
            not definition_only
            and not weather_only
            and _treatment_action_count(answer) >= 2
            and (asks_treatment or bool(tools & _TREATMENT_TOOLS))
        )
    ):
        kinds.append(KIND_TREATMENT)

    reasons: List[Dict[str, str]] = []
    if kinds:
        if has_image and image_context.get("is_uncertain"):
            reasons.append({
                "code": REASON_IMAGE_UNCERTAIN,
                "text": "Lavi chưa chắc về kết quả nhận diện ảnh này.",
            })
        if searched_without_source:
            reasons.append({
                "code": REASON_NO_SOURCES,
                "text": "Lavi chưa tìm thấy tài liệu cho vấn đề bạn hỏi.",
            })
        if harvest_days_left is not None and KIND_MEDICINE in kinds and not definition_only:
            close = any(
                (phi := _phi_days(m)) is not None and phi > 0 and harvest_days_left - phi <= NEAR_HARVEST_MARGIN_DAYS
                for m in allowed + blocked if _mentioned(m, answer)
            )
            if had_phi_violation or close:
                reasons.append({
                    "code": REASON_NEAR_HARVEST,
                    "text": ("Sắp tới ngày hái" if harvest_days_left <= 0 else f"Còn khoảng {harvest_days_left} ngày nữa hái") + ", sát thời gian phải chờ sau khi phun thuốc.",
                })

    return {"eligible": bool(kinds), "kinds": kinds, "suggested": bool(reasons), "reasons": reasons}


def image_case_metadata(image_context: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Chỉ lưu mã ca khám ảnh; ảnh, kết quả, độ tin cậy do Core đọc từ hồ sơ khám của chính chủ."""
    diagnosis_id = (image_context or {}).get("diagnosis_id")
    return {"diagnosis_id": str(diagnosis_id)} if diagnosis_id else None
