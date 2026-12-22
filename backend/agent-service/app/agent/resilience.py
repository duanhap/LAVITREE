import json
import re
import time
import logging
import threading
from enum import Enum
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from app.agent.guardrails import (
    DRAFT_RECOMMENDATION_TAG,
    HARVEST_BEFORE_PHI_VIOLATION,
    apply_hitl_tag,
    pre_filter_medicines,
    post_filter_response,
    rewrite_phi_jargon,
)

logger = logging.getLogger("agent.resilience")

CACHE_FILE_PATH = Path(__file__).resolve().parent / "offline_ipm_cache.json"


def _is_client_input_error(error: Optional[Exception]) -> bool:
    """Lỗi do input của một request (400/422), không phải sự cố hạ tầng dùng chung."""
    if error is None:
        return False
    if getattr(error, "code", None) in (400, 422):
        return True
    message = str(error).lower()
    return (
        re.search(r"(?:^|status\s+|code\s+|error\s+)(?:400|422)\b", message) is not None
        or "invalid_argument" in message
        or "validation" in message
    )


def _contains_word(text: str, word: str) -> bool:
    return re.search(rf"(?<!\w){re.escape(word)}(?!\w)", text) is not None


# TASK-68 đợt 2: câu báo thân thiện khi AI bận / mất kết nối (thay "[CHẾ ĐỘ NGOẠI TUYẾN - OFFLINE FALLBACK]")
OFFLINE_BUSY_LINE = "Lavi đang bận, bạn thử hỏi lại sau ít phút nhé."
OFFLINE_BUSY_MATCHED_LINE = (
    "Lavi đang bận nên gửi trước hướng dẫn soạn sẵn cho bệnh này. "
    "Bạn hỏi lại sau ít phút để Lavi xem kỹ vườn của bạn nhé."
)

# Câu hỏi có tả cây bệnh: chỉ khi đó các việc "cắt lá đốm, giữ lá khô" mới đúng chuyện
_DESCRIBES_SICK_PLANT = re.compile(
    r"bệnh|đốm|vàng lá|lá vàng|héo|thối|mốc|nấm|cháy lá|lá cháy|xoăn|rụng|rệp|nhện|rầy|bọ trĩ|úng|"
    r"(?:bị|có|con) sâu|sâu (?:ăn|đục|hại)|bị (?:vàng|khô|cháy|chết)",
    re.IGNORECASE,
)
_ABOUT_SPRAYING = re.compile(r"thuốc|phun|xịt|hoạt chất", re.IGNORECASE)


def _busy_answer(user_query: str) -> str:
    """Không có hướng dẫn soạn sẵn đúng bệnh: chỉ đưa việc làm tạm khi người dùng thật sự tả cây bệnh."""
    if _DESCRIBES_SICK_PLANT.search(user_query or ""):
        return (
            f"{DRAFT_RECOMMENDATION_TAG} {OFFLINE_BUSY_LINE}\n\n"
            f"Trong lúc chờ, đây là mấy việc an toàn bạn có thể làm ngay:\n"
            f"1. Cắt bỏ lá bị đốm hoặc úng nước, gom lại đem xa vườn để hủy.\n"
            f"2. Không tưới lên lá vào chiều tối, để lá khô qua đêm cho nấm khó lan.\n"
            f"3. Nếu muốn phun, ưu tiên chế phẩm sinh học (như nấm đối kháng Trichoderma), loại không phải chờ ngày mới được hái.\n"
            f"4. Nếu sắp hái hoặc chưa biết ngày hái, đừng phun thuốc hóa học để rau quả không còn thuốc khi ăn.\n\n"
            f"⚠️ *Muốn biết thuốc trị riêng cho cây của bạn, hãy hỏi lại Lavi sau ít phút hoặc hỏi cán bộ khuyến nông gần nhà.*"
        )
    lines = ["Lavi đang bận nên chưa trả lời được câu này. Bạn hỏi lại sau ít phút nhé."]
    if _ABOUT_SPRAYING.search(user_query or ""):
        lines.append("Trong lúc chờ, nếu sắp hái thì bạn khoan phun thuốc hóa học. Cần gấp thì hỏi cán bộ khuyến nông gần nhà.")
    return "\n\n".join(lines)


