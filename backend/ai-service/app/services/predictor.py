import json
import io
import os
import hashlib
import time
import logging
import threading
from pathlib import Path
from typing import Dict, Any, List, Optional, Union

import torch
import torch.nn.functional as F
from torchvision import models, transforms
from PIL import Image

from .gradcam import GradCAM, overlay_gradcam
from .class_mapping import class_mapping_service
from .ood_filter import ood_filter

logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent.parent
MODEL_PATH = BASE_DIR / "models" / "best_plant_model.pt"
CLASS_INDICES_PATH = BASE_DIR / "models" / "class_indices.json"

def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()




def compute_model_version(model_path: Path = MODEL_PATH) -> str:
    """
    TASK-44: Phiên bản model để giám sát/so sánh sau này.
    - Ưu tiên biến môi trường MODEL_VERSION (nếu có và không rỗng).
    - Nếu không: "sha256:" + 12 ký tự đầu SHA-256 của file trọng số.
    Chỉ gọi MỘT lần lúc nạp model (đọc file theo khối 1MB).
    """
    env_val = (os.getenv("MODEL_VERSION") or "").strip()
    if env_val:
        return env_val[:64]
    try:
        return "sha256:" + file_sha256(model_path)[:12]
    except OSError as exc:
        logger.warning("Không tính được hash model: %s", exc)
        return "unknown"


def build_network(state: Dict[str, torch.Tensor], num_classes: int):
    """
    TASK-58: nhận kiến trúc từ tên tham số trong file trọng số, nên quay lại model cũ chỉ cần đổi file.
    Trả về (model, tầng dùng cho Grad-CAM, tên kiến trúc). File có thể lưu float16, khi nạp được đổi về float32.
    """
    if "classifier.2.weight" in state:
        model = models.convnext_tiny()
        model.classifier[2] = torch.nn.Linear(model.classifier[2].in_features, num_classes)
        cam_layer, name = model.features[-1][-1], "ConvNeXt-Tiny"
    else:
        model = models.resnet18()
        model.fc = torch.nn.Linear(model.fc.in_features, num_classes)
        cam_layer, name = model.layer4[-1], "ResNet-18"
    model.load_state_dict(state)
    return model, cam_layer, name


