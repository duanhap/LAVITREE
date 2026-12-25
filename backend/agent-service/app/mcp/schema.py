import re
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator, model_validator


# ==============================================================================
# 1. MCP Standard Protocol Models (JSON Schema Compatible)
# ==============================================================================

class ToolParameterProperty(BaseModel):
    type: str
    description: Optional[str] = None
    default: Optional[Any] = None
    enum: Optional[List[str]] = None
    items: Optional[Dict[str, Any]] = None


class ToolInputSchema(BaseModel):
    type: Literal["object"] = "object"
    properties: Dict[str, ToolParameterProperty]
    required: List[str] = Field(default_factory=list)


class MCPToolDefinition(BaseModel):
    """Định nghĩa công cụ theo chuẩn Model Context Protocol (MCP)."""
    name: str
    description: str
    inputSchema: ToolInputSchema


class MCPCallRequest(BaseModel):
    arguments: Dict[str, Any] = Field(default_factory=dict)


class MCPCallResponse(BaseModel):
    tool: str
    is_error: bool = False
    result: Any
    error_code: Optional[Literal["NOT_FOUND", "INVALID_INPUT", "UPSTREAM_UNAVAILABLE", "INTERNAL"]] = None
    error_message: Optional[str] = None
    execution_time_ms: float = 0.0


# ==============================================================================
# 2. Tool 1: lookup_disease_knowledge
# ==============================================================================

class LookupDiseaseKnowledgeInput(BaseModel):
    disease_code: str = Field(
        ...,
        min_length=1,
        max_length=100,
        description="Mã định danh bệnh học cây trồng (ví dụ: 'Tomato___Late_blight', 'Tomato___Early_blight')."
    )
    query_focus: Optional[str] = Field(
        None,
        max_length=500,
        description="Trọng tâm câu hỏi hoặc từ khóa ngữ cảnh (ví dụ: 'biện pháp sinh học', 'triệu chứng lá')."
    )
    top_k: int = Field(
        default=3,
        ge=1,
        le=10,
        description="Số lượng đoạn trích tri thức tối đa cần lấy từ Hybrid RAG."
    )


class CitationChunk(BaseModel):
    source_id: str
    source_title: str
    organization: str
    source_url: str
    excerpt: str = Field(..., description="Đoạn trích tóm lược hiển thị cho người dùng/UI.")
    full_text: str = Field(..., description="Toàn văn bằng chứng khoa học cho AI đọc suy luận, bảo toàn liều lượng pha chế.")
    unit_type: str
    is_verbatim: bool
    source_scope: str = Field("", description="Việt Nam hoặc Quốc tế; rỗng là chưa rõ.")
    source_trust: str = Field("", description="Loại nơi đăng: cơ quan nhà nước, viện, trường hay công ty, trang tổng hợp.")
    published_date: str = Field("", description="Ngày đăng hoặc cập nhật như ghi trong sổ tay.")
    rrf_score: Optional[float] = None
    rerank_score: Optional[float] = None
    also_sources: List[Dict[str, Any]] = Field(default_factory=list, description="Tài liệu gốc có cùng nội dung, chỉ để hiện link kèm.")


class LookupDiseaseKnowledgeOutput(BaseModel):
    disease_code: str
    disease_name: str
    total_found: int
    citations: List[CitationChunk]
    reference_images: List[Dict[str, Any]] = Field(default_factory=list, description="Danh sách ảnh triệu chứng thực tế đã duyệt trong kho tri thức.")


# ==============================================================================
# 3. Tool 2: check_weather_risk
# ==============================================================================

class CheckWeatherRiskInput(BaseModel):
    location: str = Field(
        ...,
        min_length=1,
        max_length=120,
        description="Tên tỉnh, thành phố hoặc địa danh trồng cây tại Việt Nam (ví dụ: 'Hà Nam', 'Đà Lạt', 'Hà Nội')."
    )
    forecast_hours: int = Field(
        default=12,
        ge=1,
        le=72,
        description="Số giờ dự báo tới (mặc định 12 giờ)."
    )