class CircuitState(str, Enum):
    CLOSED = "CLOSED"       # Bình thường, cho phép mọi request đi qua
    OPEN = "OPEN"           # Đang ngắt mạch, chặn request LLM và chuyển hướng offline
    HALF_OPEN = "HALF_OPEN" # Thử nghiệm 1 request sau thời gian hồi phục (cooldown)


class CircuitBreaker:
    """
    Circuit Breaker cho các dịch vụ ngoại vi (LLM Cloud, Weather API, Core API).
    Ngưỡng thất bại liên tiếp: 3 lần -> Chuyển sang OPEN.
    Thời gian hồi phục (Cooldown): 60 giây -> Chuyển sang HALF_OPEN thử 1 request.
    Đặc tính bảo vệ:
    - Bỏ qua lỗi 4xx (input validation của 1 người dùng không làm ngắt mạch cả hệ thống).
    - Chỉ cho phép đúng 1 request thăm dò khi ở trạng thái HALF_OPEN.
    Thread-safe.
    """
    def __init__(self, failure_threshold: int = 3, recovery_timeout: float = 60.0):
        self.failure_threshold = failure_threshold
        self.recovery_timeout = recovery_timeout
        self.state = CircuitState.CLOSED
        self.consecutive_failures = 0
        self.last_state_change = time.time()
        self._probing_in_flight = False
        self._lock = threading.Lock()

    def can_execute(self) -> bool:
        with self._lock:
            now = time.time()
            if self.state == CircuitState.CLOSED:
                return True
            if self.state == CircuitState.OPEN:
                if (now - self.last_state_change) >= self.recovery_timeout:
                    self.state = CircuitState.HALF_OPEN
                    self.last_state_change = now
                    self._probing_in_flight = True
                    logger.info("[CircuitBreaker] Cooldown elapsed. Switching state to HALF_OPEN (1 probe allowed).")
                    return True
                return False
            if self.state == CircuitState.HALF_OPEN:
                # Chỉ cho phép đúng 1 request thăm dò chạy cùng lúc.
                # Request thăm dò không báo kết quả quá lâu thì cho request khác thử, tránh kẹt mãi ở offline.
                probe_timed_out = (now - self.last_state_change) >= self.recovery_timeout
                if not self._probing_in_flight or probe_timed_out:
                    self._probing_in_flight = True
                    self.last_state_change = now
                    return True
                return False
            return False

    def record_success(self) -> None:
        with self._lock:
            if self.state != CircuitState.CLOSED:
                logger.info(f"[CircuitBreaker] Upstream call succeeded! Switching from {self.state} to CLOSED.")
            self.state = CircuitState.CLOSED
            self.consecutive_failures = 0
            self._probing_in_flight = False
            self.last_state_change = time.time()

    def record_failure(self, error: Optional[Exception] = None) -> None:
        with self._lock:
            # Lỗi 4xx do input người dùng không được tính vào sự cố hạ tầng của Circuit Breaker
            if _is_client_input_error(error):
                logger.warning(f"[CircuitBreaker] Ignored client 4xx error from circuit failure count: {error}")
                self._probing_in_flight = False
                return

            self.consecutive_failures += 1
            self._probing_in_flight = False
            logger.warning(
                f"[CircuitBreaker] Upstream infrastructure failure ({self.consecutive_failures}/{self.failure_threshold}). "
                f"Error: {error}"
            )
            if self.state == CircuitState.HALF_OPEN or self.consecutive_failures >= self.failure_threshold:
                self.state = CircuitState.OPEN
                self.last_state_change = time.time()
                logger.error(
                    f"[CircuitBreaker] Threshold reached. Circuit switched to OPEN. "
                    f"All requests will fallback to offline IPM cache for {self.recovery_timeout}s."
                )

    def reset(self) -> None:
        with self._lock:
            self.state = CircuitState.CLOSED
            self.consecutive_failures = 0
            self._probing_in_flight = False
            self.last_state_change = time.time()



