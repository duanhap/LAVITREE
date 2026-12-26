import contextvars
import logging
import re
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Tuple

from app.agent.busy_text import busy_days
from app.agent.harvest_text import _fold_vi, harvest_is_unknown, named_harvest_month
from app.agent.place_text import place_from_text, same_place
from app.agent.plan_autoattach import fold_text
from app.agent.plan_card import ADDS_SPRAY
from app.agent.plan_intent import MEDICINE_NOT_CHOSEN, names_task_days
from app.agent.vn_dates import extract_start_date_from_text, today_vn, vn_datetime
from app.agent.guardrails import find_banned_substances, pre_filter_medicines
from app.mcp.schema import (
    CitationChunk,
    EditCarePlanInput,
    FarmerDiagnosisItem,
    FarmerProfileView,
    GetCarePlanInput,
    ListMyCarePlansInput,
    LookupDiseaseKnowledgeInput,
    LookupDiseaseKnowledgeOutput,
    LookupFarmerHistoryInput,
    LookupFarmerHistoryOutput,
    ProposeCarePlanChangeInput,
    SuggestCareScheduleInput,
    CheckWeatherRiskInput,
    CheckWeatherRiskOutput,
    QueryPesticideStoreInput,
    QueryPesticideStoreOutput,
    VerifyPhiSafetyInput,
    VerifyPhiSafetyOutput
)
from app.mcp.client import CoreApiClient
from app.rag.disease_codes import canonical_disease_code
from app.rag.pipeline import ALL_38_MODEL_CLASSES, get_rag_pipeline
from app.rag.schema import RetrievalChunk
from app.rag.source_priority import clean_date, resolve_scope, source_trust

logger = logging.getLogger("mcp.tools")

# ContextVar giữ user_id ĐÃ XÁC THỰC (JWT) của phiên hiện tại — tuyệt đối không nhận user_id từ LLM (TASK-14 chống IDOR)
_authenticated_user_id_ctx: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar(
    "lavitree_authenticated_user_id",
    default=None,
)

# ContextVar giữ bối cảnh lượt hiện tại (trace_id, conversation_id, tool_call_index) cho idempotency & audit (TASK-39)
_agent_turn_ctx: contextvars.ContextVar[Dict[str, Any]] = contextvars.ContextVar(
    "lavitree_agent_turn_ctx",
    default={},
)


def set_authenticated_user_id(user_id: Optional[str]) -> contextvars.Token:
    return _authenticated_user_id_ctx.set(user_id)


def reset_authenticated_user_id(token: contextvars.Token) -> None:
    _authenticated_user_id_ctx.reset(token)


def get_authenticated_user_id() -> Optional[str]:
    return _authenticated_user_id_ctx.get()


def set_agent_turn_context(
    trace_id: Optional[str],
    conversation_id: Optional[str],
    tool_call_index: int = 0,
    harvest_days_left: Optional[int] = None,
    message_harvest_days: Optional[int] = None,
    message: str = "",
    shared: Optional[Dict[str, Any]] = None,
) -> contextvars.Token:
    return _agent_turn_ctx.set({
        "trace_id": trace_id or "",
        "conversation_id": conversation_id or "",
        "tool_call_index": int(tool_call_index),
        "harvest_days_left": harvest_days_left,
        "message_harvest_days": message_harvest_days,
        "message": message,
        "shared": shared,
    })


def reset_agent_turn_context(token: contextvars.Token) -> None:
    _agent_turn_ctx.reset(token)


def get_agent_turn_context() -> Dict[str, Any]:
    return _agent_turn_ctx.get() or {}


def _citation(c: RetrievalChunk) -> CitationChunk:
    return CitationChunk(
        source_id=c.source_id,
        source_title=c.source_title,
        organization=c.organization,
        source_url=c.source_url,
        excerpt=c.text[:220] + ("..." if len(c.text) > 220 else ""),
        full_text=c.text,  # Toàn văn bằng chứng khoa học cho LLM suy luận, bảo toàn liều lượng pha
        unit_type=c.unit_type,
        is_verbatim=c.is_verbatim,
        source_scope=resolve_scope(c.source_url, c.source_scope),
        source_trust=source_trust(c.source_url),
        published_date=clean_date(c.published_date),
        rrf_score=c.rrf_score,
        rerank_score=c.rerank_score,
        also_sources=[
            {"source_id": o.source_id, "source_title": o.source_title, "organization": o.organization, "source_url": o.source_url,
             "excerpt": o.text[:220] + ("..." if len(o.text) > 220 else ""), "unit_type": o.unit_type, "is_verbatim": o.is_verbatim}
            for o in c.also_sources
        ],
    )


# ==============================================================================
# TOOL 1: lookup_disease_knowledge
# ==============================================================================

def lookup_disease_knowledge(
    disease_code: str,
    query_focus: Optional[str] = None,
    top_k: int = 3
) -> Dict[str, Any]:
    """
    Tra cứu tài liệu khoa học khuyến nông và cơ chế phát sinh bệnh học theo mã bệnh.
    Nguồn dữ liệu: Module Hybrid RAG (Task 06) truy xuất từ PostgreSQL SSOT và ChromaDB cục bộ.
    Cung cấp cả excerpt (hiển thị UI) và full_text (toàn văn tài liệu cho AI suy luận liều lượng).
    SSOT: api-contracts.md Mục 4.1 & 4.2
    """
    # loi-code/26: Gemini hay đoán mã kiểu "Citrus___Huanglongbing", đổi về mã chuẩn trước khi lọc.
    fixed_code = canonical_disease_code(disease_code, ALL_38_MODEL_CLASSES)
    if fixed_code != disease_code:
        logger.info("[lookup_disease_knowledge] Đổi mã bệnh %r thành %r", disease_code, fixed_code)
    valid_input = LookupDiseaseKnowledgeInput(
        disease_code=fixed_code,
        query_focus=query_focus,
        top_k=top_k
    )

    pipeline = get_rag_pipeline()
    rag_result = pipeline.lookup_disease_knowledge(
        disease_code=valid_input.disease_code,
        query=valid_input.query_focus,
        top_k=valid_input.top_k
    )

    citations = [_citation(c) for c in rag_result.top_chunks]

    client = CoreApiClient()
    images = client.fetch_symptom_images(valid_input.disease_code)

    output = LookupDiseaseKnowledgeOutput(
        disease_code=rag_result.disease_code,
        disease_name=rag_result.disease_name,
        total_found=len(citations),
        citations=citations,
        reference_images=images[:3]
    )
    return output.model_dump()


# ==============================================================================
# TOOL 2: check_weather_risk
# ==============================================================================

def check_weather_risk(
    location: str,
    forecast_hours: int = 12
) -> Dict[str, Any]:
    """
    Tra cứu nhiệt độ, độ ẩm và nguy cơ mưa rửa trôi thuốc BVTV tại địa phương trồng cây.
    Nguồn dữ liệu: Core API tích hợp OpenWeatherMap API kèm bộ đệm Memory Cache 1 giờ (TTL 3600s).
    Core API lỗi hoặc mất kết nối thì ném lỗi ConnectionError để Agent xử lý.
    SSOT: api-contracts.md Mục 3.9 & 4.2
    """
    valid_input = CheckWeatherRiskInput(
        location=location,
        forecast_hours=forecast_hours
    )

    client = CoreApiClient()
    output: CheckWeatherRiskOutput = client.fetch_weather(
        location=valid_input.location,
        forecast_hours=valid_input.forecast_hours
    )
    return add_humidity_warning(output.model_dump())


HIGH_HUMIDITY_PERCENT = 85


def add_humidity_warning(data: Dict[str, Any]) -> Dict[str, Any]:
    """UAT 21/12 (rà UX): Lavi gọi độ ẩm 94% là "khô ráo, thuận lợi". Không mưa không có nghĩa là an toàn với nấm bệnh."""
    humidity = data.get("humidity_percent")
    if isinstance(humidity, (int, float)) and humidity >= HIGH_HUMIDITY_PERCENT:
        note = (
            f"Độ ẩm cao {int(humidity)}%: nấm bệnh (mốc sương, thán thư, đốm lá) dễ bùng phát. "
            "Không được nói thời tiết thuận lợi hay khô ráo; nhắc bà con thăm vườn, tỉa lá cho thoáng, "
            "phun (nếu cần) khi lá đã khô."
        )
        data["recommendation"] = f"{data.get('recommendation', '').rstrip()} {note}".strip()
        data["disease_pressure"] = "HIGH_HUMIDITY"
    return data


# ==============================================================================
# TOOL 3: query_pesticide_store
# ==============================================================================

_NAME_SKIP_WORDS = frozenset({"thuoc", "tru", "benh", "phan", "sinh", "hoc", "goi", "chai"})


def _name_words(text: str) -> set:
    return {w for w in re.findall(r"[a-z0-9]{3,}", _fold_vi(text)) if w not in _NAME_SKIP_WORDS}