class CheckWeatherRiskOutput(BaseModel):
    location: str
    temperature_c: float
    humidity_percent: int
    rainfall_probability_percent: int
    rainfall_mm: float
    is_rain: bool
    risk_level: Literal["LOW", "MEDIUM", "HIGH"]
    recommendation: str
    forecast_hours: int
    is_simulated: bool
    cached_at: str
    # UAT 20/12 lỗi 7: mưa từng ngày tới (date, rain_probability_percent, rain_mm), Core cũ không gửi thì rỗng
    days: List[Dict[str, Any]] = Field(default_factory=list)


# ==============================================================================
# 4. Tool 3: query_pesticide_store
# ==============================================================================

class QueryPesticideStoreInput(BaseModel):
    disease_code: str = Field(
        ...,
        min_length=1,
        max_length=100,
        description="Mã bệnh để lọc thuốc BVTV phù hợp trong kho Lavitree Store (ví dụ: 'Tomato___Late_blight')."
    )
    require_rain_resistant: Optional[bool] = Field(
        None,
        description="Nếu True: chỉ lấy các thuốc có tính năng bám dính chống mưa rửa trôi."
    )
    product_name: Optional[str] = Field(None, max_length=100, description="Tên thuốc người dùng nhắc tới (ví dụ 'Ortiva').")
    # Tuyệt đối không cho LLM tùy chọn allowed_only=False để tránh AI vô tình yêu cầu thuốc cấm!


class ResolvedUsage(BaseModel):
    """Một liều duy nhất đã phân giải theo thứ tự DISEASE → PLANT → PACKAGE → NONE cho đúng bệnh đang hỏi (TASK-32)."""
    scope: Literal["DISEASE", "PLANT", "PACKAGE", "NONE"] = "NONE"
    plant_name: Optional[str] = None
    dosage_instruction: Optional[str] = None
    dose_text: Optional[str] = None
    method: Optional[str] = None
    time_of_day: Optional[List[str]] = None
    source_url: Optional[str] = None
    is_verified: bool = False


class PesticideItem(BaseModel):
    id: int
    name: str
    active_ingredient: Optional[str] = ""
    medicine_type: str = "Hóa học"
    price: float
    unit: str = "Chai"
    dosage_instruction: str = ""
    phi_days: Optional[int] = Field(None, ge=0, le=1000)
    is_allowed: bool = Field(...)
    rain_resistant: bool = False
    stock_quantity: int = 0
    image_url: str = ""
    availability: Literal["IN_STOCK", "OUT_OF_STOCK", "NOT_SOLD"] = "IN_STOCK"
    resolved_usage: Optional[ResolvedUsage] = None
    # Chỉ có khi tìm theo tên: cửa hàng có ghi thuốc này trị bệnh đang hỏi hay không
    listed_for_disease: Optional[bool] = None

    @field_validator("unit", mode="before")
    @classmethod
    def _default_unit(cls, value: Any) -> str:
        if isinstance(value, str) and value.strip():
            return value.strip()
        return "Chai"

    @field_validator("dosage_instruction", mode="before")
    @classmethod
    def _coerce_dosage(cls, value: Any) -> str:
        if value is None:
            return ""
        return str(value).strip()

    @model_validator(mode="after")
    def _phi_required_for_medicines(self) -> "PesticideItem":
        # TASK-15: chỉ vật tư canh tác được thiếu PHI. Thuốc thiếu PHI thì từ chối (fail-closed, contract 3.4)
        if self.phi_days is None and self.medicine_type != "Vật tư canh tác":
            raise ValueError("phi_days is required for pesticides")
        return self


class QueryPesticideStoreOutput(BaseModel):
    total: int
    disease_code: str
    is_fallback: bool = False  # True: danh mục mẫu của Core khi chạy dev, không phải kho thật
    items: List[PesticideItem]
    note: Optional[str] = None


