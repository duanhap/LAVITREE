import asyncio
import base64
import binascii
import json
import uuid
import time
import os
import secrets
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Literal, Optional, AsyncGenerator, List, Dict, Any
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.rag.schema import LabelParagraphsRequest, SegmentArticleRequest
from app.rag.pipeline import get_rag_pipeline
from app.rag.reindex_worker import ReindexCoordinator
from app.rag.sync_index import sync_knowledge_index
from app.mcp import mcp_router
from app.agent.prompts import AGRI_AGENT_SYSTEM_PROMPT
from app.agent.react_agent import react_agent
from app.agent import admin_access
from app.agent.auth import enforce_guest_quota, enforce_tts_quota, get_user_context, validate_conversation_owner
from app.agent.tts import TTS_MAX_INPUT_CHARS, TTS_STREAM_BUDGET_S, SpeechJob, TtsUnavailable, prepare_speech, stream_speech, synthesize_speech
from app.agent.gemini_client import gemini_client
from app.agent.plant_check import IMAGE_TYPES, MAX_IMAGE_BYTES, check_plant
from app.agent.trace_logger import trace_logger
from app.observability import monitoring
from app.observability.metrics import load_slo_config
from app.observability.prompt_registry import prompt_registry
from app.observability.quality import load_latest_quality

logger = logging.getLogger("agent.main")
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")

# Reindex chạy nền, nhiều yêu cầu cùng lúc được gộp lại (Bulk approve + Single approve)
reindex_coordinator = ReindexCoordinator(lambda: sync_knowledge_index(False))


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Model lỗi thì service dừng ngay (fail-closed), không chạy tiếp với tìm kiếm hỏng
    get_rag_pipeline()
    # Container mới phải tự có dữ liệu; DB chưa sẵn sàng thì worker tự thử lại
    reindex_coordinator.request()
    yield


app = FastAPI(
    title="Lavitree Agri-Agent Service",
    description="Agentic RAG & FastMCP trợ lý tư vấn nông nghiệp bảo vệ thực vật",
    version="1.0.0",
    lifespan=lifespan
)


def check_internal_auth(request: Request):
    """
    Xác thực API Key nội bộ giữa các container trong Docker Network.
    Tuân thủ nguyên tắc Fail-Closed: Nếu chưa cấu hình INTERNAL_API_SECRET, từ chối toàn bộ request.
    SSOT: docs/architecture/api-contracts.md Mục 4.3 & 4.4
    """
    expected_key = os.environ.get("INTERNAL_API_SECRET")
    if not expected_key:
        logger.error("INTERNAL_API_SECRET is not configured in environment. Rejecting request (fail-closed).")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized: Internal API secret is not configured"
        )

    key = request.headers.get("x-internal-key")
    # So sánh trên bytes: compare_digest báo lỗi với chuỗi có ký tự ngoài ASCII
    if not key or not secrets.compare_digest(key.encode("utf-8"), expected_key.encode("utf-8")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized: Invalid or missing X-Internal-Key"
        )
    return True

# Bảo vệ toàn bộ endpoint MCP bằng khóa API nội bộ X-Internal-Key (SSOT: api-contracts.md)
app.include_router(mcp_router, dependencies=[Depends(check_internal_auth)])

class ImageContextTop(BaseModel):
    class_code: str = Field(..., min_length=1, max_length=100)
    disease_name: str = Field("", max_length=200)
    confidence: float = Field(..., ge=0.0, le=1.0)

class ImageContext(BaseModel):
    class_code: str = Field(..., min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_(),\- ]+$")
    disease_name: str = Field("", max_length=200)
    plant_name: str = Field("", max_length=100)
    confidence: float = Field(..., ge=0.0, le=1.0)
    is_uncertain: bool = False
    confusion_group: Optional[str] = Field(None, max_length=100)
    top3: List[ImageContextTop] = Field(default_factory=list, max_length=3)
    # Cây máy tự nhận ra khi khác cây người dùng nói trong câu
    auto_plant_name: Optional[str] = Field(None, max_length=100)
    # TASK-71: mã ca khám ảnh, để Core đính kèm đúng ca khi nông dân gửi câu trả lời cho chuyên gia
    diagnosis_id: Optional[str] = Field(
        None,
        max_length=64,
        pattern=r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    )