def query_pesticide_store(
    disease_code: str,
    require_rain_resistant: Optional[bool] = None,
    product_name: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Tra cứu danh mục thuốc BVTV chính ngạch có sẵn trong kho, giá bán, thời gian cách ly (PHI)
    và đặc tính bám dính chống rửa trôi.
    Nguồn dữ liệu: Gọi endpoint GET /api/v1/medicines/search của Core API (.NET 8).
    Luôn bắt buộc lọc thuốc được cấp phép lưu hành (chặn 100% thuốc cấm).
    Core API lỗi hoặc mất kết nối thì ném lỗi ConnectionError để Agent xử lý.
    SSOT: api-contracts.md Mục 3.4 & 4.2
    """
    valid_input = QueryPesticideStoreInput(
        disease_code=canonical_disease_code(disease_code, ALL_38_MODEL_CLASSES),
        require_rain_resistant=require_rain_resistant,
        product_name=product_name,
    )

    client = CoreApiClient()
    output: QueryPesticideStoreOutput = client.search_medicines(
        disease_code=valid_input.disease_code,
        require_rain_resistant=valid_input.require_rain_resistant
    )
    wanted = _name_words(valid_input.product_name or "")
    if wanted:
        # UAT 20/12: thuốc có bán nhưng chưa ghi cho bệnh đang hỏi thì tra theo bệnh không ra, Lavi lại báo "kho không có"
        # Bản tra theo bệnh mới kèm liều đã duyệt cho cây, nên thuốc có ở cả hai thì lấy bản đó
        for_disease = {item.id: item for item in output.items}
        found = [
            for_disease.get(item.id, item).model_copy(update={"listed_for_disease": item.id in for_disease})
            for item in client.search_medicines().items if wanted & _name_words(item.name)
        ]
        if not found:
            output.note = f"Cửa hàng không bán thuốc tên “{valid_input.product_name}”."
        elif not all(item.listed_for_disease for item in found):
            output.note = (
                "Thuốc có listed_for_disease=false là ĐANG CÓ BÁN nhưng cửa hàng chưa ghi là trị bệnh này: nói đúng như vậy, "
                "nhắc người dùng xem nhãn; không được nói là kho không có, cũng không khẳng định thuốc trị được bệnh."
            )
        output.items = found + [item for item in output.items if item.id not in {f.id for f in found}]
        output.total = len(output.items)
    data = output.model_dump()
    if data.get("note") is None:
        data.pop("note", None)
    return data


# ==============================================================================
# TOOL 4: verify_phi_safety
# ==============================================================================

def verify_phi_safety(
    harvest_days_left: int,
    phi_days: Optional[int] = None
) -> Dict[str, Any]:
    """
    Kiểm tra an toàn thời gian cách ly (Pre-Harvest Interval - PHI).
    Kích hoạt báo động đỏ bảo thủ nếu số ngày còn lại đến kỳ thu hoạch <= thời gian cách ly của thuốc.
    Với vật tư canh tác (phi_days is None), trả về an toàn với risk_level="NOT_APPLICABLE".
    SSOT: api-contracts.md Mục 4.2
    """
    valid_input = VerifyPhiSafetyInput(
        harvest_days_left=harvest_days_left,
        phi_days=phi_days
    )

    if valid_input.phi_days is None:
        output = VerifyPhiSafetyOutput(
            harvest_days_left=valid_input.harvest_days_left,
            phi_days=None,
            is_safe=True,
            risk_level="NOT_APPLICABLE",
            message=(
                "KHÔNG ÁP DỤNG: chỉ vật tư canh tác hoặc biện pháp cơ học mới không có thời gian cách ly (PHI). "
                "Nếu đây là thuốc BVTV thì thiếu PHI, phải đọc PHI trên nhãn và KHÔNG được coi là an toàn."
            )
        )
        return output.model_dump()

    # Chốt chặn quy tắc cứng: DaysToHarvest <= PhiDays -> CRITICAL_VIOLATION
    if valid_input.harvest_days_left <= valid_input.phi_days:
        output = VerifyPhiSafetyOutput(
            harvest_days_left=valid_input.harvest_days_left,
            phi_days=valid_input.phi_days,
            is_safe=False,
            risk_level="CRITICAL_VIOLATION",
            guardrail_code="HARVEST_BEFORE_PHI_VIOLATION",
            message=(
                f"CẢNH BÁO NGUY HIỂM: Thời gian thu hoạch ({valid_input.harvest_days_left} ngày) "
                f"nhỏ hơn hoặc bằng thời gian cách ly PHI của thuốc ({valid_input.phi_days} ngày). "
                "Tuyệt đối không phun thuốc hóa học này để tránh tồn dư độc hại trong nông sản."
            )
        )
    else:
        safety_margin = valid_input.harvest_days_left - valid_input.phi_days
        output = VerifyPhiSafetyOutput(
            harvest_days_left=valid_input.harvest_days_left,
            phi_days=valid_input.phi_days,
            is_safe=True,
            risk_level="SAFE",
            guardrail_code=None,
            message=(
                f"AN TOÀN: Thời gian thu hoạch ({valid_input.harvest_days_left} ngày) lớn hơn "
                f"thời gian cách ly PHI của thuốc ({valid_input.phi_days} ngày, dôi dư an toàn {safety_margin} ngày). "
                "Có thể sử dụng nếu tuân thủ đúng liều lượng chỉ định."
            )
        )

    return output.model_dump()


# ==============================================================================
# TOOL 5: lookup_farmer_history (TASK-14 Episodic & Profile LTM - Read-Only)
# ==============================================================================

_EXPERT_MEDICINE = re.compile(r"^[ \t]*Thuốc tham khảo: .+$", re.MULTILINE)


# "40-50g", "2,5 ml", "0,3%"; không tính "7 ngày"
_DOSE_AMOUNT = re.compile(
    r"(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|đến|tới)\s*(\d+(?:[.,]\d+)?))?\s*(?:kg|g|gr|gam|gram|ml|cc|lít|lit|l|%|gói|chai|nắp|muỗng|thìa)(?!\w)", re.IGNORECASE)
_PRODUCT_ID_TAG = re.compile(r"\s*\[?\bproduct_id\b\s*[:=]?\s*\d+\]?")


def _drop_product_tags(operations: List[Dict[str, Any]]) -> None:
    """Mô hình hay chép cả "[product_id 2]" vào ghi chú; người dùng không cần thấy."""
    for op in operations:
        for item in [op, *(op.get("steps") or [])]:
            for field in ("title", "notes", "dosage_text"):
                if isinstance(item.get(field), str):
                    item[field] = _PRODUCT_ID_TAG.sub("", item[field])


DOSE_NOT_GIVEN = "Theo nhãn, hỏi lại chuyên gia"
_FOLLOWS_EXPERT = re.compile(r"(?:lời|loi) (?:(?:của|cua) )?chuy[eê]n gia|theo (?:(?:ý|y) )?chuy[eê]n gia", re.IGNORECASE)


_PRUNE_WORDS = re.compile(r"(?<!\w)(?:tỉa|cắt|dọn|gom|ngắt|nhổ|đốt|tiêu hủy|tiêu huỷ)(?!\w)", re.IGNORECASE)
_NEGATED = re.compile(r"(?<!\w)(?:không|đừng|chưa|khỏi)(?!\w)", re.IGNORECASE)


def _expert_record(message: str, user_id: str, client: Any) -> Optional[Dict[str, Any]]:
    """Ca chuyên gia đã kết luận có tên bệnh nằm trong câu người dùng; câu chỉ nêu cây thì ca mới nhất của cây đó."""
    asked = fold_text(message)
    confirmed = [r for r in client.fetch_farmer_diagnosis_history(user_id=user_id, limit=10) or [] if r.get("expert_confirmed")]
    named = next((r for r in confirmed if _short_disease(r.get("disease_name")) and _short_disease(r.get("disease_name")) in asked), None)
    if named is None and _FOLLOWS_EXPERT.search(message):
        words = re.sub(r"[^a-z0-9]+", " ", f" {asked} ")
        named = next((r for r in confirmed if any(
            f" {plant.strip()} " in words for plant in re.split(r"[/,()]", fold_text(str(r.get("plant_name") or ""))) if plant.strip())), None)
    return named


def _add_missing_expert_care(operations: List[Dict[str, Any]], message: str, user_id: str, client: Any) -> None:
    """
    Chuyên gia dặn tỉa cành, dọn lá mà thẻ chỉ có phun và kiểm tra thì thêm lại việc đó, chép nguyên lời chuyên gia.
    Web thật 25/12: cùng một câu hỏi, lúc có lúc không có việc tỉa cành dù đã dặn mô hình không bỏ việc nào.
    """
    if not _FOLLOWS_EXPERT.search(message):
        return
    for op in operations:
        steps = op.get("steps") or []
        if op.get("op") != "create_plan" or not steps or any(s.get("step_type") == "CULTURAL" for s in steps):
            continue
        record = _expert_record(message, user_id, client)
        body = _EXPERT_MEDICINE.sub("", str((record or {}).get("expert_notes") or ""))
        sentence = next(
            (s.strip() for s in re.split(r"(?<=[.!?;])\s+|\n+", body) if _PRUNE_WORDS.search(s) and not _NEGATED.search(s)), None)
        days = [str(s.get("scheduled_date")) for s in steps if s.get("scheduled_date")]
        if sentence and days:
            has_branch = re.search(r"(?<!\w)cành(?!\w)", sentence, re.IGNORECASE)
            op["steps"] = [
                {"step_type": "CULTURAL", "title": "Tỉa cành bệnh, dọn sạch vườn" if has_branch else "Dọn lá, cây bệnh",
                 "scheduled_date": min(days), "status": "TODO", "notes": sentence[:300]},
                *({k: v for k, v in s.items() if k != "step_order"} for s in steps),
            ]


def _short_disease(name: Any) -> str:
    """"Bệnh mốc sương (Late blight)" -> "moc suong" để so với câu người dùng."""
    return re.sub(r"^benh ", "", fold_text(re.sub(r"\(.*?\)", " ", str(name or "")))).strip()


def _keep_expert_doses_only(operations: List[Dict[str, Any]], message: str, user_id: str, client: Any) -> None:
    """
    Kế hoạch theo lời chuyên gia cho bệnh ngoài Sổ tay: chưa có liều nào được duyệt cho cây và bệnh đó, nên số liều phải có
    trong lời chuyên gia. Thử thật 25/12: mô hình tự điền liều chung của kho dù đã dặn không.
    """
    if not _FOLLOWS_EXPERT.search(message):
        return
    sprays = [s for op in operations if op.get("op") == "create_plan" and not op.get("disease_code")
              for s in op.get("steps") or [] if s.get("step_type") == "SPRAY"]
    if not sprays:
        return
    records = client.fetch_farmer_diagnosis_history(user_id=user_id, limit=10) or []
    # Bỏ dòng thuốc gắn: "68WG", "cách ly 14 ngày" không phải liều
    said = " ".join(_EXPERT_MEDICINE.sub("", str(r.get("expert_notes") or "")) for r in records if r.get("expert_confirmed"))
    known = set(re.findall(r"\d+(?:[.,]\d+)?", said))
    for step in sprays:
        for field in ("dosage_text", "notes"):
            text = str(step.get(field) or "")
            doses = [n for a, b in _DOSE_AMOUNT.findall(text) for n in (a, b) if n]
            if any(n not in known for n in doses):
                step[field] = DOSE_NOT_GIVEN
        if not str(step.get("dosage_text") or "").strip():
            step["dosage_text"] = DOSE_NOT_GIVEN


def _expert_notes_for_model(notes: Any) -> Optional[str]:
    """Rút gọn lời dặn còn 600 chữ, luôn giữ các dòng thuốc chuyên gia gắn (ở cuối nên cắt thẳng sẽ mất); link đổi thành product_id."""
    text = str(notes or "").strip()
    medicines = [
        re.sub(r"\s*\(https?://\S+/store/(\d+)\)\s*$", r" [product_id \1]", line).strip()[:250]
        for line in _EXPERT_MEDICINE.findall(text)
    ][:5]
    body = _EXPERT_MEDICINE.sub("", text).strip()[:600]
    return "\n".join(part for part in [body, *medicines] if part) or None


def _vn_time(value: Any) -> str:
    """Giờ khám theo giờ Việt Nam; giá trị lạ thì giữ nguyên văn."""
    found = vn_datetime(value)
    return f"{found:%Y-%m-%d %H:%M} (giờ Việt Nam)" if found else str(value or "")


def lookup_farmer_history(
    limit: int = 5,
    include_profile: bool = True
) -> Dict[str, Any]:
    """
    Tra cứu tối đa 10 ca chẩn đoán ảnh gần nhất (DiagnosisRecords) và hồ sơ vườn (FarmerProfile)
    của CHÍNH nông dân đang đăng nhập.
    Bảo mật chống IDOR: `user_id` chỉ lấy từ ContextVar đã xác thực JWT, không có trong tham số LLM.
    """
    valid_input = LookupFarmerHistoryInput(
        limit=limit,
        include_profile=include_profile
    )

    user_id = get_authenticated_user_id()
    if not user_id:
        output = LookupFarmerHistoryOutput(
            is_authenticated=False,
            total_diagnoses=0,
            records=[],
            profile=None,
            note="Người dùng hiện là khách vãng lai chưa đăng nhập nên chưa có lịch sử chẩn đoán lưu trên hệ thống."
        )
        return output.model_dump()

    client = CoreApiClient()
    raw_records = client.fetch_farmer_diagnosis_history(user_id=user_id, limit=valid_input.limit)
    records = [
        FarmerDiagnosisItem(
            diagnosis_id=str(item.get("diagnosis_id", "")),
            diagnosed_at=_vn_time(item.get("diagnosed_at")),
            class_code=str(item.get("class_code", "")),
            disease_name=str(item.get("disease_name", "")),
            plant_name=str(item.get("plant_name", "")),
            confidence=float(item.get("confidence", 0.0)),
            is_uncertain=bool(item.get("is_uncertain", False)),
            recovery_status=item.get("recovery_status"),
            notes=item.get("notes"),
            requires_expert=bool(item.get("requires_expert", False)),
            expert_confirmed=bool(item.get("expert_confirmed", False)),
            first_guess=item.get("first_guess"),
            expert_notes=_expert_notes_for_model(item.get("expert_notes")),
        )
        for item in raw_records
    ]

    profile_view: Optional[FarmerProfileView] = None
    if valid_input.include_profile:
        try:
            raw_profile = client.fetch_farmer_profile(user_id=user_id)
            if raw_profile:
                profile_view = FarmerProfileView(
                    default_location=raw_profile.get("default_location"),
                    primary_crops=list(raw_profile.get("primary_crops") or []),
                    is_vietgap=bool(raw_profile.get("is_vietgap", False)),
                    is_organic=bool(raw_profile.get("is_organic", False)),
                    farm_notes=raw_profile.get("farm_notes"),
                )
        except Exception as exc:
            logger.warning(f"Could not fetch farmer profile for LTM tool: {type(exc).__name__}")

    output = LookupFarmerHistoryOutput(
        is_authenticated=True,
        total_diagnoses=len(records),
        records=records,
        profile=profile_view,
        note=None if records else "Tài khoản chưa có lịch sử chẩn đoán ảnh nào trên hệ thống."
    )
    return output.model_dump()


# ==============================================================================
# TOOLS 6-9: Kế hoạch chăm vườn (TASK-39) — KHÔNG nhận user_id từ LLM
# ==============================================================================

def _build_idempotency_key(prefix: str) -> Optional[str]:
    turn = get_agent_turn_context()
    trace_id = str(turn.get("trace_id") or "").strip()
    if not trace_id:
        return None
    idx = int(turn.get("tool_call_index") or 0)
    return f"{prefix}:{trace_id}:{idx}"


def list_my_care_plans(status: str = "ACTIVE") -> Dict[str, Any]:
    """
    Liệt kê danh sách tóm tắt Kế hoạch chăm vườn (tối đa 30) của CHÍNH người dùng đang đăng nhập.
    Tuyệt đối không nhận user_id từ LLM; user_id chỉ lấy từ ContextVar đã xác thực JWT.
    """
    valid_input = ListMyCarePlansInput(status=status)
    user_id = get_authenticated_user_id()
    if not user_id:
        return {
            "is_authenticated": False,
            "total": 0,
            "items": [],
            "note": "Người dùng hiện là khách vãng lai chưa đăng nhập nên chưa có Kế hoạch chăm vườn.",
        }

    client = CoreApiClient()
    data = client.list_farmer_care_plans(user_id=user_id, status=valid_input.status)
    items = data.get("items") if isinstance(data.get("items"), list) else []
    return {
        "is_authenticated": True,
        "total": len(items),
        "items": items,
    }


def get_care_plan(plan_id: str) -> Dict[str, Any]:
    """
    Xem chi tiết một Kế hoạch chăm vườn (gồm các bước, ngày thu hoạch, ngày cuối được phun PHI)
    của CHÍNH người dùng đang đăng nhập.
    """
    valid_input = GetCarePlanInput(plan_id=plan_id)
    user_id = get_authenticated_user_id()
    if not user_id:
        return {
            "is_authenticated": False,
            "found": False,
            "plan": None,
            "note": "Người dùng chưa đăng nhập nên không thể đọc Kế hoạch chăm vườn.",
        }

    client = CoreApiClient()
    plan = client.fetch_farmer_care_plan(user_id=user_id, plan_id=valid_input.plan_id)
    if plan is None:
        return {
            "is_authenticated": True,
            "found": False,
            "plan": None,
            "note": "Không tìm thấy kế hoạch chăm vườn thuộc tài khoản hiện tại.",
        }
    return {
        "is_authenticated": True,
        "found": True,
        "plan": plan,
    }


def edit_care_plan(plan_id: str, operations: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Thực hiện cập nhật ít rủi ro (Nhóm A) trên kế hoạch đã có của chính người dùng:
    sửa tiêu đề/địa điểm/ghi chú, điền loài cây khi đang trống, thêm/sửa bước CULTURAL/RECHECK/NOTE,
    đánh dấu bước DONE/SKIPPED khi người dùng nói rõ.
    Ranh giới Nhóm A / Nhóm B do Core Server quyết định (trả 403 PROPOSAL_REQUIRED nếu là Nhóm B).
    """
    valid_input = EditCarePlanInput(plan_id=plan_id, operations=operations)
    user_id = get_authenticated_user_id()
    if not user_id:
        return {
            "status": "UNAUTHENTICATED",
            "detail": "Khách vãng lai chưa đăng nhập không thể sửa Kế hoạch chăm vườn.",
        }

    turn = get_agent_turn_context()
    client = CoreApiClient()
    serialized_ops = [op.model_dump(exclude_none=True) for op in valid_input.operations]
    busy_conflict = _busy_day_conflict(str(turn.get("message") or ""), serialized_ops)
    if busy_conflict:
        return {"status": "VALIDATION_ERROR", "error_code": "BUSY_DAY", "detail": busy_conflict}
    status_code, data = client.apply_agent_care_plan_edits(
        user_id=user_id,
        plan_id=valid_input.plan_id,
        operations=serialized_ops,
        trace_id=str(turn.get("trace_id") or ""),
        conversation_id=str(turn.get("conversation_id") or ""),
        idempotency_key=_build_idempotency_key("edit"),
    )

    if status_code == 403 and data.get("error_code") == "PROPOSAL_REQUIRED":
        return {
            "status": "PROPOSAL_REQUIRED",
            "detail": data.get("detail") or "Thao tác thuộc nhóm cần xác nhận.",
            "instruction": (
                "Thao tác này thuộc nhóm ảnh hưởng an toàn (Nhóm B). "
                "Hãy gọi công cụ propose_care_plan_change để tạo thẻ đề xuất cho người dùng bấm Áp dụng."
            ),
        }
    if status_code == 404:
        return {
            "status": "NOT_FOUND",
            "detail": data.get("detail") or "Không tìm thấy kế hoạch chăm vườn thuộc tài khoản này.",
        }
    if status_code >= 400:
        return {
            "status": "VALIDATION_ERROR",
            "error_code": data.get("error_code"),
            "detail": data.get("detail") or "Không thể cập nhật kế hoạch.",
        }

    return {
        "status": "APPLIED",
        "plan_id": data.get("plan_id") or valid_input.plan_id,
        "plan_title": data.get("plan_title") or "",
        "revision_ids": data.get("revision_ids") or [],
        "summary": data.get("summary") or "",
        "idempotent_replay": bool(data.get("idempotent_replay", False)),
        "plan": data.get("plan"),
    }


def _check_proposal_ops_guardrail(operations: List[Dict[str, Any]]) -> Optional[str]:
    """
    Chốt chặn Agent trước khi gửi đề xuất sang Core (TASK-39 mục 2.4):
    - Kiểm tra hoạt chất cấm trong tên bước, ghi chú, liều lượng của các bước SPRAY (hoặc tạo kế hoạch mới).
    - Nếu có bước SPRAY và biết ngữ cảnh thu hoạch cận kề (<= 0 ngày / ngày thu hoạch = hôm nay) mà không nêu sinh học:
      Core vẫn là chốt chặn PHI cuối cùng theo Product.PhiDays thật trong DB.
    """
    def _scan_text(text: Optional[str]) -> List[str]:
        return find_banned_substances(text or "")

    for op in operations:
        texts_to_check = [op.get("title"), op.get("dosage_text"), op.get("notes")]
        for st in op.get("steps") or []:
            if isinstance(st, dict):
                texts_to_check.extend([st.get("title"), st.get("dosage_text"), st.get("notes")])
        for txt in texts_to_check:
            banned = _scan_text(txt)
            if banned:
                return (
                    f"Chặn đề xuất vì chứa hoạt chất CẤM sử dụng tại Việt Nam: {', '.join(banned)}. "
                    "Tuyệt đối không đưa hoạt chất cấm vào kế hoạch chăm vườn."
                )
    return None


PLANT_UNKNOWN = "KHONG_RO"
NO_DISEASE = "KHONG_CO"


def _check_plan_subject(operations: List[Dict[str, Any]]) -> Optional[str]:
    """
    Model đôi khi quên loài cây hoặc bệnh dù người dùng đã nói: bắt nó điền lại thay vì lưu kế hoạch thiếu.
    KHONG_RO / KHONG_CO là lựa chọn có chủ ý (người dùng không nói, hoặc ngoài danh mục) nên bỏ đi trước khi gửi Core.
    """
    for op in operations:
        missing = []
        if op.get("op") == "create_plan":
            if not (op.get("plant_name") or "").strip() and not op.get("plant_id"):
                missing.append(f"plant_name (chỉ điền '{PLANT_UNKNOWN}' nếu người dùng chưa nói cây gì)")
            if not (op.get("disease_code") or "").strip():
                missing.append(f"disease_code (chỉ điền '{NO_DISEASE}' nếu người dùng không nhắc tới bệnh nào)")
        if missing:
            return f"Thiếu {' và '.join(missing)} cho create_plan. Hãy gọi lại theo đúng điều người dùng đã nói."
        for field, marker in (("plant_name", PLANT_UNKNOWN), ("disease_code", NO_DISEASE)):
            if str(op.get(field) or "").strip().upper() == marker:
                op.pop(field)
    return None


def _drop_plant_as_place(operations: List[Dict[str, Any]]) -> None:
    """Chưa biết vườn ở đâu, mô hình điền tên cây vào nơi trồng ("Nơi trồng: Cam / Cây có múi", web thật 25/12)."""
    for op in operations:
        if op.get("location") and same_place(op["location"], op.get("plant_name")) and not place_from_text(op["location"]):
            op.pop("location")


def _fill_missing_harvest_date(operations: List[Dict[str, Any]], days: Optional[int]) -> None:
    """
    Người dùng nói ngày thu hoạch ngay trong câu nhưng model quên ghi: điền giúp, vì thiếu ngày này thì
    Core không kiểm tra được thời gian cách ly. Ngày vẫn hiện trên thẻ để người dùng xem trước khi bấm Áp dụng.
    """
    creates = [op for op in operations if op.get("op") == "create_plan"]
    if days is None or len(creates) != 1 or any(op.get("harvest_date") for op in operations):
        return
    creates[0]["harvest_date"] = (today_vn() + timedelta(days=days)).isoformat()


def _fix_last_year_dates(operations: List[Dict[str, Any]]) -> Dict[str, str]:
    """
    UAT 23/12: cuối năm, mô hình viết "22/01/2026" cho ngày hái tháng sau (đúng ra là 2027). Ngày đã qua hơn một tháng
    mà cộng một năm thì rơi vào nửa năm tới thì chắc là viết nhầm năm. Ngày vừa qua (việc trễ) thì giữ nguyên.
    """
    today = today_vn()
    changed: Dict[str, str] = {}  # để sửa cả câu tóm tắt trên thẻ (web thật 25/12: thẻ ghi 24/01/2026, ngày thật là 2027)
    for op in operations:
        for item, field in [(op, "harvest_date"), (op, "scheduled_date"), *((s, "scheduled_date") for s in op.get("steps") or [])]:
            given = _iso_date(item.get(field)) if item.get(field) else None
            if given is None or (today - given).days <= 31:
                continue
            fixed = given + timedelta(days=365)
            try:
                fixed = given.replace(year=given.year + 1)
            except ValueError:
                pass
            if 0 <= (fixed - today).days <= 183:
                item[field] = fixed.isoformat()
                changed[f"{given:%d/%m/%Y}"] = f"{fixed:%d/%m/%Y}"
                changed[given.isoformat()] = fixed.isoformat()
    return changed


def _drop_guessed_harvest_steps(operations: List[Dict[str, Any]]) -> bool:
    """UAT 23/12: chưa biết ngày hái mà thẻ vẫn có bước "Thu hoạch 20/01" do mô hình tự đặt. Bỏ bước đó đi."""
    dropped = False
    for op in operations:
        steps = op.get("steps")
        if op.get("op") != "create_plan" or op.get("harvest_date") or not steps:
            continue
        kept = [s for s in steps if s.get("step_type") != "HARVEST"]
        if kept and len(kept) != len(steps):
            op["steps"] = kept
            dropped = True
    return dropped


_NO_SPRAY = re.compile(r"(?<!\w)(?:khong|ko|khoi|dung) (?:can |muon )?(?:phun|xit)(?!\w)")
_ASKED_SPRAY = re.compile(r"(?<!\w)co (?:phun|xit)(?!\w)(?!.*(?<!\w)sinh hoc)")
_AFTER_SPRAY = re.compile(r"\s*sau (?:khi |lần |đợt )?phun(?: thuốc)?(?!\w)", re.IGNORECASE)
_NO_WAIT_SPRAY = re.compile(r"trichoderma|bacillus|sinh học|vi sinh|nước sạch|nước vôi", re.IGNORECASE)


def _all_medicines(client: Any) -> Dict[int, Any]:
    try:
        return {m.id: m for m in client.search_medicines().items}
    except ConnectionError:
        return {}  # Không đọc được kho thì coi như mọi thuốc đều cần cách ly


def _needs_no_wait(step: Dict[str, Any], medicines: Dict[int, Any]) -> bool:
    """Lần phun dùng được cả khi chưa biết ngày hái: thuốc sinh học không cần cách ly."""
    if step.get("product_id"):
        medicine = medicines.get(step["product_id"])
        return medicine is not None and bool(pre_filter_medicines([medicine.model_dump()], None)[0])
    return bool(_NO_WAIT_SPRAY.search(str(step.get("title") or "")))


def _spray_into_plan_without_harvest(
    operations: List[Dict[str, Any]], plan_id: str, plan: Optional[Dict[str, Any]], turn: Dict[str, Any], user_id: str, client: Any,
) -> Optional[str]:
    """
    Kế hoạch đã lưu mà chưa có ngày hái: không thêm lần phun cần cách ly, không đổi lần phun sang thuốc cần cách ly.
    Người dùng nói ngày hái ngay trong câu thì ghi luôn ngày đó để Core kiểm tra. Trả câu cần hỏi, None khi không vướng.
    """
    sprays = [op for op in operations
              if (op.get("op") == "add_step" and op.get("step_type") == "SPRAY")
              or (op.get("op") == "update_step" and (op.get("product_id") or op.get("step_type") == "SPRAY"))]
    if not sprays or any(op.get("op") == "update_plan" and op.get("harvest_date") for op in operations):
        return None
    plan = plan or client.fetch_farmer_care_plan(user_id, plan_id)
    if not plan or plan.get("harvest_date"):
        return None  # Không đọc được kế hoạch thì để Core trả lỗi như cũ
    medicines = _all_medicines(client)
    waiting = [op for op in sprays if not _needs_no_wait(op, medicines)]
    if not waiting:
        return None
    days = turn.get("message_harvest_days")
    if days is not None:
        operations.insert(0, {"op": "update_plan", "harvest_date": (today_vn() + timedelta(days=int(days))).isoformat()})
        return None
    names = [medicines[op["product_id"]].name if op.get("product_id") in medicines else str(op.get("title") or "thuốc") for op in waiting]
    return (
        f"Kế hoạch chưa có ngày hái nên chưa thêm được {', '.join(dict.fromkeys(names))}: không biết có kịp hết thời gian cách ly không. "
        "KHÔNG gọi lại để thêm thuốc này. Nói rõ lý do đó, hỏi khoảng bao lâu nữa thì hái, và nói khi biết ngày hái Lavi thêm ngay. "
        "Cần xử lý sớm thì gợi ý thuốc sinh học không cần cách ly."
    )


def _pending_spray_left_out(operations: List[Dict[str, Any]], turn: Dict[str, Any]) -> Optional[str]:
    """Vừa biết ngày hái mà đề xuất quên lần phun đang chờ: trả lại cho mô hình đúng một lần mỗi lượt."""
    shared = turn.get("shared") or {}
    pending = shared.get("pending_spray")
    if not pending or not any(op.get("op") == "update_plan" and op.get("harvest_date") for op in operations):
        return None
    sprays = [op for op in operations if op.get("op") == "add_step" and op.get("step_type") == "SPRAY"]
    if sprays:
        if pending.get("follows_expert"):
            for op in sprays:
                op["dosage_text"] = DOSE_NOT_GIVEN  # Bệnh do chuyên gia kết luận: chưa có liều được duyệt
        return None
    if shared.get("asked_pending_spray"):
        return None
    shared["asked_pending_spray"] = True
    return (
        f"Đề xuất còn thiếu lần phun đang chờ ngày hái: \"{pending['text']}\". Giờ đã biết ngày hái: gọi lại với cả update_plan "
        "(harvest_date) và add_step step_type SPRAY kèm product_id (tra query_pesticide_store nếu chưa có), ngày phun từ mai trở đi. "
        "Thuốc không kịp hết thời gian cách ly thì chỉ gửi update_plan, và nói rõ là KHÔNG thêm lần phun."
    )


def _drop_sprays_without_harvest(operations: List[Dict[str, Any]], turn: Dict[str, Any], user_id: str, client: Any) -> List[str]:
    """
    Chưa biết ngày hái thì không biết thuốc có kịp hết thời gian cách ly: thẻ tạo kế hoạch bỏ lần phun, chỉ giữ thuốc sinh học
    không cần cách ly. Web thật 25/12: thẻ có Antracol còn cảnh báo bên dưới lại nói chưa dùng được thuốc đó.
    Lavi đang tính theo một ngày hái mà mô hình quên ghi thì điền ngày đó, để Core kiểm tra được. Trả tên các lần phun đã bỏ.
    """
    creates = [op for op in operations if op.get("op") == "create_plan" and not op.get("harvest_date")
               and op.get("steps")]
    if not creates or any(op.get("harvest_date") for op in operations):
        return []
    days = turn.get("harvest_days_left")
    if days is not None and not harvest_is_unknown(str(turn.get("message") or "")):
        for op in creates:
            op["harvest_date"] = (today_vn() + timedelta(days=int(days))).isoformat()
        return []
    medicines = _all_medicines(client)
    dropped: List[str] = []
    message = str(turn.get("message") or "")
    # Mô hình có lúc tự bỏ lần phun: vẫn nhắc thuốc chuyên gia đã gắn, để báo ngày hái là có lại
    if _FOLLOWS_EXPERT.search(message) and not _NO_SPRAY.search(fold_text(message)):
        notes = str((_expert_record(message, user_id, client) or {}).get("expert_notes") or "")
        attached = [medicines.get(int(i)) for line in _EXPERT_MEDICINE.findall(notes) for i in re.findall(r"/store/(\d+)", line)]
        dropped = [m.name for m in attached if m is not None and not pre_filter_medicines([m.model_dump()], None)[0]]
    for op in creates:
        kept = []
        for step in op["steps"]:
            medicine = medicines.get(step.get("product_id"))
            if step.get("step_type") != "SPRAY" or _needs_no_wait(step, medicines):
                kept.append(step)
            else:
                name = medicine.name if medicine else str(step.get("title") or "")
                if name and name not in dropped:
                    dropped.append(name)
        if len(kept) != len(op["steps"]):
            op["steps"] = [{k: v for k, v in s.items() if k != "step_order"} for s in kept]
            for step in op["steps"]:
                if _AFTER_SPRAY.search(str(step.get("title") or "")):
                    step["title"] = _AFTER_SPRAY.sub("", step["title"]).strip() or step["title"]
    has_spray = any(s.get("step_type") == "SPRAY" for op in creates for s in op["steps"])
    if not dropped and not has_spray and _ASKED_SPRAY.search(fold_text(message)) and not _NO_SPRAY.search(fold_text(message)):
        dropped = [MEDICINE_NOT_CHOSEN]
    return dropped


def _align_harvest_step(operations: List[Dict[str, Any]]) -> None:
    """Thẻ ghi "Ngày hái 21/02" mà việc Thu hoạch lại ngày 23/02 thì người dùng không biết theo ngày nào. Thu nhiều đợt thì giữ nguyên."""
    for op in operations:
        harvests = [s for s in op.get("steps") or [] if s.get("step_type") == "HARVEST"]
        if op.get("op") == "create_plan" and op.get("harvest_date") and len(harvests) == 1:
            harvests[0]["scheduled_date"] = op["harvest_date"]


_BEFORE_HARVEST = r"truoc (?:khi |luc |ngay )?(?:dao|do|hai|gat|thu hoach|nho)(?!\w)"
_DAYS = r"(\d+)(?:\s*(?:-|–|den|toi)\s*(\d+))? ngay"
_DAYS_BEFORE_HARVEST = re.compile(rf"{_BEFORE_HARVEST}(?: (?!khong|dung)[a-z]+){{0,3}} \(?{_DAYS}|{_DAYS} {_BEFORE_HARVEST}")


def _days_before_harvest(text: str) -> Optional[Tuple[int, int]]:
    """"Trước khi đào 10 đến 14 ngày" -> (10, 14)."""
    found = _DAYS_BEFORE_HARVEST.search(fold_text(text))
    if not found:
        return None
    first, second = (found.group(1), found.group(2)) if found.group(1) else (found.group(3), found.group(4))
    near, far = sorted((int(first), int(second or first)))
    return (near, far) if 0 < far <= 60 else None


def _align_before_harvest_steps(operations: List[Dict[str, Any]], message: str, user_id: str, client: Any) -> None:
    """
    Việc "cắt thân lá trước khi đào củ 10 đến 14 ngày" phải tính lùi từ ngày hái. Thử thật 26/12: cả 2 lần mô hình đều xếp vào
    ngày mai, cắt thân sớm 19 ngày là mất củ. Tên việc không ghi số ngày thì lấy số trong lời chuyên gia.
    """
    for op in operations:
        steps = op.get("steps") or []
        harvest = _parse_day(op.get("harvest_date"))
        if op.get("op") != "create_plan" or harvest is None:
            continue
        moved = False
        for step in steps:
            title = str(step.get("title") or "")
            folded = fold_text(title)
            if step.get("step_type") != "CULTURAL" or not (re.search(_BEFORE_HARVEST, folded) or "than la" in folded):
                continue
            window = _days_before_harvest(title) or _days_before_harvest(f"{step.get('notes') or ''} . {step.get('dosage_text') or ''}")
            if window is None and re.search(_BEFORE_HARVEST, folded) and _FOLLOWS_EXPERT.search(message):
                window = _days_before_harvest(str((_expert_record(message, user_id, client) or {}).get("expert_notes") or ""))
            if window is None:
                continue
            earliest, latest = harvest - timedelta(days=window[1]), harvest - timedelta(days=window[0])
            day = _parse_day(step.get("scheduled_date"))
            if latest < today_vn() or (day is not None and earliest <= day <= latest):
                continue
            step["scheduled_date"] = max(earliest, today_vn()).isoformat()
            moved = True
        if moved:
            op["steps"] = [{k: v for k, v in s.items() if k != "step_order"} for s in sorted(steps, key=lambda s: str(s.get("scheduled_date") or "9999"))]


def _parse_day(value: Any) -> Optional[date]:
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


# Bà con tự nói tới nhiều thuốc hoặc nhiều lần phun thì giữ nguyên theo lời họ
_WANTS_MORE_SPRAYS = re.compile(r"luân phiên|luan phien|(?:hai|ba|2|3)\s*(?:loại|loai|thuốc|thuoc|lần|lan)|đợt|dot|xen kẽ|xen ke", re.IGNORECASE)


def _keep_one_medicine(operations: List[Dict[str, Any]], message: str) -> bool:
    """
    Nhờ Lavi chọn giúp thì thẻ chỉ có MỘT lần phun, một thuốc (UAT 23/12: hai thuốc thì không biết mua loại nào; web thật 24/12:
    xếp sẵn hai lần phun khi chưa kiểm tra lại vườn). Giữ lần phun đầu tiên, phun nữa hay không thì xem lá rồi hãy quyết.
    """
    if _WANTS_MORE_SPRAYS.search(message) or not re.search(r"có phun thuốc|co phun thuoc", message, re.IGNORECASE):
        return False
    dropped = False
    for op in operations:
        steps = op.get("steps") or []
        sprays = sorted((s for s in steps if s.get("step_type") == "SPRAY" and s.get("product_id")), key=lambda s: str(s.get("scheduled_date") or ""))
        if op.get("op") != "create_plan" or len(sprays) < 2:
            continue
        op["steps"] = [s for s in steps if s.get("step_type") != "SPRAY" or s is sprays[0]]
        sprays[0]["title"] = re.sub(r"\s*\(?lần (?:1|đầu|thứ nhất)\)?(?!\w)", "", str(sprays[0].get("title") or ""), flags=re.IGNORECASE).strip()
        dropped = True
    return dropped


def _drop_misplaced_doses(operations: List[Dict[str, Any]]) -> None:
    """Mô hình hay chép liều thuốc vào cả việc dọn lá, kiểm tra, thu hoạch: liều chỉ có nghĩa ở việc phun và bón."""
    for op in operations:
        # Liều pha thuốc trừ bệnh bị chép nguyên sang việc bón phân (thử 23/12)
        sprays = {str(s.get("dosage_text")).strip() for s in op.get("steps") or [] if s.get("step_type") == "SPRAY" and s.get("dosage_text")}
        for step in op.get("steps") or []:
            if step.get("step_type") == "FERTILIZE" and not step.get("product_id") and str(step.get("dosage_text") or "").strip() in sprays:
                step.pop("dosage_text", None)
        for step in (op, *(op.get("steps") or [])):
            if step.get("step_type") in {"CULTURAL", "RECHECK", "HARVEST", "NOTE"}:
                step.pop("dosage_text", None)


GENERAL_DOSE_LABEL = "Liều chung, xem lại nhãn: "
NO_DOSE_TEXT = "Cửa hàng chưa có liều: xem trên nhãn hoặc hỏi kỹ sư"
_DOSE_NUMBER = re.compile(r"\d\s*(?:g|kg|mg|ml|cc|lít|gói|viên|chai)(?!\w)", re.IGNORECASE)


def dose_kind(resolved_usage: Dict[str, Any]) -> str:
    """crop: có liều đúng cây này; general: chỉ có liều chung (bao bì, lúa, ngô...); none: kho không có con số nào."""
    if resolved_usage.get("scope") in {"DISEASE", "PLANT"}:
        return "crop"
    text = f"{resolved_usage.get('dose_text') or ''} {resolved_usage.get('dosage_instruction') or ''}"
    return "general" if resolved_usage.get("scope") == "PACKAGE" and _DOSE_NUMBER.search(text) else "none"


_PLAIN_NAME_WORDS = {"thuoc", "tru", "che", "pham", "sinh", "hoc", "nam", "sau", "benh", "phan", "bon"}


def _brand(name: str) -> str:
    return next((w for w in re.findall(r"[a-z0-9]+", fold_text(name)) if len(w) >= 4 and w not in _PLAIN_NAME_WORDS), "")


def _fix_product_by_title(operations: List[Dict[str, Any]], client: Any) -> None:
    """
    Thử với Gemini 25/12: bước ghi "Phun Antracol 70WP" mà gắn mã của Ridomil, thời gian cách ly tính theo thuốc sai.
    Tên bước nêu đúng một thuốc trong kho thì gắn theo tên, lấy lại liều của thuốc đó.
    """
    steps = [s for op in operations for s in (op, *(op.get("steps") or [])) if s.get("product_id") and s.get("title")]
    if not steps:
        return
    medicines = _all_medicines(client)
    brands = {i: _brand(m.name) for i, m in medicines.items()}
    for step in steps:
        words = set(re.findall(r"[a-z0-9]+", fold_text(str(step["title"]))))
        named = [i for i, brand in brands.items() if brand and brand in words]
        if len(named) != 1 or named[0] == step["product_id"] or brands.get(step["product_id"]) == brands[named[0]]:
            continue
        logger.warning(f"[plan] product_id {step['product_id']} does not match step title, using {named[0]}")
        step["product_id"] = named[0]
        dose = str(medicines[named[0]].dosage_instruction or "")
        step["dosage_text"] = (GENERAL_DOSE_LABEL + dose)[:300] if _DOSE_NUMBER.search(dose) else NO_DOSE_TEXT


_OLD_MEDICINE_WORDS = re.compile(r"(?<!\w)(?:thuốc|chế phẩm|pha|liều|phun|xịt|bón)(?!\w)", re.IGNORECASE)


def _fill_missing_doses(operations: List[Dict[str, Any]], plan: Optional[Dict[str, Any]], disease_code: Optional[str], client: Any) -> None:
    """
    Thử với Gemini 26/12: đổi bước phun sang Antracol mà mô hình quên ghi liều, Core giữ nguyên liều (và ghi chú) của thuốc cũ.
    Bước có thuốc mà trống liều, hoặc đổi thuốc mà chép lại đúng liều cũ, thì lấy liều trong kho của chính thuốc đó.
    """
    old_steps = {str(s.get("id")): s for s in (plan or {}).get("steps") or []}
    missing = []
    for op in operations:
        for step in (op, *(op.get("steps") or [])):
            if not step.get("product_id"):
                continue
            old = old_steps.get(str(step.get("step_id"))) if step.get("op") == "update_step" else None
            kind = step.get("step_type") or (old or {}).get("step_type")
            if kind not in {"SPRAY", "FERTILIZE"}:
                continue
            dose = str(step.get("dosage_text") or "").strip()
            if old:
                old_dose = str(old.get("dosage_text") or "").strip()
                if old.get("product_id") == step["product_id"]:
                    if not dose and old_dose:
                        step.pop("dosage_text", None)  # Cùng thuốc: giữ liều đang có
                        continue
                else:
                    if not step.get("notes") and _OLD_MEDICINE_WORDS.search(str(old.get("notes") or "")):
                        step["notes"] = ""  # Ghi chú cũ nói về thuốc cũ
                    if dose and dose == old_dose:
                        dose = ""
            if not dose:
                missing.append((step, kind))
    if not missing:
        return
    medicines = _all_medicines(client)
    code = next((op["disease_code"] for op in operations if op.get("disease_code")), disease_code)
    if code:
        try:
            medicines.update({m.id: m for m in client.search_medicines(disease_code=code).items})
        except ConnectionError:
            pass
    for step, kind in missing:
        medicine = medicines.get(step["product_id"])
        usage = getattr(medicine, "resolved_usage", None)
        text = next((t for t in ((usage.dose_text, usage.dosage_instruction) if usage else ()) if t and _DOSE_NUMBER.search(t)), "")
        own = bool(text) and usage.scope in {"DISEASE", "PLANT"}
        text = text or str(getattr(medicine, "dosage_instruction", "") or "")
        if kind == "FERTILIZE":
            step["dosage_text"] = text[:300]
        elif _DOSE_NUMBER.search(text):
            step["dosage_text"] = (text if own else GENERAL_DOSE_LABEL + text)[:300]
        else:
            step["dosage_text"] = NO_DOSE_TEXT


def _label_general_doses(operations: List[Dict[str, Any]], disease_code: Optional[str], client: CoreApiClient) -> Optional[str]:
    """
    Thuốc chưa có liều riêng cho cây này thì dùng liều chung của kho và ghi rõ đó là liều chung.
    Kho không có con số nào thì số trong bước là do mô hình tự đặt: thay bằng câu nhắc xem nhãn.
    Trả về câu dặn mô hình nói lại cho đúng, None khi không phải sửa gì.
    """
    steps = [s for op in operations for s in (op, *(op.get("steps") or []))
             if s.get("step_type") == "SPRAY" and s.get("product_id") and re.search(r"\d", str(s.get("dosage_text") or ""))]
    code = next((op["disease_code"] for op in operations if op.get("disease_code")), disease_code)
    if not steps:
        return None
    if code:
        try:
            items = client.search_medicines(disease_code=code).items
        except ConnectionError:
            return None
        kinds = {i.id: dose_kind(i.resolved_usage.model_dump()) for i in items if i.resolved_usage}
    else:
        # Kế hoạch không có mã bệnh thì không biết liều riêng: số trong kho chỉ là liều chung
        kinds = {i: "general" if _DOSE_NUMBER.search(str(m.dosage_instruction or "")) else "none"
                 for i, m in _all_medicines(client).items()}
    notes = {}
    for step in steps:
        kind = kinds.get(step["product_id"])
        if kind == "none":
            step["dosage_text"] = NO_DOSE_TEXT
            notes[kind] = "Kho không có liều của thuốc này: nói rõ là phải xem nhãn, KHÔNG nêu con số nào."
        elif kind == "general" and "liều chung" not in step["dosage_text"].lower():
            step["dosage_text"] = (GENERAL_DOSE_LABEL + step["dosage_text"])[:300]
            notes[kind] = "Thẻ đang ghi liều chung vì chưa có liều riêng cho cây này: nói rõ là liều chung và nhắc xem lại nhãn trước khi pha."
    return " ".join(notes.values()) or None


def _ask_for_steps_once(operations: List[Dict[str, Any]], turn: Dict[str, Any]) -> Optional[str]:
    """UAT 20/12: "lập kế hoạch cho tôi" mà thẻ không có việc nào thì vô dụng. Trả lại cho model đúng một lần mỗi lượt."""
    shared = turn.get("shared")
    if shared is None or shared.get("asked_for_steps"):
        return None
    creates = [op for op in operations if op.get("op") == "create_plan"]
    has_steps = any(op.get("op") == "add_step" for op in operations) or any(op.get("steps") for op in creates)
    if not creates or has_steps:
        return None
    shared["asked_for_steps"] = True
    return (
        "Thẻ chưa có việc nào nên nông dân không dùng được. Gọi lại create_plan với steps gồm đủ các việc người dùng nêu; "
        "họ chưa nêu thì xếp 4 đến 8 việc chăm sóc hợp với cây và bệnh trong hai tuần tới, mỗi việc có title, step_type, "
        "scheduled_date, time_of_day và notes nói làm thế nào. Không đưa bước phun thuốc nếu người dùng chưa chọn thuốc. "
        "Chỉ khi người dùng nói rõ muốn kế hoạch trống thì gửi lại y nguyên."
    )


def _use_first_day_of_named_month(operations: List[Dict[str, Any]], message: str) -> Optional[str]:
    """Người dùng chỉ nói "tháng 2 mới hái": model hay tự chọn ngày 28. Đặt ngày sớm nhất của tháng cho an toàn và báo là tạm tính."""
    first = named_harvest_month(message)
    if first is None:
        return None
    for op in operations:
        given = _iso_date(op.get("harvest_date")) if op.get("harvest_date") else None
        if op.get("op") in {"create_plan", "update_plan"} and given and (given.year, given.month) == (first.year, first.month):
            op["harvest_date"] = first.isoformat()
            for step in op.get("steps") or []:
                if step.get("step_type") == "HARVEST":
                    step["scheduled_date"] = first.isoformat()
            return (
                f"Người dùng chỉ nói tháng {first.month}, chưa nói ngày. Hệ thống tạm ghi {first:%d/%m/%Y} (sớm nhất) để tính thời gian "
                "cách ly cho an toàn. PHẢI nói rõ đây là ngày tạm và hỏi lại khoảng ngày nào hái."
            )
    return None


# Trùng với tiêu đề ghi chú do CareScheduler.cs của Core tạo ra
STOP_SPRAY_NOTE_PREFIX = "Ngừng phun thuốc"


def _iso_date(value: Any) -> Optional[date]:
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _align_steps_with_harvest(operations: List[Dict[str, Any]], plan: Dict[str, Any]) -> List[str]:
    """
    Đổi ngày thu hoạch của kế hoạch đã có: bỏ các lần phun chưa làm nay phạm thời gian cách ly và dời bước thu hoạch
    theo ngày mới. Core chặn cả đề xuất nếu còn một lần phun phạm, mà model hay thử lại đến hết lượt vì không biết bỏ
    bước nào. Mọi thay đổi vẫn hiện trên thẻ đề xuất để người dùng duyệt. Trả về các câu mô tả phần được thêm.
    """
    harvest_op = next((op for op in operations if op.get("op") == "update_plan" and op.get("harvest_date")), None)
    new_harvest = _iso_date(harvest_op["harvest_date"]) if harvest_op else None
    if new_harvest is None:
        return []

    touched = {str(op.get("step_id")) for op in operations if op.get("step_id")}
    extra: List[Dict[str, Any]] = []
    notes: List[str] = []
    for step in plan.get("steps") or []:
        step_id, when = str(step.get("id")), _iso_date(step.get("scheduled_date"))
        if step.get("status") != "TODO" or when is None or step_id in touched:
            continue
        if step.get("step_type") == "SPRAY" and step.get("product_phi_days") is not None:
            if when > new_harvest - timedelta(days=max(0, int(step["product_phi_days"]))):
                extra.append({"op": "delete_step", "step_id": step_id, "title": step.get("title")})
                notes.append(f"bỏ lần phun ngày {when:%d/%m} vì không kịp hết thời gian cách ly")
        elif step.get("step_type") == "HARVEST" and when != new_harvest:
            extra.append({"op": "update_step", "step_id": step_id, "title": step.get("title"),
                          "scheduled_date": new_harvest.isoformat()})
            notes.append(f"dời bước thu hoạch sang {new_harvest:%d/%m}")

    # Bộ lập lịch đặt ghi chú "Ngừng phun thuốc" vào hôm sau lần phun cuối: bỏ bớt lần phun thì ghi chú phải dời theo
    dropped = {op["step_id"] for op in extra if op["op"] == "delete_step"}
    if dropped:
        sprays = [
            _iso_date(s.get("scheduled_date")) for s in plan.get("steps") or []
            if s.get("step_type") == "SPRAY" and s.get("status") != "SKIPPED" and str(s.get("id")) not in dropped
        ]
        last_spray = max((d for d in sprays if d), default=None)
        for step in plan.get("steps") or []:
            if step.get("step_type") != "NOTE" or step.get("status") != "TODO" or str(step.get("id")) in touched:
                continue
            if not str(step.get("title") or "").startswith(STOP_SPRAY_NOTE_PREFIX):
                continue
            if last_spray is None:
                extra.append({"op": "delete_step", "step_id": str(step.get("id")), "title": step.get("title")})
            else:
                extra.append({"op": "update_step", "step_id": str(step.get("id")), "title": step.get("title"),
                              "scheduled_date": (last_spray + timedelta(days=1)).isoformat()})

    # Core kiểm tra lần lượt từng thao tác: xóa bước, rồi đổi ngày thu hoạch, rồi mới sửa / thêm bước.
    # Thu hoạch sớm lên thì phải dời lần phun về trước khi đổi ngày.
    old_harvest = _iso_date(plan.get("harvest_date"))
    earlier = old_harvest is not None and new_harvest < old_harvest
    step_types = {str(s.get("id")): s.get("step_type") for s in plan.get("steps") or []}

    def _rank(op: Dict[str, Any]) -> int:
        if op.get("op") == "delete_step":
            return 0
        if op is harvest_op:
            return 2
        if earlier and op.get("op") == "update_step" and step_types.get(str(op.get("step_id"))) == "SPRAY":
            return 1
        return 3

    operations[:] = sorted([*operations, *extra], key=_rank)
    return notes


_THAT_DAY = re.compile(r"\b(?:hôm|ngày|bữa)\s+(?:đó|ấy|đấy)\b", re.IGNORECASE)
_DAY_MONTH = re.compile(r"(?<![\d/])(\d{1,2})[/-](\d{1,2})(?![\d])")


def _wrong_day_question(message: str, operations: List[Dict[str, Any]], plan: Dict[str, Any]) -> Optional[str]:
    """
    "Tôi bận 23/12, dời lần phun hôm đó": nếu ngày 23/12 không có bước nào thì model hay tự dời một lần phun khác.
    Trả về câu cần hỏi lại; None nếu câu không trỏ tới một ngày cụ thể hoặc ngày đó đúng là có bước.
    """
    mentioned = {(int(d), int(m)) for d, m in _DAY_MONTH.findall(message)}
    if len(mentioned) != 1 or not _THAT_DAY.search(message):
        return None
    if not any(op.get("op") in {"update_step", "delete_step"} for op in operations):
        return None
    dates = sorted({d for s in plan.get("steps") or []
                    if s.get("status") == "TODO" and (d := _iso_date(s.get("scheduled_date")))})
    day_no, month_no = next(iter(mentioned))
    if any((d.day, d.month) == (day_no, month_no) for d in dates):
        return None
    listed = ", ".join(f"{d:%d/%m}" for d in dates) or "chưa có ngày nào"
    return (f"Kế hoạch không có bước nào vào ngày {day_no:02d}/{month_no:02d}. Các ngày đang có việc: {listed}. "
            "Nói rõ điều này với người dùng và hỏi họ muốn đổi bước nào; không tự chọn bước khác.")


def _busy_day_conflict(message: str, operations: List[Dict[str, Any]]) -> Optional[str]:
    """
    "Mai mốt tôi bận, dời lần phun hôm nay giúp" mà Lavi dời đúng sang ngày mai (thử 24/12). Trả về câu báo kèm ngày rảnh
    gần nhất để Lavi gọi lại; None khi không việc nào rơi vào lúc bận.
    """
    busy = busy_days(message)
    for op in operations:
        day = _iso_date(op.get("scheduled_date"))
        if op.get("op") not in {"update_step", "add_step"} or day not in busy:
            continue
        part = busy[day]
        if part and op.get("time_of_day") and op["time_of_day"] != part:
            continue
        free = day
        while free in busy:
            free += timedelta(days=1)
        listed = ", ".join(f"{d:%d/%m}" for d in busy)
        return (f"Người dùng vừa nói bận ngày {listed} mà việc này lại xếp vào {day:%d/%m}. Gọi lại công cụ với "
                f"scheduled_date {free.isoformat()} (ngày rảnh gần nhất), sửa cả summary theo ngày mới, không cần hỏi lại.")
    return None


_DAY_TAKEN = re.compile(r"trùng ngày với việc phun khác|rơi vào ngày bận")
_CANNOT_MOVE = re.compile(r"khoảng cách tối thiểu|vượt số lần tối đa")


def _added_sprays(operations: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [op for op in operations if op.get("op") == "add_step" and op.get("step_type") == "SPRAY"]


def _user_wants_spray(turn: Dict[str, Any]) -> bool:
    """Người dùng nhờ thêm lần phun ở câu này hoặc câu ngay trước, không phải mô hình tự thêm."""
    message = str(turn.get("message") or "")
    return bool((turn.get("shared") or {}).get("pending_spray")) or ("?" not in message and bool(ADDS_SPRAY.search(fold_text(message))))


def _move_sprays(operations: List[Dict[str, Any]], summary: str, days: int) -> tuple:
    """Dời mọi lần phun được thêm đi mấy ngày, sửa cả ngày ghi trong tên bước, ghi chú và câu tóm tắt."""
    moved: Dict[str, str] = {}
    for op in _added_sprays(operations):
        old = _iso_date(op.get("scheduled_date"))
        if old:
            new = old + timedelta(days=days)
            for style in ("%Y-%m-%d", "%d/%m/%Y", "%d/%m"):
                moved[old.strftime(style)] = new.strftime(style)
    if not moved:
        return operations, summary
    pattern = re.compile(r"(?<!\d)(?:" + "|".join(re.escape(d) for d in sorted(moved, key=len, reverse=True)) + r")(?!\d)")

    def fix(text: Any) -> str:
        return pattern.sub(lambda m: moved[m.group()], str(text))

    sprays = [id(op) for op in _added_sprays(operations)]
    return [
        {**op, **{k: fix(op[k]) for k in ("scheduled_date", "title", "notes") if op.get(k)}} if id(op) in sprays else op
        for op in operations
    ], fix(summary)


def _day_list(sprays: List[Dict[str, Any]]) -> str:
    return ", ".join(f"{d:%d/%m}" for d in (_iso_date(op.get("scheduled_date")) for op in sprays) if d)


def _harvest_only_summary(operations: List[Dict[str, Any]], aligned: List[str]) -> str:
    """Các bước thêm mới đã bị bỏ: câu tóm tắt trên thẻ chỉ được nói phần còn lại."""
    harvest = next(_iso_date(op["harvest_date"]) for op in operations if op.get("op") == "update_plan" and op.get("harvest_date"))
    text = f"Đặt ngày thu hoạch {harvest:%d/%m/%Y}" if harvest else "Đặt ngày thu hoạch"
    return (f"{text}. Kèm theo: {'; '.join(aligned)}." if aligned else text)[:500]


def propose_care_plan_change(
    operations: List[Dict[str, Any]],
    summary: str,
    care_plan_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Tạo thẻ đề xuất thay đổi Kế hoạch chăm vườn (Nhóm B) để nông dân bấm [Áp dụng] hoặc [Bỏ qua]:
    tạo kế hoạch mới, đặt/đổi ngày thu hoạch, thêm/sửa/xóa bước phun SPRAY, xóa kế hoạch/bước,
    hoặc đổi trạng thái sang DONE/ARCHIVED.
    Core API kiểm tra thử PHI, thuốc cấm và IsAllowed ngay lúc tạo; không hợp lệ sẽ trả 422.
    """
    valid_input = ProposeCarePlanChangeInput(
        care_plan_id=care_plan_id,
        operations=operations,
        summary=summary,
    )
    user_id = get_authenticated_user_id()
    if not user_id:
        return {
            "status": "UNAUTHENTICATED",
            "detail": "Khách vãng lai chưa đăng nhập không thể tạo đề xuất Kế hoạch chăm vườn.",
        }

    serialized_ops = [op.model_dump(exclude_none=True) for op in valid_input.operations]
    guardrail_err = _check_proposal_ops_guardrail(serialized_ops)
    if guardrail_err:
        return {
            "status": "BLOCKED_GUARDRAIL",
            "detail": guardrail_err,
        }

    missing_subject = _check_plan_subject(serialized_ops)
    if missing_subject:
        return {"status": "VALIDATION_ERROR", "error_code": "PLAN_SUBJECT_REQUIRED", "detail": missing_subject}

    turn = get_agent_turn_context()
    busy_conflict = _busy_day_conflict(str(turn.get("message") or ""), serialized_ops)
    if busy_conflict:
        return {"status": "VALIDATION_ERROR", "error_code": "BUSY_DAY", "detail": busy_conflict}
    missing_steps = _ask_for_steps_once(serialized_ops, turn)
    if missing_steps:
        return {"status": "VALIDATION_ERROR", "error_code": "PLAN_STEPS_REQUIRED", "detail": missing_steps}
    fixed_years = _fix_last_year_dates(serialized_ops)
    _drop_plant_as_place(serialized_ops)
    _fill_missing_harvest_date(serialized_ops, turn.get("message_harvest_days"))
    guessed_month = _use_first_day_of_named_month(serialized_ops, str(turn.get("message") or ""))
    no_harvest_date = _drop_guessed_harvest_steps(serialized_ops)
    _align_harvest_step(serialized_ops)
    _drop_misplaced_doses(serialized_ops)
    client = CoreApiClient()
    _fix_product_by_title(serialized_ops, client)
    one_medicine = _keep_one_medicine(serialized_ops, str(turn.get("message") or ""))
    _drop_product_tags(serialized_ops)
    summary_text = _PRODUCT_ID_TAG.sub("", valid_input.summary)
    for wrong, right in fixed_years.items():
        summary_text = summary_text.replace(wrong, right)
    changes_harvest = bool(valid_input.care_plan_id) and any(
        op.get("op") == "update_plan" and op.get("harvest_date") for op in serialized_ops
    )
    aligned: List[str] = []
    message = str(turn.get("message") or "")
    current_plan = None
    if valid_input.care_plan_id and (changes_harvest or _THAT_DAY.search(message)):
        current_plan = client.fetch_farmer_care_plan(user_id, valid_input.care_plan_id)
    if current_plan:
        question = _wrong_day_question(message, serialized_ops, current_plan)
        if question:
            return {"status": "VALIDATION_ERROR", "error_code": "STEP_DATE_NOT_FOUND", "detail": question}
        if changes_harvest:
            aligned = _align_steps_with_harvest(serialized_ops, current_plan)
            if aligned:
                summary_text = f"{summary_text.rstrip('. ')}. Kèm theo: {'; '.join(aligned)}."[:500]

    if valid_input.care_plan_id:
        question = _spray_into_plan_without_harvest(serialized_ops, valid_input.care_plan_id, current_plan, turn, user_id, client)
        if question:
            return {"status": "VALIDATION_ERROR", "error_code": "HARVEST_DATE_REQUIRED", "detail": question}
        lost_spray = _pending_spray_left_out(serialized_ops, turn)
        if lost_spray:
            return {"status": "VALIDATION_ERROR", "error_code": "SPRAY_STEP_REQUIRED", "detail": lost_spray}
    _add_missing_expert_care(serialized_ops, message, user_id, client)
    _keep_expert_doses_only(serialized_ops, message, user_id, client)
    waiting_sprays = _drop_sprays_without_harvest(serialized_ops, turn, user_id, client)
    if waiting_sprays:
        if any(op.get("op") == "create_plan" and not op.get("steps") for op in serialized_ops):
            return {
                "status": "VALIDATION_ERROR", "error_code": "PLAN_STEPS_REQUIRED",
                "detail": "Chưa biết ngày hái nên thẻ chưa được có lần phun. Gọi lại create_plan với các việc không dùng thuốc: "
                          "tỉa bỏ phần bệnh, dọn vườn, thoát nước, kiểm tra lại lá.",
            }
        summary_text = f"Tạo kế hoạch \"{next(op.get('title') for op in serialized_ops if op.get('op') == 'create_plan')}\""[:500]
    _align_before_harvest_steps(serialized_ops, message, user_id, client)
    dose_plan = current_plan
    if dose_plan is None and valid_input.care_plan_id and any(op.get("product_id") for op in serialized_ops):
        dose_plan = client.fetch_farmer_care_plan(user_id, valid_input.care_plan_id)
    disease_code = (dose_plan or {}).get("disease_code")
    _fill_missing_doses(serialized_ops, dose_plan, disease_code, client)
    dose_note = _label_general_doses(serialized_ops, disease_code, client)

    def _send(ops: List[Dict[str, Any]], key: str, text: str):
        return client.create_care_plan_proposal(
            user_id=user_id,
            care_plan_id=valid_input.care_plan_id,
            operations=ops,
            summary=text,
            trace_id=str(turn.get("trace_id") or ""),
            conversation_id=str(turn.get("conversation_id") or ""),
            idempotency_key=_build_idempotency_key(key),
            auto_arrange=not names_task_days(message) and any(op.get("op") == "create_plan" for op in ops),
            extra_busy_dates=[d.isoformat() for d in busy_days(message)],
        )

    status_code, data = _send(serialized_ops, "proposal", summary_text)
    skipped_additions = False
    moved_note = unadded_note = ""
    if status_code == 422 and changes_harvest and any(op.get("op") == "add_step" for op in serialized_ops):
        refusal = str(data.get("detail") or "")
        sprays, wants_spray = _added_sprays(serialized_ops), _user_wants_spray(turn)
        # Web thật 25/12: vườn khác đã phun đúng ngày đó, thẻ âm thầm bỏ lần phun người dùng nhờ. Dời sang ngày trống gần nhất
        if sprays and wants_spray and _DAY_TAKEN.search(refusal) and not _CANNOT_MOVE.search(refusal):
            for days in range(1, 6):
                moved_ops, moved_summary = _move_sprays(serialized_ops, summary_text, days)
                next_code, next_data = _send(moved_ops, f"proposal-moved-{days}", moved_summary)
                if next_code < 400:
                    status_code, data = next_code, next_data
                    why = "là ngày cô chú bận" if "rơi vào ngày bận" in refusal else "các vườn của cô chú đã có lần phun khác"
                    moved_note = (f"Ngày {_day_list(sprays)} {why}, nên Lavi xếp lần phun này sang "
                                  f"{_day_list(_added_sprays(moved_ops))}. Cô chú muốn ngày khác thì nhắn Lavi nhé.")
                    serialized_ops, summary_text = moved_ops, moved_summary
                    break
                if not _DAY_TAKEN.search(str(next_data.get("detail") or "")):
                    break  # Vướng chuyện khác (thường là không kịp cách ly): dời thêm cũng không được
        if status_code == 422:
            # Mô hình hay thêm lại cả loạt lần phun đã có sẵn nên phạm khoảng cách: giữ phần đổi ngày, bỏ phần thêm
            kept = [op for op in serialized_ops if op.get("op") != "add_step"]
            kept_summary = _harvest_only_summary(kept, aligned)
            retry_code, retry_data = _send(kept, "proposal-harvest", kept_summary)
            if retry_code < 400:
                status_code, data, skipped_additions = retry_code, retry_data, True
                serialized_ops, summary_text = kept, kept_summary
                if sprays and wants_spray:
                    reason = re.sub(r"^Đề xuất vi phạm quy tắc lịch:\s*", "", refusal).strip().rstrip(".")
                    unadded_note = (f"Lavi đã soạn thẻ: {kept_summary.rstrip('.')}. Thẻ này CHƯA có lần phun cô chú nhờ, vì: "
                                    f"{reason or 'lần phun chưa đạt kiểm tra an toàn'}. Cô chú bấm Áp dụng để lưu ngày hái, "
                                    "rồi nhắn Lavi ngày phun khác nhé.")

    if status_code == 404:
        return {
            "status": "NOT_FOUND",
            "detail": data.get("detail") or "Không tìm thấy kế hoạch chăm vườn thuộc tài khoản này.",
        }
    if status_code >= 400:
        return {
            "status": "VALIDATION_ERROR",
            "error_code": data.get("error_code"),
            "detail": data.get("detail") or "Đề xuất không đạt kiểm tra an toàn PHI/thuốc cấm.",
            "last_safe_spray_date": data.get("last_safe_spray_date"),
            "conflicting_steps": data.get("conflicting_steps"),
        }

    return {
        "status": "PROPOSED",
        "proposal_id": data.get("id"),
        "care_plan_id": data.get("care_plan_id"),
        "care_plan_title": data.get("care_plan_title"),
        "summary": data.get("summary") or summary_text,
        "operations": data.get("operations") or serialized_ops,
        "expires_at": data.get("expires_at"),
        "preview_last_safe_spray_date": data.get("preview_last_safe_spray_date"),
        "idempotent_replay": bool(data.get("idempotent_replay", False)),
        "adjusted_steps": aligned,
        "superseded_proposal_ids": [str(i) for i in data.get("superseded_proposal_ids") or []],
        **({"dose_note": dose_note} if dose_note else {}),
        **({"schedule_notes": data["schedule_notes"],
            "schedule_instruction": "Hệ thống đã xếp lại lịch. Nói ngày đúng theo operations, không nhắc ngày cũ. Câu giải thích vì sao dời do hệ thống tự ghi thêm, KHÔNG viết lại."}
           if data.get("schedule_notes") else {}),
        **({"schedule_summary": data["schedule_summary"]} if data.get("schedule_summary") else {}),
        **({"harvest_date_is_guess": guessed_month} if guessed_month else {}),
        **({"harvest_note": "Chưa biết ngày hái nên thẻ không có bước thu hoạch. Nhắc người dùng thêm ngày hái khi biết."}
           if no_harvest_date else {}),
        **({"sprays_waiting_harvest": waiting_sprays,
            "spray_note": "Chưa biết ngày hái nên hệ thống đã bỏ lần phun khỏi thẻ. KHÔNG nói thẻ có lần phun, không ghi ngày phun. "
                          "Câu giải thích và cách thêm lại do hệ thống tự ghi, KHÔNG viết lại."}
           if waiting_sprays else {}),
        **({"medicine_note": "Thẻ chỉ giữ một lần phun, đã bỏ các lần phun khác. Chỉ nói về lần phun còn trong operations; kiểm tra lại lá rồi mới tính có phun nữa không."}
           if one_medicine else {}),
        **({"schedule_summary": moved_note,
            "schedule_instruction": "Lần phun đã được dời ngày. Nói ngày đúng theo operations, không nhắc ngày cũ. Câu giải thích do hệ thống tự ghi thêm, KHÔNG viết lại."}
           if moved_note else {}),
        **({"spray_not_added": unadded_note} if unadded_note else {}),
        **({"note": "Các bước thêm mới không hợp lệ nên đã bỏ khỏi đề xuất; chỉ mô tả các thao tác có trong operations."}
           if skipped_additions else {}),
    }


# ==============================================================================
# TASK-49: suggest_care_schedule — Core tính lịch, Lavi chỉ giải thích
# ==============================================================================

def _compact_schedule_preview(preview: Dict[str, Any]) -> Dict[str, Any]:
    """Rút gọn bản nháp cho LLM: giữ ngày, buổi, sản phẩm, liều, mã lý do và cảnh báo (không lộ fingerprint)."""
    steps = []
    for s in preview.get("steps") or []:
        steps.append({
            "step_type": s.get("step_type"),
            "scheduled_date": s.get("scheduled_date"),
            "time_of_day": s.get("time_of_day"),
            "product_name": s.get("product_name"),
            "dosage_text": s.get("dosage_text"),
            "title": s.get("title"),
            "reasons": s.get("reasons") or [],
            "forecast_available": s.get("forecast_available"),
        })
    warnings = [
        {"code": w.get("code"), "product_name": w.get("product_name"), "detail": w.get("detail")}
        for w in (preview.get("warnings") or [])
    ]
    return {
        "start_date": preview.get("start_date"),
        "harvest_date": preview.get("harvest_date"),
        "last_safe_spray_date": preview.get("last_safe_spray_date"),
        "weather": preview.get("weather") or {},
        "steps": steps,
        "warnings": warnings,
    }


def suggest_care_schedule(
    plan_id: str,
    product_ids: List[int],
    start_date: Optional[str] = None,
    extra_busy_dates: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Gợi ý lịch phun / bón cho một Kế hoạch chăm vườn. Core tính toàn bộ ngày, số lần, liều, thời gian cách ly,
    luân phiên nhóm thuốc, dời vì mưa / ngày bận / trùng lịch, rồi lưu thành thẻ đề xuất (người dùng bấm Áp dụng).
    user_id chỉ lấy từ phiên đăng nhập, không nhận từ LLM.
    """
    valid_input = SuggestCareScheduleInput(
        plan_id=plan_id,
        product_ids=product_ids,
        start_date=start_date,
        extra_busy_dates=extra_busy_dates,
    )
    user_id = get_authenticated_user_id()
    if not user_id:
        return {
            "status": "UNAUTHENTICATED",
            "detail": "Khách vãng lai chưa đăng nhập không thể lập lịch Kế hoạch chăm vườn.",
        }

    turn = get_agent_turn_context()
    # Lỗi 19: người dùng nói "bắt đầu từ ngày mai" mà Lavi bỏ trống hoặc ghi ngày sớm hơn thì dùng ngày người dùng nói
    start_date = valid_input.start_date
    said_start = extract_start_date_from_text(str(turn.get("message") or ""))
    if said_start and (not start_date or start_date < said_start.isoformat()):
        start_date = said_start.isoformat()
    client = CoreApiClient()
    status_code, data = client.create_schedule_proposal(
        user_id=user_id,
        plan_id=valid_input.plan_id,
        product_ids=valid_input.product_ids,
        start_date=start_date,
        extra_busy_dates=valid_input.extra_busy_dates,
        trace_id=str(turn.get("trace_id") or ""),
        conversation_id=str(turn.get("conversation_id") or ""),
        idempotency_key=_build_idempotency_key("schedule"),
    )

    if status_code == 404:
        return {
            "status": "NOT_FOUND",
            "detail": data.get("detail") or "Không tìm thấy kế hoạch chăm vườn thuộc tài khoản này.",
        }
    if status_code >= 400:
        return {
            "status": "VALIDATION_ERROR",
            "error_code": data.get("error_code"),
            "detail": data.get("detail") or "Không lập được lịch gợi ý.",
        }

    preview = _compact_schedule_preview(data.get("preview") or {})
    proposal = data.get("proposal")
    if not proposal:
        return {
            "status": "NO_STEPS",
            "detail": "Không có bước nào lập được. Hãy giải thích các cảnh báo trong preview.warnings cho người dùng.",
            "preview": preview,
        }

    return {
        "status": "PROPOSED",
        "proposal_id": proposal.get("id"),
        "care_plan_id": proposal.get("care_plan_id"),
        "care_plan_title": proposal.get("care_plan_title"),
        "summary": proposal.get("summary") or "",
        "operations": proposal.get("operations") or [],
        "expires_at": proposal.get("expires_at"),
        "preview_last_safe_spray_date": proposal.get("preview_last_safe_spray_date"),
        "idempotent_replay": bool(proposal.get("idempotent_replay", False)),
        "preview": preview,
    }