# ==============================================================================
# 5. Tool 4: verify_phi_safety
# ==============================================================================

class VerifyPhiSafetyInput(BaseModel):
    harvest_days_left: int = Field(
        ...,
        ge=0,
        le=3650,
        description="Số ngày còn lại dự kiến đến thời điểm thu hoạch nông sản."
    )
    phi_days: Optional[int] = Field(
        default=None,
        ge=0,
        le=1000,
        description="Thời gian cách ly Pre-Harvest Interval (PHI) của thuốc BVTV tính theo ngày. Để trống (None) nếu là vật tư canh tác."
    )


class VerifyPhiSafetyOutput(BaseModel):
    harvest_days_left: int
    phi_days: Optional[int] = None
    is_safe: bool
    risk_level: Literal["SAFE", "CRITICAL_VIOLATION", "NOT_APPLICABLE"]
    message: str
    guardrail_code: Optional[str] = None


# ==============================================================================
# 6. Tool 5: lookup_farmer_history (TASK-14 Episodic & Profile LTM - Read-Only)
# ==============================================================================

class LookupFarmerHistoryInput(BaseModel):
    """
    Chống IDOR tuyệt đối: tuyệt đối KHÔNG khai báo `user_id` trong schema cho LLM.
    Agent tự lấy `user_id` từ JWT UserContext đã xác thực qua ContextVar.
    """
    limit: int = Field(
        default=5,
        ge=1,
        le=10,
        description="Số ca chẩn đoán ảnh gần nhất cần xem (từ 1 đến 10, mặc định 5)."
    )
    include_profile: bool = Field(
        default=True,
        description="Có kèm thông tin hồ sơ vườn (địa phương mặc định, cây trồng chính, tiêu chuẩn VietGAP/hữu cơ) hay không."
    )


class FarmerDiagnosisItem(BaseModel):
    diagnosis_id: str
    diagnosed_at: str
    class_code: str
    disease_name: str
    plant_name: str
    confidence: float
    is_uncertain: bool = False
    recovery_status: Optional[str] = None
    notes: Optional[str] = None
    requires_expert: bool = False
    # True: bệnh ở dòng này do chuyên gia kết luận, confidence chỉ là số của model lúc đầu
    expert_confirmed: bool = False
    # Bệnh model đoán lúc đầu, trước khi chuyên gia sửa
    first_guess: Optional[str] = None
    expert_notes: Optional[str] = None


class FarmerProfileView(BaseModel):
    default_location: Optional[str] = None
    primary_crops: List[str] = Field(default_factory=list)
    is_vietgap: bool = False
    is_organic: bool = False
    farm_notes: Optional[str] = None


class LookupFarmerHistoryOutput(BaseModel):
    is_authenticated: bool
    total_diagnoses: int = 0
    records: List[FarmerDiagnosisItem] = Field(default_factory=list)
    profile: Optional[FarmerProfileView] = None
    note: Optional[str] = None


# ==============================================================================
# 7. TASK-39: 4 MCP Tools cho Kế hoạch chăm vườn (KHÔNG tool nào có tham số user_id)
# ==============================================================================

_ISO_DATE_RE = r"^\d{4}-\d{2}-\d{2}$"


class ListMyCarePlansInput(BaseModel):
    status: Literal["ACTIVE", "DONE", "ARCHIVED", "ALL"] = Field(
        default="ACTIVE",
        description="Lọc theo trạng thái kế hoạch (ACTIVE, DONE, ARCHIVED hoặc ALL)."
    )


class GetCarePlanInput(BaseModel):
    plan_id: str = Field(..., min_length=8, max_length=100, description="UUID kế hoạch cần xem chi tiết.")