def _is_biological(medicine: Dict[str, Any]) -> bool:
    kind = str(medicine.get("medicine_type") or "").strip().lower()
    return kind == "sinh học" or (not kind and "sinh học" in str(medicine.get("product_name") or "").lower())


def _phi_suffix(medicine: Dict[str, Any]) -> str:
    """Thời gian cách ly lấy đúng từ dữ liệu sản phẩm; trống hoặc 0 ngày thì không ghi (không tự điền số)."""
    try:
        days = int(medicine.get("phi_days"))
    except (TypeError, ValueError):
        return ""
    return f" (thời gian cách ly: {days} ngày)" if days > 0 else ""

def _product_key(name: Any) -> str:
    """Tên thuốc để so khớp: bỏ chữ "thuốc trừ nấm/bệnh" ở đầu, chữ thường, gộp khoảng trắng."""
    t = re.sub(r"\s+", " ", str(name or "").lower()).strip()
    return re.sub(r"^thuốc trừ (nấm|bệnh|sâu)\s+", "", t)


def _core_phi_lookup(disease_code: str) -> Dict[str, int]:
    """Số ngày cách ly hiện tại trong kho (Core) theo tên thuốc. Lỗi mạng thì trả rỗng."""
    try:
        from app.mcp.client import CoreApiClient
        result = CoreApiClient(timeout=3.0).search_medicines(disease_code=disease_code)
    except Exception as e:  # Core không tới được thì dùng số trong tệp
        logger.info(f"[OfflineRouter] Không lấy được cách ly từ kho, dùng số trong tệp: {e}")
        return {}
    return {_product_key(m.name): int(m.phi_days) for m in result.items if m.phi_days is not None}


def _with_store_phi(medicines: List[Dict[str, Any]], store_phi: Dict[str, int]) -> List[Dict[str, Any]]:
    """
    UAT3-12 (loi-code/26): tệp dự phòng ghi Score 250EC cách ly 14 ngày, kho ghi 7 ngày, nên mỗi chỗ một số.
    Có số của kho thì dùng số của kho cho khớp cửa hàng; không có thì giữ số trong tệp. Không sửa tệp gốc.
    """
    out = []
    for m in medicines:
        live = store_phi.get(_product_key(m.get("product_name")))
        out.append({**m, "phi_days": live} if live is not None else dict(m))
    return out