class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    # Giá trị này được ghép vào URL nội bộ gọi Core: chỉ nhận ký tự an toàn (chống path traversal)
    conversation_id: Optional[str] = Field(None, max_length=64, pattern=r"^[A-Za-z0-9_-]*$")
    location: Optional[str] = Field(None, max_length=120)
    harvest_days_left: Optional[int] = Field(None, ge=0, le=3650)
    current_disease_code: Optional[str] = Field(None, max_length=100)
    # TASK-38: ID kế hoạch chăm vườn (UUID). Agent tự đọc từ Core theo user đã xác thực, không tin payload kế hoạch từ client.
    plan_id: Optional[str] = Field(
        None,
        max_length=64,
        pattern=r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    )
    # TASK-39: ID bước cụ thể trong kế hoạch (khi người dùng kéo thả bước hoặc bấm "Hỏi về bước này").
    step_id: Optional[str] = Field(
        None,
        max_length=64,
        pattern=r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    )
    image_context: Optional[ImageContext] = None
    # Lựa chọn trong "Vườn của tôi"
    is_organic: bool = False
    is_vietgap: bool = False

class ReindexRequest(BaseModel):
    source_id: Optional[str] = Field(None, max_length=64)
    action: Optional[Literal["approve", "unapprove", "delete", "manual"]] = None

@app.get("/health")
@app.get("/api/v1/agent/health")
def health():
    """Web dùng /api/v1/agent/health để chấm trạng thái của Lavi theo sức khỏe thật (UAT 20/12 bác Năm lỗi 1)."""
    reindex = reindex_coordinator.status()
    index_ready = get_rag_pipeline().vector_retriever.get_collection().count() > 0
    healthy = index_ready and not reindex["last_error"]
    return {
        "status": "ok" if healthy else "degraded",
        "service": "agent-service",
        "port": 8001,
        "index_ready": index_ready
    }

@app.post("/internal/reindex", status_code=status.HTTP_202_ACCEPTED, dependencies=[Depends(check_internal_auth)])
def trigger_reindex(payload: Optional[ReindexRequest] = None):
    """
    POST /internal/reindex
    Core API gọi khi Admin duyệt / bỏ duyệt / xoá bài. Nhận yêu cầu rồi trả về ngay,
    dựng chỉ mục ở luồng nền để không làm đứng chat và không vượt timeout 5s của Core.
    SSOT: docs/architecture/api-contracts.md Mục 4.3
    """
    logger.info(f"Reindex requested (action={payload.action if payload else None}).")
    reindex_coordinator.request()
    return {
        "status": "accepted",
        "message": "Đã nhận yêu cầu tái lập chỉ mục tri thức",
        "timestamp": datetime.now(timezone.utc).isoformat()
    }

@app.get("/internal/reindex/status", dependencies=[Depends(check_internal_auth)])
def reindex_status():
    """Kết quả reindex gần nhất, để Admin biết lượt chạy nền thành công hay thất bại."""
    return reindex_coordinator.status()

@app.post("/internal/knowledge/label-paragraphs", dependencies=[Depends(check_internal_auth)])
def label_paragraphs(payload: LabelParagraphsRequest):
    """
    POST /internal/knowledge/label-paragraphs
    AI gợi ý nhãn cho từng đoạn bài báo (HITL Ingestion).
    Pydantic Schema giới hạn độ dài (≤ 200 đoạn, ≤ 2000 ký tự/đoạn).
    Gemini lỗi thì trả 503 để Core báo ai_suggestion_available = false.
    SSOT: docs/architecture/api-contracts.md Mục 4.4
    """
    res = get_rag_pipeline().label_paragraphs(payload)
    if not res.ai_suggestion_available:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI suggestion is unavailable"
        )
    return {
        "labels": [
            {
                "id": s.id,
                "unit_type": s.unit_type,
                "mentions": [m.model_dump() for m in s.mentions],
            }
            for s in res.suggestions
        ],
        "metadata": res.metadata.model_dump() if res.metadata else None
    }