class PlantPredictor:
    def __init__(self):
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.model = None
        self.idx_to_class: Dict[str, str] = {}
        self.num_classes = 0
        self.model_version: str = "unknown"
        self._lock = threading.Lock()
        self._load_class_mapping()
        self._load_model()
        self._setup_transforms()
        if self.model is not None:
            self.grad_cam = GradCAM(self.model, self._cam_layer)
        else:
            self.grad_cam = None

    def _load_class_mapping(self):
        with open(CLASS_INDICES_PATH, "r", encoding="utf-8") as f:
            self.idx_to_class = json.load(f)
        self.num_classes = len(self.idx_to_class)
        logger.info("Đã nạp ánh xạ %d chỉ số lớp từ %s", self.num_classes, CLASS_INDICES_PATH.name)

    def _load_model(self):
        state = torch.load(MODEL_PATH, map_location=self.device, weights_only=True)
        self.model, self._cam_layer, self.architecture = build_network(state, self.num_classes)
        self.model.to(self.device)
        self.model.eval()
        self.model_version = compute_model_version(MODEL_PATH)
        # TASK-13: giữ lại vector đặc trưng sau avgpool của lượt forward hiện tại cho bộ phân loại lá (không chạy thêm model)
        self._features: Optional[torch.Tensor] = None
        self.model.avgpool.register_forward_hook(self._keep_features)
        ood_filter.enable_leaf_gate(file_sha256(MODEL_PATH))
        logger.info("Đã nạp thành công mô hình %s từ %s lên thiết bị %s", self.architecture, MODEL_PATH.name, self.device)

    def _keep_features(self, _module, _inputs, output):
        self._features = output.detach()

    def _setup_transforms(self):
        self.transform = transforms.Compose([
            transforms.Resize((224, 224)),
            transforms.ToTensor(),
            transforms.Normalize(
                mean=[0.485, 0.456, 0.406],
                std=[0.229, 0.224, 0.225]
            ),
        ])

    @property
    def is_loaded(self) -> bool:
        return self.model is not None

    @property
    def ood_threshold(self) -> Optional[float]:
        return ood_filter.active_threshold

    @property
    def ood_method(self) -> str:
        return ood_filter.method

    def _monitoring_fields(self, ood_eval: Dict[str, Any]) -> Dict[str, Any]:
        """TASK-44: metadata giám sát, dùng lại giá trị OODFilter đã tính (không tính lại)."""
        energy = ood_eval.get("energy_score")
        veg = ood_eval.get("vegetation_ratio")
        leaf = ood_eval.get("leaf_score")
        return {
            "energy_score": round(float(energy), 4) if energy is not None else None,
            "vegetation_ratio": round(float(veg), 4) if veg is not None else None,
            "model_version": self.model_version,
            "ood_threshold": self.ood_threshold,
            "ood_method": self.ood_method,
            "leaf_score": round(float(leaf), 4) if leaf is not None else None,
        }

    @property
    def plant_keys(self) -> List[str]:
        """Tên cây theo mã lớp, phần trước "___" (vd "Grape", "Corn_(maize)")."""
        return sorted({c.split("___")[0] for c in self.idx_to_class.values()})

    def _plant_mask(self, plant: Optional[str]) -> Optional[torch.Tensor]:
        """True ở các lớp thuộc cây người dùng chọn; None khi không chọn."""
        if not plant:
            return None
        mask = torch.zeros(self.num_classes, dtype=torch.bool, device=self.device)
        for i in range(self.num_classes):
            if self.idx_to_class.get(str(i), "").split("___")[0] == plant:
                mask[i] = True
        if not bool(mask.any()):
            raise ValueError(f"Cây không hợp lệ: {plant}")
        return mask

    def predict(
        self,
        image_input: Union[bytes, Image.Image],
        include_heatmap: bool = True,
        plant: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Thực hiện chẩn đoán ảnh bệnh cây trồng:
        1. Tiền xử lý ảnh (Resize 224x224, Normalize ImageNet).
        2. Tối ưu Single-Pass Inference:
           - Khi include_heatmap = True: Chạy forward pass duy nhất, dùng luôn output tensor
             để tính đạo hàm cho Grad-CAM (giảm ~45% CPU).
           - Khi include_heatmap = False: Chạy no_grad hoàn toàn.
        3. Đồng bộ hóa an toàn luồng với self._lock chống xung đột gradient.
        4. Đánh giá ngoại lai (OOD) và độ bất định qua OODFilter (Decision Fusion Policy).
        5. Ánh xạ danh mục tiếng Việt, mẹo chụp và nhóm lớp dễ nhầm từ ClassMappingService.
        6. Trả về cấu trúc JSON đúng 100% theo docs/architecture/api-contracts.md Mục 2.1.
        """
        start_time = time.perf_counter()

        if isinstance(image_input, bytes):
            image = Image.open(io.BytesIO(image_input)).convert("RGB")
        elif isinstance(image_input, Image.Image):
            image = image_input.convert("RGB")
        else:
            raise ValueError("image_input bắt buộc phải là bytes hoặc PIL.Image.Image")

        tensor = self.transform(image).unsqueeze(0).to(self.device)
        # UAT 22/12: người dùng nói trước cây gì thì chỉ xét các bệnh của cây đó (đo trên PlantDoc val: đúng 75,2% → 85,3%).
        # Model không đổi; Energy và bộ lọc lá vẫn dùng logits gốc.
        plant_mask = self._plant_mask(plant)

        with self._lock:
            # 1. Forward Pass (Single-pass inference)
            if include_heatmap and self.grad_cam is not None:
                with torch.enable_grad():
                    self.model.zero_grad()
                    outputs = self.model(tensor)  # Shape: (1, 38)
                    logits_1d = outputs[0]
                    probabilities = self._probabilities(outputs, plant_mask).detach()
            else:
                with torch.no_grad():
                    outputs = self.model(tensor)
                    logits_1d = outputs[0]
                    probabilities = self._probabilities(outputs, plant_mask)

            # Cây máy tự nhận (không che), để trang kết quả báo khi khác cây người dùng chọn
            auto_class_code = self.idx_to_class.get(str(int(torch.argmax(outputs[0]).item())), "Unknown")
            plant_scores = self._plant_scores(outputs) if plant_mask is not None else []
            k = min(3, int(plant_mask.sum().item()) if plant_mask is not None else self.num_classes)
            top_prob, top_idx = torch.topk(probabilities, k=k)
            predicted_idx = top_idx[0].item()
            confidence = float(top_prob[0].item())
            top1_class_code = self.idx_to_class.get(str(predicted_idx), "Unknown")

            # 2. Đánh giá OOD & Decision Fusion Policy
            ood_eval = ood_filter.evaluate(
                logits=logits_1d.detach(),
                pil_image=image,
                confidence=confidence,
                top1_class_code=top1_class_code,
                features=self._features
            )

            inference_time_ms = int(round((time.perf_counter() - start_time) * 1000))

            # 3. Xử lý trường hợp ngoại lai OOD (is_ood = true)
            if ood_eval["is_ood"]:
                self.model.zero_grad()
                return {
                    "success": True,
                    "top1": None,
                    "top3": [],
                    "is_ood": True,
                    "is_uncertain": False,
                    "warning_message": ood_eval["warning_message"],
                    "gradcam_base64": None,
                    "inference_time_ms": inference_time_ms,
                    **self._monitoring_fields(ood_eval),
                }

            # 4. Tạo Heatmap Grad-CAM từ chính tensor outputs (Single-pass, không gọi lại model)
            gradcam_base64 = None
            if include_heatmap and self.grad_cam is not None:
                try:
                    score = outputs[0, predicted_idx]
                    cam = self.grad_cam.generate_heatmap_from_score(score)
                    gradcam_base64 = overlay_gradcam(image, cam, alpha=0.45)
                except Exception as e:
                    logger.warning("Không thể sinh Grad-CAM heatmap: %s", e)
                    self.model.zero_grad()
                    gradcam_base64 = None

        # 5. Xử lý thông tin In-Distribution
        top1_info = class_mapping_service.get_class_info(top1_class_code) or {}
        top1 = {
            "class_code": top1_class_code,
            "plant_name": top1_info.get("plant_name", ""),
            "disease_name": top1_info.get("disease_name", ""),
            "confidence": round(confidence, 6),
            "confusion_group": ood_eval["confusion_group"],
        }

        top3 = [
            {
                "class_code": self.idx_to_class.get(str(idx.item()), "Unknown"),
                "confidence": round(float(prob.item()), 6),
            }
            for prob, idx in zip(top_prob, top_idx)
        ]

        inference_time_ms = int(round((time.perf_counter() - start_time) * 1000))

        return {
            "success": True,
            "top1": top1,
            "top3": top3,
            "is_ood": False,
            "is_uncertain": ood_eval["is_uncertain"],
            "warning_message": ood_eval["warning_message"],
            "gradcam_base64": gradcam_base64,
            "inference_time_ms": inference_time_ms,
            "plant_hint": plant,
            "auto_class_code": auto_class_code,
            "auto_plant_name": (class_mapping_service.get_class_info(auto_class_code) or {}).get("plant_name", ""),
            "plant_scores": plant_scores,
            **self._monitoring_fields(ood_eval),
        }

    def _plant_scores(self, outputs: torch.Tensor) -> List[Dict[str, Any]]:
        """
        Ba cây máy thấy giống nhất khi KHÔNG bị giới hạn theo cây người dùng chọn: cộng xác suất các lớp cùng cây.
        Dùng để nói "máy phân vân giữa cây nào", vì % trong một cây luôn cộng lại thành 100 dù ảnh là cây khác.
        """
        probs = self._probabilities(outputs, None).detach().tolist()
        totals: Dict[str, float] = {}
        for i, p in enumerate(probs):
            key = self.idx_to_class.get(str(i), "Unknown").split("___")[0]
            totals[key] = totals.get(key, 0.0) + p
        top = sorted(totals.items(), key=lambda kv: kv[1], reverse=True)[:3]
        return [{"plant": key, "confidence": round(value, 6)} for key, value in top]

    @staticmethod
    def _probabilities(outputs: torch.Tensor, plant_mask: Optional[torch.Tensor]) -> torch.Tensor:
        """Softmax trên 38 lớp, hoặc chỉ trên các lớp của cây đã chọn (lớp khác = 0)."""
        logits = outputs[0]
        if plant_mask is not None:
            logits = logits.masked_fill(~plant_mask, float("-inf"))
        return F.softmax(logits, dim=0)


# Global singleton predictor instance
predictor = PlantPredictor()