class OfflineRouter:
    """
    Router hạ cấp ngoại tuyến (Graceful Degradation):
    Truy vấn trực tiếp tệp phác đồ tĩnh IPM lưu cục bộ (Local JSON Cache: offline_ipm_cache.json).
    Đặc tính bảo mật & an toàn:
    - Bắt buộc kiểm tra trùng khớp cả Cây trồng VÀ Bệnh hại (tuyệt đối không lấy phác đồ ngô trả cho cà phê).
    - Cắt bỏ hoàn toàn thuốc hóa học khi sát ngày thu hoạch.
    - Thời gian phản hồi < 500ms, kèm trích dẫn nguồn có kiểm định.
    """
    def __init__(self, cache_path: Path = CACHE_FILE_PATH, phi_lookup=None):
        self._cache_path = cache_path
        self._phi_lookup = phi_lookup
        self._cache_data: Dict[str, Any] = {}
        self._load_cache()

    def _load_cache(self) -> None:
        if not self._cache_path.exists():
            logger.warning(f"[OfflineRouter] Cache file not found at {self._cache_path}. Offline fallback will be limited.")
            self._cache_data = {}
            return
        try:
            with open(self._cache_path, "r", encoding="utf-8") as f:
                self._cache_data = json.load(f)
            logger.info(f"[OfflineRouter] Loaded offline IPM bundle for {len(self._cache_data)} diseases.")
        except Exception as e:
            logger.error(f"[OfflineRouter] Failed to load offline IPM bundle: {e}")
            self._cache_data = {}

    def get_offline_solution(
        self,
        disease_code: Optional[str],
        harvest_days_left: Optional[int],
        user_query: str
    ) -> Dict[str, Any]:
        """
        Tạo phác đồ điều trị IPM ngoại tuyến an toàn 100%, bảo toàn trích dẫn nguồn (citations).
        """
        start_time = time.perf_counter()
        effective_harvest_days = 0 if harvest_days_left is None else harvest_days_left
        citations: List[Dict[str, Any]] = []

        # 1. Tìm kiếm bệnh trong cache: Bắt buộc chuẩn xác về cả Cây VÀ Bệnh
        # Đã có mã bệnh từ chẩn đoán thì chỉ dùng đúng mã đó, không đoán theo câu chữ
        matched_disease = None
        if disease_code:
            matched_disease = self._cache_data.get(disease_code)
        else:
            q_lower = user_query.lower()

            # Phân tích cây trồng nhắc đến trong câu hỏi
            is_tomato = _contains_word(q_lower, "cà chua") or _contains_word(q_lower, "ca chua")
            is_pepper = _contains_word(q_lower, "ớt") or _contains_word(q_lower, "ot")
            is_corn = any(_contains_word(q_lower, word) for word in ("ngô", "bắp", "ngo", "bap"))

            # Nếu hỏi về cây trồng khác (cà phê, khoai tây, lúa, táo, v.v.), TUYỆT ĐỐI KHÔNG GÁN BẬY
            other_plants = ["cà phê", "ca phe", "khoai tây", "khoai tay", "lúa", "lua", "dưa", "dua", "táo", "tao", "nho"]
            has_other_plant = any(_contains_word(q_lower, op) for op in other_plants)

            if not has_other_plant:
                if is_tomato:
                    if "mốc sương" in q_lower or "sương mai" in q_lower:
                        matched_disease = self._cache_data.get("Tomato___Late_blight")
                    elif "đốm vòng" in q_lower or "cháy lá sớm" in q_lower:
                        matched_disease = self._cache_data.get("Tomato___Early_blight")
                    elif any(name in q_lower for name in ("đốm mục tiêu", "đốm mắt chim", "target spot")):
                        matched_disease = self._cache_data.get("Tomato___Target_Spot")
                elif is_pepper:
                    if "đốm vi khuẩn" in q_lower or "vi khuẩn" in q_lower or "mắt cua" in q_lower:
                        matched_disease = self._cache_data.get("Pepper,_bell___Bacterial_spot")
                elif is_corn:
                    if "gỉ sắt" in q_lower or "mụn mủ" in q_lower:
                        matched_disease = self._cache_data.get("Corn_(maize)___Common_rust_")

        if not matched_disease:
            # Fallback chung khi cây trồng hoặc bệnh hại ngoài danh mục 5 bệnh demo
            # TASK-68 đợt 2: không đổ cho mạng của người dùng, không hiện nhãn kỹ thuật "OFFLINE FALLBACK"
            answer = _busy_answer(user_query)
            elapsed_ms = (time.perf_counter() - start_time) * 1000.0
            return {
                "disease_code": disease_code or "UNKNOWN",
                "final_answer": answer,
                "citations": [],
                # Chưa chặn loại thuốc nào thì không gắn nhãn cách ly (nhãn này còn làm sai số "Chặn PHI" ở trang giám sát)
                "guardrail_triggered": None,
                "is_offline_fallback": True,
                "execution_time_ms": round(elapsed_ms, 2)
            }

        disease_name = matched_disease.get("disease_name_vi", disease_code)
        citations = matched_disease.get("citations", [])
        actual_disease_code = matched_disease.get("disease_code", disease_code)

        # 2. Xây dựng nội dung phác đồ IPM
        lines = [
            f"{DRAFT_RECOMMENDATION_TAG} {OFFLINE_BUSY_MATCHED_LINE}",
            f"**Cây trồng & Bệnh hại**: {matched_disease.get('plant_name', '')} - {disease_name}",
            f"**Tác nhân gây hại**: {matched_disease.get('pathogen', 'Nấm bệnh')}",
            "",
            "### 1. Biện pháp canh tác & cơ học (Bắt buộc):"
        ]
        for m in matched_disease.get("cultural_measures", []):
            lines.append(f"- {m}")

        # Dữ liệu cũ từng ghi chế phẩm sinh học là "Hóa học", cách ly 7 ngày: xếp theo loại thuốc thật, không theo vị trí trong tệp
        all_medicines = list(matched_disease.get("biological_measures", [])) + list(matched_disease.get("chemical_measures", []))
        if all_medicines:
            lookup = self._phi_lookup or _core_phi_lookup
            all_medicines = _with_store_phi(all_medicines, lookup(actual_disease_code))
        bio_measures = [m for m in all_medicines if _is_biological(m)]
        chem_medicines = [m for m in all_medicines if not _is_biological(m)]

        section = 2
        if bio_measures:
            lines.append(f"\n### {section}. Biện pháp sinh học (ưu tiên):")
            for bio in bio_measures:
                lines.append(f"- **{bio['product_name']}** ({bio['active_ingredient']}): {bio['dosage']}{_phi_suffix(bio)}.")
            section += 1

        # 3. Biện pháp hóa học có kiểm soát thời gian cách ly. Chưa rõ ngày hái thì không liệt kê thuốc hóa học
        # (cùng luật với Lavi lúc bình thường).
        filtered_chem, had_phi_violation, blocked_reasons = pre_filter_medicines(
            chem_medicines, harvest_days_left
        )
        if harvest_days_left is None:
            filtered_chem = []
            had_phi_violation = had_phi_violation or bool(chem_medicines)

        lines.append(f"\n### {section}. Thuốc hóa học:")
        if filtered_chem:
            for chem in filtered_chem:
                lines.append(f"- **{chem['product_name']}** ({chem['active_ingredient']}): {chem['dosage']}{_phi_suffix(chem)}.")
        elif chem_medicines and harvest_days_left is None:
            lines.append(
                "⛔ **CHƯA NÊN DÙNG THUỐC HÓA HỌC**: Chưa rõ ngày thu hoạch nên chưa biết có kịp thời gian cách ly "
                "(số ngày phải chờ sau khi phun mới được hái) hay không. Trong lúc này chỉ áp dụng biện pháp canh tác "
                "và chế phẩm sinh học; cho Lavi biết bao lâu nữa bạn hái để được tư vấn thuốc phù hợp."
            )
        elif chem_medicines:
            # Máy chủ chạy Python 3.11: trong f-string không được lồng cùng loại dấu nháy.
            harvest_note = (
                "Bạn sắp hái rồi" if effective_harvest_days <= 0
                else f"Còn {effective_harvest_days} ngày nữa là thu hoạch"
            )
            lines.append(
                f"⛔ **KHÔNG SỬ DỤNG THUỐC HÓA HỌC**: {harvest_note}, không đủ thời gian cách ly "
                f"(số ngày phải chờ sau khi phun mới được hái) của các thuốc hóa học trong kho. "
                f"Để rau quả không còn tồn dư thuốc, chỉ áp dụng biện pháp canh tác và chế phẩm sinh học."
            )
        else:
            lines.append("Kho Lavitree chưa có thuốc hóa học cho bệnh này. Bạn hỏi lại Lavi sau ít phút hoặc hỏi cán bộ khuyến nông nhé.")

        final_text = "\n".join(lines)
        # Hậu kiểm an toàn bằng post_filter_response
        blocked_chem = [chem for chem in chem_medicines if chem not in filtered_chem]
        final_text = post_filter_response(
            final_text,
            harvest_days_left,
            had_phi_violation,
            blocked_medicines=blocked_chem,
            allowed_medicines=filtered_chem + bio_measures,
            user_query=user_query
        )
        final_text = apply_hitl_tag(rewrite_phi_jargon(final_text))

        elapsed_ms = (time.perf_counter() - start_time) * 1000.0
        return {
            "disease_code": actual_disease_code,
            "final_answer": final_text,
            "citations": citations,
            "guardrail_triggered": HARVEST_BEFORE_PHI_VIOLATION if had_phi_violation else None,
            "is_offline_fallback": True,
            "execution_time_ms": round(elapsed_ms, 2)
        }


# Singleton instances toàn cục
circuit_breaker = CircuitBreaker(failure_threshold=3, recovery_timeout=60.0)
offline_router = OfflineRouter()