@app.post("/internal/knowledge/segment-article", dependencies=[Depends(check_internal_auth)])
def segment_article(payload: SegmentArticleRequest):
    """
    POST /internal/knowledge/segment-article
    AI Semantic Segmentation & Labeling:
    Đọc toàn bài viết nông nghiệp và tự động chia thành các đoạn tri thức chuẩn (semantic chunks),
    đồng thời gán nhãn unit_type, trích xuất mentions và metadata trong 1 lượt gọi duy nhất.
    """
    res = get_rag_pipeline().segment_and_label_article(payload)
    if not res.ai_available or not res.segments:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI segmentation is unavailable"
        )
    return {
        "segments": [
            {
                "id": s.id,
                "text": s.text,
                "unit_type": s.unit_type,
                "mentions": [m.model_dump() for m in s.mentions],
            }
            for s in res.segments
        ],
        "metadata": res.metadata.model_dump() if res.metadata else None
    }

class PlantCheckRequest(BaseModel):
    image_base64: str = Field(..., min_length=1, max_length=MAX_IMAGE_BYTES * 4 // 3 + 8)
    mime_type: Literal[IMAGE_TYPES]


@app.post("/internal/plant-check", dependencies=[Depends(check_internal_auth)])
def plant_check(payload: PlantCheckRequest):
    """Core gọi khi khám ảnh mà người dùng không biết cây gì. Chỉ trả mã cây, không nêu bệnh. SSOT: api-contracts.md Mục 4.10."""
    try:
        image = base64.b64decode(payload.image_base64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=422, detail="Ảnh không đúng định dạng base64.")
    answer = check_plant(image, payload.mime_type)
    if answer is None:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Plant check is unavailable")
    return answer


async def stream_react_chat(
    request: ChatRequest,
    conv_id: str,
    owner_id: Optional[str] = None
) -> AsyncGenerator[str, None]:
    """
    Generator streaming ReAct Loop thời gian thực (SSOT api-contracts.md Mục 4.1).
    Nối trực tiếp vào react_agent.run_stream(), xuất các sự kiện SSE chuẩn.
    """
    effective_disease = request.current_disease_code
    img_ctx_dict = None
    if request.image_context:
        img_ctx_dict = request.image_context.model_dump()
        # Ảnh kèm bệnh gắn từ Sổ tay: kết luận theo ảnh, bệnh gắn chỉ để so
        img_ctx_dict["tagged_disease_code"] = effective_disease if effective_disease != request.image_context.class_code else None
        if not effective_disease or effective_disease != request.image_context.class_code:
            effective_disease = request.image_context.class_code
            logger.info(f"[Chat] Using class_code '{effective_disease}' from image_context.")

    async for event_name, event_data in react_agent.run_stream(
        message=request.message,
        conversation_id=conv_id,
        disease_code=effective_disease,
        location=request.location,
        harvest_days_left=request.harvest_days_left,
        owner_id=owner_id,
        image_context=img_ctx_dict,
        plan_id=request.plan_id,
        step_id=request.step_id,
        is_organic=request.is_organic,
        is_vietgap=request.is_vietgap
    ):
        yield f"event: {event_name}\ndata: {json.dumps(event_data, ensure_ascii=False)}\n\n"


@app.post("/api/v1/agent/run", dependencies=[Depends(check_internal_auth)])
def run_agent_turn(request: ChatRequest):
    """
    POST /api/v1/agent/run
    Thực thi chu trình ReAct Loop đầy đủ (Gemini + FastMCP Tools + Hard Code Guardrails + STM).
    Trả về cấu trúc AgentResponse đầy đủ (steps, citations, fallback status, latency).
    """
    effective_disease = request.current_disease_code
    img_ctx_dict = None
    if request.image_context:
        img_ctx_dict = request.image_context.model_dump()
        # Ảnh kèm bệnh gắn từ Sổ tay: kết luận theo ảnh, bệnh gắn chỉ để so
        img_ctx_dict["tagged_disease_code"] = effective_disease if effective_disease != request.image_context.class_code else None
        if not effective_disease or effective_disease != request.image_context.class_code:
            effective_disease = request.image_context.class_code

    response = react_agent.run(
        message=request.message,
        conversation_id=request.conversation_id,
        disease_code=effective_disease,
        location=request.location,
        harvest_days_left=request.harvest_days_left,
        image_context=img_ctx_dict,
        plan_id=request.plan_id,
        step_id=request.step_id,
        is_organic=request.is_organic,
        is_vietgap=request.is_vietgap
    )
    return response.to_dict()


@app.post("/api/v1/agent/chat")
async def chat_agent(request: ChatRequest, req: Request):
    """
    Endpoint chuẩn SSOT Mục 4.1: POST /api/v1/agent/chat (Streaming SSE)
    Bảo mật:
    - Nhận diện JWT / Core proxy qua header, giới hạn khách vãng lai (Guest) 5 lượt/ngày theo IP.
    - Kiểm soát chặt chẽ chủ sở hữu conversation_id chống tấn công IDOR.
    - Tự động sinh UUID cho conversation_id nếu client không gửi.
    - Nối trực tiếp vào chu trình ReAct Engine và Hard Code Guardrails.
    """
    user_ctx = get_user_context(req)

    # Quản lý conversation_id (kiểm tra quyền trước khi trừ lượt hỏi của khách)
    conv_id = request.conversation_id or f"conv-{uuid.uuid4().hex[:12]}"
    # Hàm này gọi HTTP đồng bộ sang Core: chạy trong thread để không chặn event loop
    await run_in_threadpool(validate_conversation_owner, conv_id, user_ctx)
    enforce_guest_quota(user_ctx)

    return StreamingResponse(
        stream_react_chat(request, conv_id=conv_id, owner_id=user_ctx.owner_key),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        }
    )


