import os
import random
import re
import time
import logging
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

logger = logging.getLogger("agent.gemini")

# Đồng bộ 100% với docker-compose.yml và .env.example
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
# Đơn vị của HttpOptions.timeout trong SDK google-genai là mili giây
GEMINI_TIMEOUT_MS = 30_000
# Người dùng đã chờ model chính rồi, nên model dự phòng được ít thời gian hơn
GEMINI_FALLBACK_TIMEOUT_MS = 15_000
DEFAULT_GEMINI_TEMPERATURE = float(os.getenv("GEMINI_TEMPERATURE", "0.2"))

_TRANSIENT_STATUS_CODES = {429, 500, 502, 503, 504}
_NON_RETRYABLE_STATUS_CODES = {400, 401, 403, 404, 408, 422}

# BUG-303: Không bao giờ retry lỗi timeout / DEADLINE_EXCEEDED để tránh treo 90s trước khi chuyển Offline IPM
_TIMEOUT_RE = re.compile(r"\b(?:deadline_exceeded|timed\s*out|timeout)\b", re.IGNORECASE)
_CLIENT_ERROR_RE = re.compile(
    r"(?:^|\b(?:http|status|code|error)\s*[:=]?\s*)(?:400|401|403|404|408|422)\b",
    re.IGNORECASE,
)
# Chỉ khớp mã trạng thái 429/5xx trong ngữ cảnh mã HTTP/status, KHÔNG khớp số trần như "500 items"
_TRANSIENT_CODE_RE = re.compile(
    r"(?:^|\b(?:http|status|code|error)\s*[:=]?\s*)(?:429|500|502|503|504)\b"
    r"|\b(?:429|500|502|503|504)\s+(?:too\s+many\s+requests|resource_exhausted|internal|bad\s+gateway|service\s+unavailable|unavailable|gateway\s+timeout)\b",
    re.IGNORECASE,
)
_TRANSIENT_PHRASES = (
    "resource_exhausted",
    "service unavailable",
    "temporarily unavailable",
    "high demand",
    "connection reset",
    "connection aborted",
    "server disconnected",
    "remoteprotocolerror",
)


def _max_retries() -> int:
    try:
        return max(0, min(5, int(os.getenv("GEMINI_MAX_RETRIES", "2"))))
    except ValueError:
        return 2


def _retry_base_seconds() -> float:
    try:
        return max(0.0, float(os.getenv("GEMINI_RETRY_BASE_SECONDS", "0.6")))
    except ValueError:
        return 0.6


def _retry_max_seconds() -> float:
    try:
        return max(0.0, float(os.getenv("GEMINI_RETRY_MAX_SECONDS", "4.0")))
    except ValueError:
        return 4.0


def _retry_budget_seconds() -> float:
    try:
        return max(0.0, float(os.getenv("GEMINI_RETRY_BUDGET_SECONDS", "8.0")))
    except ValueError:
        return 8.0


def can_retry_midstream(exc: Exception, elapsed_seconds: float) -> bool:
    """Luồng đứt sau khi đã nhận chữ: chỉ đáng gọi lại khi lỗi nhất thời và còn trong hạn chờ thử lại."""
    return _max_retries() > 0 and elapsed_seconds < _retry_budget_seconds() and is_transient_gemini_error(exc)


def is_transient_gemini_error(exc: Exception) -> bool:
    """
    Phân loại lỗi nhất thời đáng thử lại (DAY25 / TASK-37 BUG-303):
    - Fail-fast (KHÔNG retry):
      + TimeoutError / DEADLINE_EXCEEDED / timed out (tránh treo ~90s trước khi rơi Offline IPM).
      + Lỗi client 400, 401, 403, 404, 408, 422, invalid_argument, api_key_invalid.
    - Retry:
      + Mã HTTP 429, 500, 502, 503, 504 (ưu tiên exc.code / exc.status_code).
      + Lỗi kết nối bị ngắt (ConnectionResetError / ConnectionAbortedError / BrokenPipeError / ConnectionError không phải timeout).
      + Cụm văn bản lỗi mạng/quá tải có ngữ cảnh rõ ràng (KHÔNG dò số trần "500").
    """
    if isinstance(exc, TimeoutError):
        return False

    msg = str(exc).lower()
    if _TIMEOUT_RE.search(msg):
        return False

    code = getattr(exc, "code", None)
    if not isinstance(code, int):
        code = getattr(exc, "status_code", None)
    if isinstance(code, int):
        if code in _NON_RETRYABLE_STATUS_CODES:
            return False
        if code in _TRANSIENT_STATUS_CODES:
            return True
        return False

    if isinstance(exc, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, ConnectionError)):
        return True

    if _CLIENT_ERROR_RE.search(msg) or "invalid_argument" in msg or "api_key_invalid" in msg:
        return False

    if _TRANSIENT_CODE_RE.search(msg):
        return True

    return any(phrase in msg for phrase in _TRANSIENT_PHRASES)


