import contextvars
import logging
from typing import Any, Dict, Optional

from app.mcp.schema import (
    CitationChunk,
    FarmerDiagnosisItem,
    FarmerProfileView,
    LookupDiseaseKnowledgeInput,
    LookupDiseaseKnowledgeOutput,
    LookupFarmerHistoryInput,
    LookupFarmerHistoryOutput,
    CheckWeatherRiskInput,
    CheckWeatherRiskOutput,
    QueryPesticideStoreInput,
    QueryPesticideStoreOutput,
    VerifyPhiSafetyInput,
    VerifyPhiSafetyOutput
)
from app.mcp.client import CoreApiClient
from app.rag.pipeline import get_rag_pipeline

logger = logging.getLogger("mcp.tools")

# ContextVar giữ user_id ĐÃ XÁC THỰC (JWT) của phiên hiện tại — tuyệt đối không nhận user_id từ LLM (TASK-14 chống IDOR)
_authenticated_user_id_ctx: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar(
    "lavitree_authenticated_user_id",
    default=None,
)


def set_authenticated_user_id(user_id: Optional[str]) -> contextvars.Token:
    return _authenticated_user_id_ctx.set(user_id)


def reset_authenticated_user_id(token: contextvars.Token) -> None:
    _authenticated_user_id_ctx.reset(token)


def get_authenticated_user_id() -> Optional[str]:
    return _authenticated_user_id_ctx.get()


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
    valid_input = LookupDiseaseKnowledgeInput(
        disease_code=disease_code,
        query_focus=query_focus,
        top_k=top_k
    )

    pipeline = get_rag_pipeline()
    rag_result = pipeline.lookup_disease_knowledge(
        disease_code=valid_input.disease_code,
        query=valid_input.query_focus,
        top_k=valid_input.top_k
    )

    citations = [
        CitationChunk(
            source_id=c.source_id,
            source_title=c.source_title,
            organization=c.organization,
            source_url=c.source_url,
            excerpt=c.text[:220] + ("..." if len(c.text) > 220 else ""),
            full_text=c.text,  # Toàn văn bằng chứng khoa học cho LLM suy luận, bảo toàn liều lượng pha
            unit_type=c.unit_type,
            is_verbatim=c.is_verbatim,
            rrf_score=c.rrf_score,
            rerank_score=c.rerank_score
        )
        for c in rag_result.top_chunks
    ]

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
    return output.model_dump()


# ==============================================================================
# TOOL 3: query_pesticide_store
# ==============================================================================

def query_pesticide_store(
    disease_code: str,
    require_rain_resistant: Optional[bool] = None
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
        disease_code=disease_code,
        require_rain_resistant=require_rain_resistant
    )

    client = CoreApiClient()
    output: QueryPesticideStoreOutput = client.search_medicines(
        disease_code=valid_input.disease_code,
        require_rain_resistant=valid_input.require_rain_resistant
    )
    return output.model_dump()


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
            diagnosed_at=str(item.get("diagnosed_at", "")),
            class_code=str(item.get("class_code", "")),
            disease_name=str(item.get("disease_name", "")),
            plant_name=str(item.get("plant_name", "")),
            confidence=float(item.get("confidence", 0.0)),
            is_uncertain=bool(item.get("is_uncertain", False)),
            recovery_status=item.get("recovery_status"),
            notes=item.get("notes"),
            requires_expert=bool(item.get("requires_expert", False)),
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