def require_admin_or_internal(req: Request) -> bool:
    """
    Xác thực quyền quan sát nội bộ/Admin cho các endpoint Observability (TASK-11).
    - Chấp nhận X-Internal-Key hợp lệ (container nội bộ) HOẶC Bearer JWT role ADMIN.
    - Trả 401 nếu thiếu/sai thông tin đăng nhập, 403 nếu là FARMER/GUEST; không trừ lượt khách.
    """
    if req.headers.get("x-internal-key"):
        check_internal_auth(req)
        return True

    auth_header = req.headers.get("authorization") or ""
    if not auth_header.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Yêu cầu đăng nhập Quản trị viên (Admin) hoặc khóa nội bộ để truy cập dữ liệu quan sát."
        )

    user_ctx = get_user_context(req)
    if user_ctx.role != "ADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Quản trị viên (Admin) mới có quyền truy cập dữ liệu quan sát của Agent."
        )
    # Vé còn hạn chưa đủ: admin đã bị khóa hoặc hạ quyền thì Core từ chối (nhớ 30 giây)
    active = admin_access.admin_still_active(auth_header)
    if active is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Chưa kiểm tra được quyền Quản trị viên với máy chủ chính, vui lòng thử lại sau ít giây."
        )
    if not active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản đã bị khóa hoặc không còn quyền Quản trị viên. Vui lòng đăng nhập lại."
        )
    return True


