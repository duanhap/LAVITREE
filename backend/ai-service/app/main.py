import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(dotenv_path=BASE_DIR / ".env")
load_dotenv(dotenv_path=BASE_DIR.parent.parent / ".env")

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.api.endpoints.predict import router as predict_router
from app.services.predictor import predictor

app = FastAPI(
    title="Lavitree AI Vision Microservice",
    description="Microservice phân loại 38 lớp bệnh cây (ConvNeXt-Tiny) và sinh nhiệt đồ Grad-CAM",
    version="1.0.0"
)


def parse_cors_origins(raw: str | None) -> list[str]:
    """
    TASK-44: ai-service chỉ được Core gọi server-to-server, trình duyệt không bao giờ gọi trực tiếp.
    Mặc định KHÔNG cho origin nào (danh sách rỗng). Muốn mở cho công cụ dev thì đặt
    AI_CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173". Ký tự "*" bị bỏ qua.
    """
    if not raw:
        return []
    return [o.strip() for o in raw.split(",") if o.strip() and o.strip() != "*"]


CORS_ORIGINS = parse_cors_origins(os.getenv("AI_CORS_ORIGINS"))

if CORS_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=CORS_ORIGINS,
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )

app.include_router(predict_router, prefix="/api/v1", tags=["AI Vision"])

@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "model_loaded": predictor.is_loaded,
        "model_version": predictor.model_version,
        "ood_threshold": predictor.ood_threshold,
        "ood_method": predictor.ood_method,
        "num_classes": predictor.num_classes,
    }