def _status_code(exc: Exception) -> Optional[int]:
    code = getattr(exc, "code", None)
    if not isinstance(code, int):
        code = getattr(exc, "status_code", None)
    return code if isinstance(code, int) else None


def upstream_error_code(exc: Exception) -> str:
    """Mã lỗi ghi vào trace để biết Gemini hỏng vì gì (429 hết lượt, 503 quá tải, chờ quá lâu). Không ghi nội dung lỗi."""
    code = _status_code(exc)
    if code is not None and 400 <= code <= 599:
        return f"GEMINI_HTTP_{code}"
    if isinstance(exc, TimeoutError) or "timeout" in type(exc).__name__.lower() or _TIMEOUT_RE.search(str(exc)):
        return "GEMINI_TIMEOUT"
    return "GEMINI_UPSTREAM_ERROR"


def compute_backoff_seconds(attempt: int, base: float, max_delay: float) -> float:
    """Exponential backoff + jitter (0..25% base) tránh thundering herd."""
    exp_delay = min(max_delay, base * (2 ** attempt))
    jitter = random.uniform(0.0, 0.25 * base) if base > 0 else 0.0
    return round(min(max_delay, exp_delay + jitter), 4)


def _tool_config(tool_choice: Optional[Any]) -> Optional[Dict[str, Any]]:
    """None: model tự chọn. "none": phải trả lời bằng chữ. Danh sách tên: bắt buộc gọi một trong các công cụ đó."""
    if tool_choice is None:
        return None
    if tool_choice == "none":
        return {"function_calling_config": {"mode": "NONE"}}
    return {"function_calling_config": {"mode": "ANY", "allowed_function_names": sorted(tool_choice)}}