@app.get("/api/v1/agent/trace/{trace_id}")
def get_agent_trace(trace_id: str, _: bool = Depends(require_admin_or_internal)):
    """
    GET /api/v1/agent/trace/{trace_id}
    Quan sát vết thực thi XAI (Agent Observability) chuẩn SSOT api-contracts.md Mục 4.2.
    Phục vụ Màn hình Waterfall Chart trên Admin Dashboard và báo cáo hội đồng.
    """
    trace = trace_logger.get_trace(trace_id)
    if not trace:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy vết thực thi với mã '{trace_id}'."
        )

    return {
        "trace_id": trace["trace_id"],
        "conversation_id": trace.get("conversation_id"),
        "timestamp": trace["timestamp"],
        "query": trace.get("query", ""),
        "disease_code": trace.get("disease_code"),
        "prompt_version": trace.get("prompt_version", "v1.0"),
        "model_name": trace.get("model_name"),
        "ttft_ms": trace.get("ttft_ms"),
        "total_duration_ms": trace["total_duration_ms"],
        "input_tokens": trace.get("input_tokens"),
        "output_tokens": trace.get("output_tokens"),
        "thoughts_tokens": trace.get("thoughts_tokens"),
        "cached_tokens": trace.get("cached_tokens"),
        "total_tokens": trace.get("total_tokens"),
        "llm_turns": trace.get("llm_turns", []),
        "tools_called": trace.get("tools_called", []),
        "guardrail_triggered": trace.get("guardrail_triggered"),
        "is_offline_fallback": trace.get("is_offline_fallback", False),
        "stream_final_mismatch": trace.get("stream_final_mismatch"),
        "error_code": trace.get("error_code"),
        "status": trace.get("status", "ok"),
        "steps": trace.get("steps", []),
        "waterfall_steps": trace.get("waterfall_steps", []),
        "rag_diagnostics": trace.get("rag_diagnostics", []),
        "safety_audit": trace.get("safety_audit", {}),
    }


@app.get("/api/v1/agent/traces")
def list_agent_traces(
    page: int = Query(1, ge=1, le=500),
    page_size: int = Query(20, ge=1, le=100),
    filter: Literal["all", "phi", "offline", "error", "slow"] = Query("all"),
    disease_code: Optional[str] = Query(None, max_length=100),
    prompt_version: Optional[str] = Query(None, max_length=32),
    search: Optional[str] = Query(None, max_length=120),
    from_epoch: Optional[float] = Query(None, ge=0),
    to_epoch: Optional[float] = Query(None, ge=0),
    _: bool = Depends(require_admin_or_internal),
):
    """
    GET /api/v1/agent/traces (Admin JWT hoặc X-Internal-Key)
    Danh sách vết thực thi bền vững có phân trang và bộ lọc sự cố (TASK-11).
    TASK-43: lọc khung giờ `[from_epoch, to_epoch)` (giây Unix) để đi sâu từ biểu đồ.
    """
    if from_epoch is not None and to_epoch is not None and to_epoch <= from_epoch:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="to_epoch phải lớn hơn from_epoch.",
        )
    return trace_logger.list_traces(
        page=page,
        page_size=page_size,
        filter_mode=filter,
        disease_code=disease_code,
        prompt_version=prompt_version,
        search=search,
        from_epoch=from_epoch,
        to_epoch=to_epoch,
        slow_threshold_ms=load_slo_config()["target_latency_ms"],
    )


@app.get("/api/v1/agent/observability/summary")
def get_observability_summary(
    hours: int = Query(24, ge=1, le=720),
    _: bool = Depends(require_admin_or_internal),
):
    """
    GET /api/v1/agent/observability/summary?hours=24 (Admin JWT hoặc X-Internal-Key)
    Tổng hợp chỉ số SLO, latency p50/p95, TTFT, token và phân tách theo prompt_version (TASK-11).
    """
    prompt_version = prompt_registry.active_version_id()
    summary = trace_logger.get_summary(
        window_hours=hours,
        active_prompt_version=prompt_version,
        active_model=gemini_client.model_name,
    )
    return {**summary, "quality": load_latest_quality(prompt_version, gemini_client.model_name)}


@app.get("/api/v1/agent/observability/timeseries")
def get_observability_timeseries(
    hours: int = Query(24, ge=1, le=720),
    bucket: Literal["5m", "15m", "1h", "6h", "1d", "auto"] = Query("auto"),
    _: bool = Depends(require_admin_or_internal),
):
    """
    GET /api/v1/agent/observability/timeseries?hours=24&bucket=auto (TASK-43)
    Chuỗi thời gian request / P50-P95-P99 / TTFT / token / chi phí theo bucket giờ Việt Nam.
    """
    try:
        return monitoring.get_timeseries(hours=hours, bucket=bucket)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@app.get("/api/v1/agent/observability/slo")
def get_observability_slo(_: bool = Depends(require_admin_or_internal)):
    """GET /api/v1/agent/observability/slo (TASK-43): SLI, error budget và burn rate 1h/6h."""
    return monitoring.get_slo()