class CarePlanStepDraftInput(BaseModel):
    step_order: Optional[int] = Field(None, ge=1, le=100)
    step_type: Literal["SPRAY", "FERTILIZE", "CULTURAL", "RECHECK", "HARVEST", "NOTE"] = "CULTURAL"
    title: str = Field(..., min_length=1, max_length=200)
    scheduled_date: Optional[str] = Field(None, pattern=_ISO_DATE_RE)
    time_of_day: Optional[Literal["SANG_SOM", "CHIEU_MAT"]] = None
    product_id: Optional[int] = Field(None, ge=1)
    dosage_text: Optional[str] = Field(None, max_length=300)
    status: Literal["TODO", "DONE", "SKIPPED"] = "TODO"
    notes: Optional[str] = Field(None, max_length=500)


class CarePlanOperationInput(BaseModel):
    op: Literal["create_plan", "update_plan", "delete_plan", "add_step", "update_step", "delete_step"]
    step_id: Optional[str] = Field(None, max_length=100)
    title: Optional[str] = Field(None, max_length=200)
    # LLM chỉ điền tên cây; Core tra ra plant_id theo danh mục (tránh model đoán số)
    plant_name: Optional[str] = Field(None, max_length=100)
    plant_id: Optional[int] = Field(None, ge=1)
    clear_plant_id: bool = False
    disease_code: Optional[str] = Field(None, max_length=100)
    clear_disease_code: bool = False
    location: Optional[str] = Field(None, max_length=120)
    clear_location: bool = False
    harvest_date: Optional[str] = Field(None, pattern=_ISO_DATE_RE)
    clear_harvest_date: bool = False
    status: Optional[str] = Field(None, max_length=20)
    notes: Optional[str] = Field(None, max_length=1000)
    step_type: Optional[Literal["SPRAY", "FERTILIZE", "CULTURAL", "RECHECK", "HARVEST", "NOTE"]] = None
    time_of_day: Optional[Literal["SANG_SOM", "CHIEU_MAT"]] = None
    scheduled_date: Optional[str] = Field(None, pattern=_ISO_DATE_RE)
    clear_scheduled_date: bool = False
    product_id: Optional[int] = Field(None, ge=1)
    clear_product_id: bool = False
    dosage_text: Optional[str] = Field(None, max_length=300)
    step_order: Optional[int] = Field(None, ge=1, le=100)
    steps: Optional[List[CarePlanStepDraftInput]] = None


class EditCarePlanInput(BaseModel):
    plan_id: str = Field(..., min_length=8, max_length=100)
    operations: List[CarePlanOperationInput] = Field(..., min_length=1, max_length=5)


class SuggestCareScheduleInput(BaseModel):
    """TASK-49: gợi ý lịch phun / bón cho một kế hoạch. Ngày, số lần, liều do Core tính, Lavi không tự đặt."""
    plan_id: str = Field(..., min_length=8, max_length=100)
    product_ids: List[int] = Field(..., min_length=1, max_length=10)
    start_date: Optional[str] = Field(None, pattern=_ISO_DATE_RE)
    extra_busy_dates: Optional[List[str]] = Field(None, max_length=14)

    @field_validator("product_ids")
    @classmethod
    def _positive_ids(cls, v: List[int]) -> List[int]:
        if any(i < 1 for i in v):
            raise ValueError("product_ids phải là số nguyên dương")
        return list(dict.fromkeys(v))

    @field_validator("extra_busy_dates")
    @classmethod
    def _iso_dates(cls, v: Optional[List[str]]) -> Optional[List[str]]:
        if v is None:
            return v
        for d in v:
            if not re.match(_ISO_DATE_RE, d or ""):
                raise ValueError("extra_busy_dates phải có dạng YYYY-MM-DD")
        return list(dict.fromkeys(v))


class ProposeCarePlanChangeInput(BaseModel):
    care_plan_id: Optional[str] = Field(None, max_length=100)
    operations: List[CarePlanOperationInput] = Field(..., min_length=1, max_length=10)
    summary: str = Field(..., min_length=1, max_length=500)