class GeminiAgentClient:
    """
    Client tương tác với Google Gemini sử dụng SDK chuẩn google-genai.
    Hỗ trợ Function Calling đa tầng, đính kèm System Instruction, timeout 30 giây,
    và tự động Retry có Exponential Backoff + Jitter + Ngân sách thời gian (TASK-36/37 / DAY25).
    """
    def __init__(
        self,
        api_key: Optional[str] = None,
        model_name: Optional[str] = None,
        temperature: Optional[float] = None,
        sleep_fn: Callable[[float], None] = time.sleep,
        clock_fn: Callable[[], float] = time.monotonic,
        fallback_model: Optional[str] = None,
    ):
        self.api_key = api_key or os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
        self.model_name = model_name or os.getenv("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL
        fallback = (fallback_model if fallback_model is not None else os.getenv("GEMINI_FALLBACK_MODEL", "")).strip()
        self.fallback_model = fallback if fallback.lower() not in ("", "off", self.model_name.lower()) else None
        self.temperature = temperature if temperature is not None else DEFAULT_GEMINI_TEMPERATURE
        self._sleep = sleep_fn
        self._clock = clock_fn
        self._client = None
        self.last_retry_count = 0
        self._init_client()

    def _init_client(self) -> None:
        if not self.api_key:
            logger.warning("[GeminiClient] GEMINI_API_KEY is not configured in environment.")
            return
        try:
            from google import genai
            from google.genai import types

            self._client = genai.Client(
                api_key=self.api_key,
                http_options=types.HttpOptions(timeout=GEMINI_TIMEOUT_MS)
            )
            logger.info(f"[GeminiClient] Initialized Google GenAI Client (model: {self.model_name}, timeout: {GEMINI_TIMEOUT_MS}ms)")
        except Exception as e:
            logger.error(f"[GeminiClient] Failed to initialize google-genai client: {e}")
            self._client = None

    def is_available(self) -> bool:
        return self._client is not None

    def is_fallback_version(self, model_version: Any) -> bool:
        """`model_version` trong phản hồi có phải của model dự phòng không (tên dài hơn được ưu tiên khớp)."""
        if not self.fallback_model or not isinstance(model_version, str):
            return False
        version = model_version.removeprefix("models/")
        matches = [m for m in (self.model_name, self.fallback_model) if version.startswith(m)]
        return bool(matches) and max(matches, key=len) == self.fallback_model

    def _next_attempt(self, exc: Exception, model: str, attempt: int, turn_start: float) -> Optional[Tuple[str, float]]:
        """
        Sau một lần gọi lỗi: trả về (model, số giây chờ) cho lần kế tiếp, hoặc None nếu phải bỏ cuộc.
        Có GEMINI_FALLBACK_MODEL thì lần cuối dành cho model dự phòng. Hết lượt (429) hay model bị gỡ (404)
        thì gọi lại model chính cũng vô ích nên chuyển ngay.
        """
        if model != self.model_name:
            return None
        status = _status_code(exc)
        transient = is_transient_gemini_error(exc)
        if self.fallback_model and status in (404, 429):
            return self.fallback_model, 0.0
        if not transient:
            return None

        primary_retries = _max_retries() - (1 if self.fallback_model else 0)
        if attempt < primary_retries:
            delay = compute_backoff_seconds(attempt, _retry_base_seconds(), _retry_max_seconds())
            budget = _retry_budget_seconds()
            elapsed = max(0.0, self._clock() - turn_start)
            if budget > 0 and elapsed + delay <= budget:
                return model, delay
            logger.warning(f"[GeminiClient] Retry budget exhausted ({elapsed:.2f}s + {delay:.2f}s > {budget:.2f}s).")
        return (self.fallback_model, 0.0) if self.fallback_model else None

    def _config_for(self, config: Any, model: str) -> Any:
        if model == self.model_name:
            return config
        from google.genai import types

        return config.model_copy(update={"http_options": types.HttpOptions(timeout=GEMINI_FALLBACK_TIMEOUT_MS)})

    def _prepare_retry(self, exc: Exception, model: str, attempt: int, turn_start: float) -> Optional[str]:
        """Chờ rồi trả về model cho lần gọi kế tiếp; None nghĩa là hết cách, nơi gọi phải ném lại lỗi."""
        step = self._next_attempt(exc, model, attempt, turn_start)
        if step is None:
            logger.error(f"[GeminiClient] Gemini API error ({model}) after {attempt + 1} attempt(s): {exc}")
            return None
        next_model, delay = step
        self.last_retry_count = attempt + 1
        logger.warning(
            f"[GeminiClient] {upstream_error_code(exc)} from {model} on attempt {attempt + 1}; "
            f"next: {next_model} in {delay:.2f}s."
        )
        if delay > 0:
            self._sleep(delay)
        return next_model

    def call_react_turn(
        self,
        contents: List[Any],
        tools_declarations: Optional[List[Dict[str, Any]]] = None,
        system_instruction: Optional[str] = None,
        temperature: Optional[float] = None,
        tool_choice: Optional[Any] = None
    ) -> Any:
        """
        Thực hiện một lượt sinh lời giải hoặc gọi function calling từ Gemini.
        Tự thử lại tối đa GEMINI_MAX_RETRIES lần (Exponential Backoff + Jitter) trong ngân sách
        GEMINI_RETRY_BUDGET_SECONDS cho lỗi 429/5xx/connection reset.
        Timeout và lỗi 4xx fail-fast ngay lập tức để Circuit Breaker / Offline IPM xử lý nhanh.
        """
        if not self.is_available():
            raise ConnectionError("Google GenAI client is not configured or unavailable.")

        from google.genai import types

        genai_tools = [{"function_declarations": tools_declarations}] if tools_declarations else []
        effective_temp = temperature if temperature is not None else self.temperature
        config = types.GenerateContentConfig(
            temperature=effective_temp,
            system_instruction=system_instruction,
            tools=genai_tools if genai_tools else None,
            tool_config=_tool_config(tool_choice) if genai_tools else None
        )

        turn_start = self._clock()
        self.last_retry_count = 0
        model = self.model_name
        attempt = 0
        while True:
            try:
                return self._client.models.generate_content(
                    model=model,
                    contents=contents,
                    config=self._config_for(config, model)
                )
            except Exception as exc:
                next_model = self._prepare_retry(exc, model, attempt, turn_start)
                if next_model is None:
                    raise
                model = next_model
                attempt += 1

    def stream_react_turn(
        self,
        contents: List[Any],
        tools_declarations: Optional[List[Dict[str, Any]]] = None,
        system_instruction: Optional[str] = None,
        temperature: Optional[float] = None,
        tool_choice: Optional[Any] = None
    ) -> Iterator[Any]:
        """
        Thực hiện một lượt gọi Gemini dạng streaming (`generate_content_stream`, TASK-41 mục 2.2a/e).
        - Chỉ thử lại (Exponential Backoff + Jitter trong GEMINI_RETRY_BUDGET_SECONDS) khi CHƯA nhận chunk nào.
        - Nếu lỗi xảy ra SAU khi đã yield ít nhất 1 chunk: KHÔNG retry ở đây. ReActAgent phát `answer_reset`
          (nếu đã gửi delta), gọi lại cả lượt một lần, vẫn lỗi mới hạ cấp sang Offline IPM.
        """
        if not self.is_available():
            raise ConnectionError("Google GenAI client is not configured or unavailable.")

        from google.genai import types

        genai_tools = [{"function_declarations": tools_declarations}] if tools_declarations else []
        effective_temp = temperature if temperature is not None else self.temperature
        config = types.GenerateContentConfig(
            temperature=effective_temp,
            system_instruction=system_instruction,
            tools=genai_tools if genai_tools else None,
            tool_config=_tool_config(tool_choice) if genai_tools else None
        )

        turn_start = self._clock()
        self.last_retry_count = 0
        model = self.model_name
        attempt = 0
        while True:
            chunk_received = False
            try:
                stream = self._client.models.generate_content_stream(
                    model=model,
                    contents=contents,
                    config=self._config_for(config, model)
                )
                for chunk in stream:
                    chunk_received = True
                    yield chunk
                return
            except Exception as exc:
                next_model = None if chunk_received else self._prepare_retry(exc, model, attempt, turn_start)
                if next_model is None:
                    raise
                model = next_model
                attempt += 1


# Singleton instance
gemini_client = GeminiAgentClient()
