import json
import os
import logging
from typing import Optional, Dict, Any, Tuple
from PIL import Image
import numpy as np
import cv2
import torch

from pathlib import Path
from dotenv import load_dotenv

from .class_mapping import class_mapping_service

# Nạp cấu hình từ .env (ưu tiên backend/ai-service/.env hoặc root repo .env)
BASE_AI_DIR = Path(__file__).resolve().parent.parent.parent
load_dotenv(dotenv_path=BASE_AI_DIR / ".env")
load_dotenv(dotenv_path=BASE_AI_DIR.parent.parent / ".env")

logger = logging.getLogger(__name__)

LEAF_GATE_PATH = Path(__file__).resolve().parent.parent / "models" / "leaf_gate.json"

# TASK-58: dưới ngưỡng này là "chưa chắc chắn". Chọn trên PlantDoc val cho model mới (docs/evidence/task-58, mục 5.2).
# Phải khớp VisionStatsService.UncertaintyThreshold ở Core API.
UNCERTAINTY_THRESHOLD = 0.90

# TASK-58: ảnh gần như một màu (tường, vải, che ống kính) không có chi tiết để bộ phân loại lá quyết định.
# Ảnh lá thật trên tập val có độ lệch chuẩn mức xám từ 10 trở lên (docs/evidence/task-58, mục 5.7).
MIN_CONTRAST = 5.0


def is_flat_image(image: Image.Image) -> bool:
    return float(np.asarray(image.convert("L").resize((224, 224))).std()) < MIN_CONTRAST


def calculate_vegetation_ratio(image: Image.Image) -> float:
    """
    Tầng 1 (Tín hiệu sơ bộ - Heuristic Vegetation Pre-check):
    Kiểm tra tỷ lệ pixel màu thực vật qua không gian màu HSV và chỉ số ExG (2G - R - B).
    Mục đích: Loại bỏ nhanh các ảnh không có thực vật (màn hình đen, mặt bàn, tờ giấy, ảnh tối).
    LƯU Ý: Không dùng để khẳng định ảnh có lá hay không (vì lá vàng, lá cháy nâu vẫn là lá hợp lệ).
    """
    try:
        rgb_image = image.convert("RGB")
        img_np = np.array(rgb_image)
        h, w = img_np.shape[:2]
        total_pixels = h * w
        if total_pixels == 0:
            return 0.0

        # 1. Chuyển sang không gian HSV: Hue dải xanh lá (OpenCV Hue 25-100 tương đương 50-200 độ)
        hsv = cv2.cvtColor(img_np, cv2.COLOR_RGB2HSV)
        lower_green = np.array([25, 30, 30], dtype=np.uint8)
        upper_green = np.array([100, 255, 255], dtype=np.uint8)
        mask_hsv = cv2.inRange(hsv, lower_green, upper_green)

        # 2. Chỉ số thực vật Excess Green Index: ExG = 2*G - R - B
        img_float = img_np.astype(np.float32)
        r = img_float[:, :, 0]
        g = img_float[:, :, 1]
        b = img_float[:, :, 2]
        exg = 2.0 * g - r - b
        mask_exg = (exg > 10.0) & (g > 35.0)

        # Kết hợp cả 2 tín hiệu (Logical OR)
        combined_mask = (mask_hsv > 0) | mask_exg
        vegetation_pixels = np.count_nonzero(combined_mask)

        return float(vegetation_pixels) / float(total_pixels)
    except Exception as e:
        logger.warning("Lỗi tính toán vegetation_ratio: %s", e)
        return 0.0


def calculate_energy_score(logits: torch.Tensor, temperature: float = 1.0) -> float:
    """
    Tầng 2 (Lõi OOD - Energy-based OOD Score trên Logits):
    Tính điểm Energy Score S_energy(x) = T * log(sum(exp(f_i(x) / T)))
    theo nghiên cứu của Liu et al. (NeurIPS 2020).
    Mẫu thuộc phân phối (In-Distribution) có Energy cao, mẫu ngoại lai (OOD) có Energy thấp.
    """
    if logits.dim() == 1:
        logits = logits.unsqueeze(0)
    
    # torch.logsumexp tương đương log(sum(exp(logits / T)))
    energy = temperature * torch.logsumexp(logits / temperature, dim=-1)
    return float(energy[0].item())