@app.get("/api/v1/agent/observability/alerts")
def get_observability_alerts(_: bool = Depends(require_admin_or_internal)):
    """GET /api/v1/agent/observability/alerts (TASK-43): cảnh báo theo triệu chứng đang kích hoạt."""
    return monitoring.get_alerts()


@app.get("/api/v1/agent/observability/prompts")
def list_observability_prompts(_: bool = Depends(require_admin_or_internal)):
    """
    GET /api/v1/agent/observability/prompts (Admin JWT hoặc X-Internal-Key)
    Danh sách phiên bản System Prompt đã đăng ký và phiên bản đang hoạt động (TASK-11).
    """
    return {
        "active_version": prompt_registry.active_version_id(),
        "versions": prompt_registry.list_versions(include_content=True),
    }


class TtsRequest(BaseModel):
    # UAT2 P1-2: trần nhận vào giảm từ 5000 xuống 3000 ký tự; fix/tts-long: đọc cả bài theo từng đoạn
    text: str = Field(..., min_length=1, max_length=TTS_MAX_INPUT_CHARS)
    voice: Optional[str] = Field("vi-VN-HoaiMyNeural", max_length=64)
    rate: Optional[str] = Field("+0%", max_length=16)
    # true: trả từng đoạn (mỗi dòng một JSON) để web phát ngay đoạn đầu; false: một file MP3 cả bài
    stream: bool = False
    # true: chỉ đọc sẵn vài đoạn đầu ở máy chủ, trả 202 ngay; web gọi khi câu trả lời vừa xong để lúc bấm nghe có tiếng ngay
    prepare: bool = False


TTS_UNAVAILABLE_HEADER = "X-Lavi-Tts"


@app.post("/api/v1/agent/tts")
async def text_to_speech(payload: TtsRequest, request: Request, background: BackgroundTasks):
    """
    POST /api/v1/agent/tts: đọc câu trả lời bằng giọng AI (edge-tts), giọng vi-VN-HoaiMyNeural / vi-VN-NamMinhNeural.
    Không bắt buộc đăng nhập (khách cũng nghe được), giới hạn theo tài khoản hoặc IP (TTS_LIMIT / TTS_WINDOW_SECONDS).
    Dịch vụ giọng đọc từ chối hoặc không trả âm thanh sau mọi cách thử -> 503 để web báo "chưa đọc được".
    stream=true: 200 với application/x-ndjson, mỗi dòng một sự kiện start / chunk / ping / end / error; một lần bấm
    nghe vẫn chỉ là một yêu cầu nên chỉ tính một lượt.
    """
    enforce_tts_quota(get_user_context(request), prepare=payload.prepare)
    if payload.prepare:
        try:
            background.add_task(prepare_speech, SpeechJob(payload.text, payload.voice, payload.rate, TTS_STREAM_BUDGET_S))
        except ValueError:
            pass
        return Response(status_code=202)
    if payload.stream:
        try:
            job = SpeechJob(payload.text, payload.voice, payload.rate, TTS_STREAM_BUDGET_S)
        except ValueError:
            raise HTTPException(status_code=400, detail="Không có nội dung đọc được")

        async def lines():
            async for event in stream_speech(job):
                yield json.dumps(event) + "\n"

        # X-Accel-Buffering: nginx không giữ lại, đoạn nào xong là tới trình duyệt ngay
        return StreamingResponse(
            lines(), media_type="application/x-ndjson",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )
    try:
        audio, used_voice = await synthesize_speech(payload.text, payload.voice, payload.rate)
    except ValueError:
        raise HTTPException(status_code=400, detail="Không có nội dung đọc được")
    except TtsUnavailable:
        raise HTTPException(
            status_code=503,
            detail="Chưa đọc được câu trả lời này bằng giọng AI. Bạn thử lại sau nhé.",
            headers={TTS_UNAVAILABLE_HEADER: "unavailable"},
        )
    return Response(
        content=audio,
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "private, max-age=86400",
            "Content-Disposition": "inline; filename=speech.mp3",
            "X-Lavi-Tts-Voice": used_voice,
        },
    )
