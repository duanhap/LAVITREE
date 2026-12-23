import os
import re
import logging
import time
from typing import Any, Dict, List, Optional, Tuple
import httpx
from pydantic import ValidationError

from app.errors import ConversationDeletedError
from app.mcp.schema import (
    CheckWeatherRiskOutput,
    PesticideItem,
    QueryPesticideStoreOutput
)

logger = logging.getLogger("mcp.client")

# Dùng chung một client: tạo mới mỗi lần phải nạp chứng chỉ TLS (khoảng 280ms) và không tái sử dụng kết nối
_shared_client = httpx.Client()

_LOCAL_HTTP_PREFIXES = ("http://localhost", "http://127.0.0.1")


def _is_safe_image_url(url: str) -> bool:
    """
    TASK-25 mục 6.1: chỉ nhận ảnh https (CSP production chỉ cho img-src https), đường dẫn tương đối
    cùng site, hoặc http://localhost khi chạy dev với MinIO local. Bỏ data:, javascript:, http ngoài.
    """
    if not url:
        return False
    lowered = url.lower()
    if lowered.startswith("https://"):
        return True
    if url.startswith("/") and not url.startswith("//"):
        return True
    return lowered.startswith(_LOCAL_HTTP_PREFIXES)


_SAFE_PATH_SEGMENT = re.compile(r"[A-Za-z0-9_-]{1,100}")


def _path_segment(value: str) -> str:
    """
    Chỉ cho ghép vào URL nội bộ giá trị không thể đổi đường dẫn. Từ chối thay vì mã hóa URL,
    vì quote("..") vẫn là ".." và httpx sẽ chuẩn hóa sang endpoint khác (kèm khóa nội bộ).
    """
    if not isinstance(value, str) or not _SAFE_PATH_SEGMENT.fullmatch(value):
        raise ValueError("Unsafe identifier for internal Core API path.")
    return value



# B2: hạn chờ sau lần đọc danh sách kế hoạch thất bại (đọc / ghi trong list_active_care_plans_quick)
_PLAN_LIST_BACKOFF_SECONDS = 60.0
_plan_list_retry_at = 0.0

# Sản phẩm tạo từ gợi ý từng chép liều của một cây vào ô liều chung, dạng "Trên cây Táo: ...".
_COPIED_CROP_DOSE = re.compile(r"(\A|Hướng dẫn sử dụng:)\s*Trên cây\s.*\Z", re.DOTALL | re.IGNORECASE)


def without_copied_crop_dose(item: PesticideItem) -> PesticideItem:
    """Bỏ bản chép đó: liều theo cây chỉ lấy từ phiếu đã duyệt (resolved_usage), không đi vòng qua liều chung."""
    def clean(text: Optional[str]) -> str:
        return _COPIED_CROP_DOSE.sub(r"\1", text or "").strip()

    update: Dict[str, Any] = {"dosage_instruction": clean(item.dosage_instruction)}
    usage = item.resolved_usage
    if usage is not None and usage.scope == "PACKAGE":
        update["resolved_usage"] = usage.model_copy(update={"dosage_instruction": clean(usage.dosage_instruction) or None})
    return item.model_copy(update=update)