class LeafGate:
    """
    TASK-13: bộ phân loại tuyến tính "lá / không phải lá" trên vector đặc trưng (sau avgpool) của chính model đang dùng.
    Thay Energy Score làm tiêu chí từ chối vì Energy không tách được lá ngoài vườn với ảnh không phải lá
    (AUROC 0,576; xem docs/evidence/task-13/README.md). Sinh file bằng scripts/ood/compare_methods.py --save-gate.
    """

    def __init__(self, path: Path = LEAF_GATE_PATH):
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        self.version: str = data["version"]
        self.model_sha256: str = data["model_sha256"]
        self.threshold = float(data["threshold"])
        self.bias = float(data["bias"])
        self.weights = torch.tensor(data["weights"], dtype=torch.float32)

    def score(self, features: torch.Tensor) -> float:
        """Điểm càng cao càng giống lá. features: vector sau avgpool, chưa chuẩn hóa."""
        f = features.detach().flatten().float().cpu()
        return float(torch.dot(f / f.norm().clamp_min(1e-12), self.weights)) + self.bias


class OODFilter:
    def __init__(self, temperature: float = 1.0):
        self.temperature = temperature
        self.energy_threshold: Optional[float] = None
        self.leaf_gate: Optional[LeafGate] = None
        self._load_threshold()

    def enable_leaf_gate(self, model_sha256: str, path: Path = LEAF_GATE_PATH) -> None:
        """
        Bật bộ phân loại lá cho đúng model đã dùng để học nó. OOD_METHOD=energy để quay về Energy Score.
        Thiếu file, file hỏng hoặc model đã đổi: ghi log ERROR và dùng Energy Score, không làm sập dịch vụ.
        """
        self.leaf_gate = None
        method = (os.getenv("OOD_METHOD") or "leaf_gate").strip().lower()
        if method == "energy":
            logger.warning("OOD_METHOD=energy: lọc ảnh bằng Energy Score, không dùng bộ phân loại lá.")
            return
        if method != "leaf_gate":
            logger.warning("OOD_METHOD='%s' không hợp lệ, dùng leaf_gate.", method)
        try:
            gate = LeafGate(path)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            logger.error("Không nạp được bộ phân loại lá, quay về Energy Score: %s", exc)
            return
        if gate.model_sha256 != model_sha256:
            logger.error("Bộ phân loại lá %s không khớp model đang chạy (model đã đổi?). Quay về Energy Score; "
                         "cần chạy lại scripts/ood để học lại.", gate.version)
            return
        self.leaf_gate = gate
        logger.info("OODFilter dùng bộ phân loại lá %s, ngưỡng %.4f", gate.version, gate.threshold)

    @property
    def method(self) -> str:
        """Tiêu chí đang quyết định is_ood: leaf_gate | energy | off (OOD_ENERGY_THRESHOLD=off tắt toàn bộ bộ lọc)."""
        if self.energy_threshold is None:
            return "off"
        return "leaf_gate" if self.leaf_gate is not None else "energy"

    @property
    def active_threshold(self) -> Optional[float]:
        return {"off": None, "energy": self.energy_threshold,
                "leaf_gate": self.leaf_gate.threshold if self.leaf_gate else None}[self.method]

    def _load_threshold(self) -> None:
        """
        Nạp ngưỡng từ biến môi trường OOD_ENERGY_THRESHOLD.
        Nếu chưa cấu hình: Tắt kiểm tra Energy (is_ood = false) và ghi log cảnh báo.
        Không đặt ngưỡng cứng trong code.
        """
        env_val = os.getenv("OOD_ENERGY_THRESHOLD")
        if env_val is not None and env_val.strip() != "":
            val_clean = env_val.strip().lower()
            if val_clean in ("none", "off", "disabled"):
                logger.warning("OODFilter đã được tắt thủ công qua OOD_ENERGY_THRESHOLD=%s.", env_val)
                self.energy_threshold = None
            else:
                try:
                    self.energy_threshold = float(env_val.strip())
                    logger.info(
                        "OODFilter đã kích hoạt Energy-based Score với ngưỡng tau = %.4f (T = %.1f)",
                        self.energy_threshold,
                        self.temperature,
                    )
                except ValueError:
                    logger.warning(
                        "Giá trị OOD_ENERGY_THRESHOLD='%s' không hợp lệ. Sử dụng ngưỡng an toàn mặc định -2.5.",
                        env_val,
                    )
                    self.energy_threshold = -2.5
        else:
            # Fallback an toàn cho EC2 / local nếu chưa kịp cập nhật biến môi trường
            self.energy_threshold = -2.5
            logger.info(
                "Biến môi trường OOD_ENERGY_THRESHOLD chưa được cấu hình. "
                "Tự động áp dụng ngưỡng an toàn mặc định tau = -2.5 (T = %.1f).",
                self.temperature,
            )

    def evaluate(
        self,
        logits: torch.Tensor,
        pil_image: Image.Image,
        confidence: float,
        top1_class_code: Optional[str] = None,
        features: Optional[torch.Tensor] = None
    ) -> Dict[str, Any]:
        """
        Đánh giá OOD và Softmax Uncertainty theo Decision Fusion Policy:
        1. Nếu is_ood = true: Từ chối chẩn đoán.
           - Mặc định: điểm bộ phân loại lá < ngưỡng (TASK-13), hoặc ảnh gần như một màu (TASK-58). Energy Score chỉ còn để giám sát.
           - Không có bộ phân loại lá hoặc không truyền features: Energy Score < tau.
        2. Nếu is_ood = false nhưng vegetation_ratio < 5% và confidence < 0.90: Cảnh báo tỷ lệ lá thấp.
        3. Nếu is_ood = false, confidence < 0.90 và vegetation_ratio >= 5%: Cảnh báo bất định mô hình.
        4. Nếu is_ood = false và confidence >= 0.90: Chấp thuận dự đoán, sinh cảnh báo dễ nhầm / mẹo chụp.
        """
        energy_score = calculate_energy_score(logits, temperature=self.temperature)
        vegetation_ratio = calculate_vegetation_ratio(pil_image)

        # 1. Xác định cờ is_ood
        leaf_score = self.leaf_gate.score(features) if self.leaf_gate is not None and features is not None else None
        if self.energy_threshold is None:
            is_ood = False
        elif leaf_score is not None:
            is_ood = leaf_score < self.leaf_gate.threshold or is_flat_image(pil_image)
        else:
            is_ood = bool(energy_score < self.energy_threshold)

        # Lấy thông tin lớp Top-1 nếu có
        top1_info = class_mapping_service.get_class_info(top1_class_code) if top1_class_code else None
        confusion_group = top1_info.get("confusion_group") if top1_info else None
        capture_tip = top1_info.get("capture_tip") if top1_info else None

        # 2. Decision Fusion Policy
        if is_ood:
            # Trường hợp 1: OOD (Vật thể ngoại lai)
            return {
                "is_ood": True,
                "is_uncertain": False,
                "confusion_group": None,
                "warning_message": "Ảnh này không giống lá của các cây Lavi nhận biết được. Bạn chụp lại một lá cây rõ nét, cách 15–20 cm nhé.",
                "energy_score": energy_score,
                "vegetation_ratio": vegetation_ratio,
                "leaf_score": leaf_score,
            }

        # Xác định độ bất định của Softmax (confidence < UNCERTAINTY_THRESHOLD)
        is_uncertain = bool(confidence < UNCERTAINTY_THRESHOLD)

        if is_uncertain and vegetation_ratio < 0.05:
            # Trường hợp 2: Tỷ lệ lá thấp và confidence < 0.90
            warning_message = "Ảnh có tỷ lệ lá thấp và độ tin cậy chưa tối ưu, vui lòng căn chỉnh lá vào đúng khung ngắm."
        elif is_uncertain and vegetation_ratio >= 0.05:
            # Trường hợp 3: Ảnh lá thật nhưng mô hình phân vân
            base_msg = "Mô hình chưa hoàn toàn chắc chắn về loại bệnh này. Khuyến nghị chụp lại cận cảnh vết bệnh dưới đủ ánh sáng."
            warning_message = f"{base_msg} {capture_tip}" if capture_tip else base_msg
        else:
            # Trường hợp 4: Chấp thuận dự đoán (confidence >= UNCERTAINTY_THRESHOLD)
            if confusion_group and top1_class_code:
                warning_message = class_mapping_service.format_confusion_warning(top1_class_code, capture_tip)
            else:
                warning_message = capture_tip

        return {
            "is_ood": False,
            "is_uncertain": is_uncertain,
            "confusion_group": confusion_group,
            "warning_message": warning_message,
            "energy_score": energy_score,
            "vegetation_ratio": vegetation_ratio,
            "leaf_score": leaf_score,
        }


# Singleton instance
ood_filter = OODFilter()