class CoreApiClient:
    """
    HTTP Client gọi Core API (.NET 8), nguồn dữ liệu duy nhất của thuốc và thời tiết.
    Fail-Closed: Core lỗi, không kết nối được hoặc trả dữ liệu thiếu/sai thì ném ConnectionError,
    không đoán hay tự điền giá trị, để Router ngoại tuyến của TASK-07 chuyển sang phác đồ dự phòng.
    Bộ đệm thời tiết 1 giờ do Core quản lý; Agent không lưu cache trùng lặp.
    """
    def __init__(self, base_url: Optional[str] = None, timeout: float = 5.0):
        self.base_url = (base_url or os.environ.get("CORE_API_URL") or "http://core-api:8080").rstrip("/")
        self.timeout = timeout

    def _get_json(self, path: str, params: Dict[str, Any]) -> Dict[str, Any]:
        """Gọi GET tới Core; mọi lỗi mạng, HTTP hoặc JSON đều quy về ConnectionError."""
        url = f"{self.base_url}{path}"
        # Khoá nội bộ để Core không tính lượt của Agent vào giới hạn theo IP
        secret = os.environ.get("INTERNAL_API_SECRET")
        headers = {"X-Internal-Key": secret} if secret else {}
        try:
            resp = _shared_client.get(url, params=params, headers=headers, timeout=self.timeout)
        except httpx.RequestError as e:
            logger.error(f"Connection to Core API failed at {path}: {type(e).__name__}")
            raise ConnectionError(f"Core API is unreachable at {path}") from e

        if resp.status_code != 200:
            logger.error(f"Core API {path} returned HTTP {resp.status_code}")
            raise ConnectionError(f"Core API {path} failed with status {resp.status_code}")

        try:
            data = resp.json()
        except ValueError as e:
            raise ConnectionError(f"Core API {path} returned invalid JSON") from e
        if not isinstance(data, dict):
            raise ConnectionError(f"Core API {path} returned an unexpected payload")
        return data

    def search_medicines(
        self,
        disease_code: Optional[str] = None,
        require_rain_resistant: Optional[bool] = None
    ) -> QueryPesticideStoreOutput:
        """
        Gọi GET /api/v1/medicines/search, luôn với allowedOnly=true.
        Thiếu phi_days hoặc is_allowed thì từ chối cả danh sách, không tự coi là an toàn.
        SSOT: api-contracts.md Mục 3.4
        """
        params: Dict[str, Any] = {"allowedOnly": "true"}
        if disease_code:  # bỏ trống thì Core trả cả danh mục
            params["diseaseCode"] = disease_code
        if require_rain_resistant is not None:
            params["requireRainResistant"] = "true" if require_rain_resistant else "false"

        data = self._get_json("/api/v1/medicines/search", params)

        raw_items = data.get("items")
        if not isinstance(raw_items, list):
            raise ConnectionError("Core API medicines search response has no items list")

        try:
            parsed = [PesticideItem.model_validate(item) for item in raw_items]
        except ValidationError as e:
            logger.error(f"Core API medicines search returned invalid items: {e.error_count()} error(s)")
            raise ConnectionError("Core API medicines search returned invalid items") from e

        # Bảo vệ kép: kể cả Core trả nhầm, thuốc không được cấp phép cũng không tới được LLM
        allowed: List[PesticideItem] = [without_copied_crop_dose(m) for m in parsed if m.is_allowed]
        if len(allowed) != len(parsed):
            logger.warning(f"Discarded {len(parsed) - len(allowed)} unallowed pesticide(s) from Core API response.")

        return QueryPesticideStoreOutput(
            total=len(allowed),
            disease_code=disease_code or "ALL",
            is_fallback=data.get("is_fallback") is True,
            items=allowed
        )

    def fetch_weather(
        self,
        location: str,
        forecast_hours: int = 12
    ) -> CheckWeatherRiskOutput:
        """
        Gọi GET /api/v1/weather. Thiếu trường nào thì báo lỗi, không tự điền "không mưa".
        SSOT: api-contracts.md Mục 3.9
        """
        data = self._get_json(
            "/api/v1/weather",
            {"location": location, "forecastHours": forecast_hours}
        )

        try:
            return CheckWeatherRiskOutput.model_validate(data)
        except ValidationError as e:
            logger.error(f"Core API weather returned invalid data: {e.error_count()} error(s)")
            raise ConnectionError("Core API weather returned invalid data") from e

    def fetch_symptom_images(self, model_class: str) -> List[Dict[str, Any]]:
        """
        Tra cứu ảnh triệu chứng mẫu đã duyệt từ Core API (/api/v1/knowledge/images).
        Hỗ trợ LLM hiển thị ảnh thực tế cho nông dân khi hỏi về hình ảnh nhận diện.
        """
        url = f"{self.base_url}/api/v1/knowledge/images"
        secret = os.environ.get("INTERNAL_API_SECRET")
        headers = {"X-Internal-Key": secret} if secret else {}
        try:
            resp = _shared_client.get(
                url,
                params={"model_class": model_class, "is_approved": "true"},
                headers=headers,
                timeout=3.0
            )
            if resp.status_code == 200:
                data = resp.json()
                if isinstance(data, list):
                    result = []
                    for item in data:
                        raw_url = (item.get("image_url") or item.get("thumbnail_url") or "").strip()
                        if not _is_safe_image_url(raw_url):
                            continue
                        source_url = (item.get("source_url") or "").strip()
                        if not source_url.lower().startswith(("https://", "http://")):
                            source_url = ""
                        result.append({
                            "image_url": raw_url,
                            "caption": item.get("caption") or "Ảnh triệu chứng thực tế",
                            "plant_part": item.get("plant_part") or "LEAF",
                            "credit": item.get("credit") or item.get("source_title") or "",
                            "source_url": source_url,
                            "license_note": item.get("license_note") or ""
                        })
                    return result
        except Exception as e:
            logger.warning(f"Could not fetch symptom images for {model_class}: {e}")
        return []

    # =========================================================================
    # TASK-14: Persistent STM (ChatSessions) & Farmer LTM (Diagnosis / Profile)
    # =========================================================================

    def _internal_headers(self) -> Dict[str, str]:
        secret = os.environ.get("INTERNAL_API_SECRET")
        return {"X-Internal-Key": secret} if secret else {}

    def fetch_chat_session(
        self,
        conversation_id: str,
        user_id: Optional[str] = None,
        recent_messages: int = 20,
    ) -> Optional[Dict[str, Any]]:
        """
        Đọc phiên chat bền vững từ Core API (/api/v1/internal/chat/sessions/{conversationId}).
        - 404: trả None (phiên mới chưa lưu).
        - 410: ném ConversationDeletedError (phiên đã bị xóa).
        - 403: ném PermissionError (chống IDOR khi phiên thuộc user khác).
        - Lỗi mạng / 5xx: ném ConnectionError để caller fallback sang RAM.
        """
        url = f"{self.base_url}/api/v1/internal/chat/sessions/{_path_segment(conversation_id)}"
        params: Dict[str, Any] = {"recentMessages": recent_messages}
        if user_id:
            params["userId"] = user_id
        try:
            resp = _shared_client.get(
                url,
                params=params,
                headers=self._internal_headers(),
                timeout=min(self.timeout, 1.5),
            )
        except httpx.RequestError as e:
            raise ConnectionError(f"Core API unreachable at chat session lookup: {type(e).__name__}") from e

        if resp.status_code == 404:
            return None
        if resp.status_code == 410:
            raise ConversationDeletedError("Conversation was deleted by its owner.")
        if resp.status_code == 403:
            raise PermissionError("Conversation belongs to another user.")
        if resp.status_code != 200:
            raise ConnectionError(f"Core API chat session lookup failed with HTTP {resp.status_code}")

        try:
            data = resp.json()
        except ValueError as e:
            raise ConnectionError("Core API chat session returned invalid JSON") from e
        return data if isinstance(data, dict) else None

    def append_chat_turn(
        self,
        conversation_id: str,
        user_id: str,
        user_message: str,
        agent_response: str,
        title: Optional[str] = None,
        summary: Optional[str] = None,
        disease_code: Optional[str] = None,
        location: Optional[str] = None,
        harvest_days_left: Optional[int] = None,
        assistant_metadata: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Ghi nhận 1 lượt hội thoại (+ bản tóm tắt nén nếu có) vào Core API PostgreSQL."""
        url = f"{self.base_url}/api/v1/internal/chat/sessions/{_path_segment(conversation_id)}/turns"
        payload: Dict[str, Any] = {
            "user_id": user_id,
            "user_message": user_message,
            "agent_response": agent_response,
            "title": title,
            "summary": summary,
            "disease_code": disease_code,
            "location": location,
            "harvest_days_left": harvest_days_left,
            "assistant_metadata": assistant_metadata,
        }
        try:
            resp = _shared_client.post(
                url,
                json=payload,
                headers=self._internal_headers(),
                timeout=min(self.timeout, 1.5),
            )
        except httpx.RequestError as e:
            raise ConnectionError(f"Core API unreachable when persisting chat turn: {type(e).__name__}") from e

        if resp.status_code == 410:
            raise ConversationDeletedError("Conversation was deleted by its owner.")
        if resp.status_code == 403:
            raise PermissionError("Cannot append turn to another user's conversation.")
        if resp.status_code != 200:
            raise ConnectionError(f"Core API persist chat turn failed with HTTP {resp.status_code}")

        try:
            return resp.json()
        except ValueError as e:
            raise ConnectionError("Core API persist chat turn returned invalid JSON") from e

    def fetch_farmer_diagnosis_history(self, user_id: str, limit: int = 5) -> List[Dict[str, Any]]:
        """Đọc tối đa 10 ca chẩn đoán ảnh gần nhất của chính user_id từ Core API."""
        data = self._get_json(
            f"/api/v1/internal/farmers/{_path_segment(user_id)}/diagnosis-history",
            {"limit": max(1, min(10, int(limit)))},
        )
        records = data.get("records")
        if not isinstance(records, list):
            raise ConnectionError("Core API farmer diagnosis history missing records list")
        return records

    def fetch_farmer_profile(self, user_id: str) -> Optional[Dict[str, Any]]:
        """Đọc hồ sơ vườn (FarmerProfile) của chính user_id từ Core API."""
        data = self._get_json(f"/api/v1/internal/farmers/{_path_segment(user_id)}/profile", {})
        if not data.get("exists", False):
            return None
        return data

    def fetch_farmer_care_plan(self, user_id: str, plan_id: str) -> Optional[Dict[str, Any]]:
        """
        TASK-38: Đọc Kế hoạch chăm vườn từ Core API nội bộ theo user đã xác thực từ JWT.
        Không tìm thấy (404) hoặc lỗi thì ghi log cảnh báo (KHÔNG ghi nội dung kế hoạch) và trả None.
        """
        try:
            safe_user = _path_segment(user_id)
            safe_plan = _path_segment(plan_id)
        except ValueError:
            logger.warning("[CoreApiClient] Invalid user_id or plan_id format for care plan lookup.")
            return None

        url = f"{self.base_url}/api/v1/internal/farmers/{safe_user}/care-plans/{safe_plan}"
        try:
            resp = _shared_client.get(
                url,
                headers=self._internal_headers(),
                timeout=min(self.timeout, 1.5),
            )
        except httpx.RequestError as e:
            logger.warning(f"[CoreApiClient] Care plan lookup failed ({type(e).__name__}); ignoring plan_id.")
            return None

        if resp.status_code != 200:
            logger.warning(f"[CoreApiClient] Care plan lookup returned HTTP {resp.status_code}; ignoring plan_id.")
            return None

        try:
            data = resp.json()
        except ValueError:
            logger.warning("[CoreApiClient] Care plan lookup returned invalid JSON; ignoring plan_id.")
            return None
        return data if isinstance(data, dict) else None

    def list_farmer_care_plans(self, user_id: str, status: str = "ACTIVE") -> Dict[str, Any]:
        """TASK-39: Đọc danh sách tóm tắt kế hoạch (tối đa 30) của chính user_id."""
        safe_user = _path_segment(user_id)
        return self._get_json(
            f"/api/v1/internal/farmers/{safe_user}/care-plans",
            {"status": status},
        )

    def list_active_care_plans_quick(self, user_id: str) -> Optional[List[Dict[str, Any]]]:
        """
        B2: danh sách kế hoạch ACTIVE để tự gắn kế hoạch khi chat chưa chọn. Chờ tối đa 1,5 giây;
        lỗi thì trả None (lượt chat vẫn chạy như chưa có kế hoạch).
        """
        global _plan_list_retry_at
        if time.monotonic() < _plan_list_retry_at:
            return None
        try:
            safe_user = _path_segment(user_id)
            resp = _shared_client.get(
                f"{self.base_url}/api/v1/internal/farmers/{safe_user}/care-plans",
                params={"status": "ACTIVE"},
                headers=self._internal_headers(),
                timeout=min(self.timeout, 1.5),
            )
            if resp.status_code != 200:
                logger.warning(f"[CoreApiClient] Care plan list returned HTTP {resp.status_code}; skip auto-attach.")
                return None
            data = resp.json()
        except httpx.RequestError as e:
            # Core không tới được: tạm không hỏi lại trong 60 giây để mỗi lượt chat không phải chờ
            _plan_list_retry_at = time.monotonic() + _PLAN_LIST_BACKOFF_SECONDS
            logger.warning(f"[CoreApiClient] Care plan list failed ({type(e).__name__}); skip auto-attach.")
            return None
        except ValueError as e:
            logger.warning(f"[CoreApiClient] Care plan list failed ({type(e).__name__}); skip auto-attach.")
            return None
        items = data.get("items") if isinstance(data, dict) else None
        return items if isinstance(items, list) else None

    def apply_agent_care_plan_edits(
        self,
        user_id: str,
        plan_id: str,
        operations: List[Dict[str, Any]],
        trace_id: str,
        conversation_id: str,
        idempotency_key: Optional[str] = None,
    ) -> Tuple[int, Dict[str, Any]]:
        """
        TASK-39: Gửi lệnh ghi Nhóm A tới Core API.
        Trả về (http_status, json_body) để tool phân biệt rõ 200 (APPLIED), 403 (PROPOSAL_REQUIRED), 404, 422.
        """
        safe_user = _path_segment(user_id)
        safe_plan = _path_segment(plan_id)
        url = f"{self.base_url}/api/v1/internal/farmers/{safe_user}/care-plans/{safe_plan}/agent-edits"
        payload: Dict[str, Any] = {
            "operations": operations,
            "trace_id": trace_id,
            "conversation_id": conversation_id,
        }
        if idempotency_key:
            payload["idempotency_key"] = idempotency_key

        try:
            resp = _shared_client.post(
                url,
                json=payload,
                headers=self._internal_headers(),
                timeout=self.timeout,
            )
        except httpx.RequestError as e:
            raise ConnectionError(f"Core API unreachable when editing care plan: {type(e).__name__}") from e

        if resp.status_code >= 500:
            raise ConnectionError(f"Core API agent-edits failed with HTTP {resp.status_code}")

        try:
            data = resp.json()
        except ValueError:
            data = {"detail": resp.text[:300]}
        return resp.status_code, (data if isinstance(data, dict) else {"detail": str(data)})

    def create_schedule_proposal(
        self,
        user_id: str,
        plan_id: str,
        product_ids: List[int],
        start_date: Optional[str],
        extra_busy_dates: Optional[List[str]],
        trace_id: str,
        conversation_id: str,
        idempotency_key: Optional[str] = None,
    ) -> Tuple[int, Dict[str, Any]]:
        """
        TASK-49: Core tính bản nháp lịch (code, tất định) rồi lưu thành thẻ đề xuất nhóm B.
        Trả về (http_status, json_body): 201 có proposal, 200 khi bản nháp rỗng (proposal=null), 404, 422.
        """
        safe_user = _path_segment(user_id)
        safe_plan = _path_segment(plan_id)
        url = f"{self.base_url}/api/v1/internal/farmers/{safe_user}/care-plans/{safe_plan}/schedule-proposals"
        payload: Dict[str, Any] = {
            "product_ids": product_ids,
            "trace_id": trace_id,
            "conversation_id": conversation_id,
        }
        if start_date:
            payload["start_date"] = start_date
        if extra_busy_dates:
            payload["extra_busy_dates"] = extra_busy_dates
        if idempotency_key:
            payload["idempotency_key"] = idempotency_key

        try:
            resp = _shared_client.post(
                url,
                json=payload,
                headers=self._internal_headers(),
                timeout=self.timeout,
            )
        except httpx.RequestError as e:
            raise ConnectionError(f"Core API unreachable when creating schedule proposal: {type(e).__name__}") from e

        if resp.status_code >= 500:
            raise ConnectionError(f"Core API schedule-proposals failed with HTTP {resp.status_code}")

        try:
            data = resp.json()
        except ValueError:
            data = {"detail": resp.text[:300]}
        return resp.status_code, (data if isinstance(data, dict) else {"detail": str(data)})

    def create_care_plan_proposal(
        self,
        user_id: str,
        care_plan_id: Optional[str],
        operations: List[Dict[str, Any]],
        summary: str,
        trace_id: str,
        conversation_id: str,
        idempotency_key: Optional[str] = None,
        auto_arrange: bool = False,
        extra_busy_dates: Optional[List[str]] = None,
    ) -> Tuple[int, Dict[str, Any]]:
        """
        TASK-39: Gửi đề xuất Nhóm B tới Core API (Core dry-run kiểm tra PHI / thuốc cấm ngay lúc tạo).
        Trả về (http_status, json_body) để tool xử lý 201/200 (PROPOSED), 404, 422 (lỗi PHI/thuốc cấm).
        """
        safe_user = _path_segment(user_id)
        if care_plan_id is not None:
            _path_segment(care_plan_id)
        url = f"{self.base_url}/api/v1/internal/farmers/{safe_user}/care-plan-proposals"
        payload: Dict[str, Any] = {
            "care_plan_id": care_plan_id,
            "operations": operations,
            "summary": summary,
            "trace_id": trace_id,
            "conversation_id": conversation_id,
        }
        if idempotency_key:
            payload["idempotency_key"] = idempotency_key
        if auto_arrange:
            payload["auto_arrange"] = True
            if extra_busy_dates:
                payload["extra_busy_dates"] = extra_busy_dates

        try:
            resp = _shared_client.post(
                url,
                json=payload,
                headers=self._internal_headers(),
                timeout=self.timeout,
            )
        except httpx.RequestError as e:
            raise ConnectionError(f"Core API unreachable when creating care plan proposal: {type(e).__name__}") from e

        if resp.status_code >= 500:
            raise ConnectionError(f"Core API care-plan-proposals failed with HTTP {resp.status_code}")

        try:
            data = resp.json()
        except ValueError:
            data = {"detail": resp.text[:300]}
        return resp.status_code, (data if isinstance(data, dict) else {"detail": str(data)})
