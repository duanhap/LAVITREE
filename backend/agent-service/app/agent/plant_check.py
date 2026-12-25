"""
Ý kiến thứ hai về CÂY trong ảnh lá (việc 2b, sau buổi phản biện 24/12: lá cà chua thân gỗ bị đoán là đậu nành khỏe 98,7%).

Gemini chỉ trả lời "cây gì, có thuộc 14 cây không", không nêu bệnh hay thuốc. Core chỉ dùng câu trả lời để hạ kết quả
xuống "chưa chắc chắn". Lỗi hoặc chậm thì trả None, Core giữ kết quả như cũ.
"""
import json
import logging
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from typing import Any, Dict, Optional

from app.agent.gemini_client import gemini_client, upstream_error_code

logger = logging.getLogger("agent.plant_check")

# Google không nhận hạn chờ dưới 10 giây. Core tự bỏ chờ sớm hơn (PlantCheckService).
TIMEOUT_MS = 10_000
# Thử thật 25/12: Google có lúc báo quá tải hoặc chậm bất thường. Quá mức này hoặc lỗi thì gọi thêm một lượt.
SECOND_CALL_AFTER_SECONDS = 3.5
_pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="plant-check")
MAX_IMAGE_BYTES = 10 * 1024 * 1024
IMAGE_TYPES = ("image/jpeg", "image/png", "image/webp")

# Mã cây trùng phần trước "___" của mã lớp (PlantHints ở Core)
PLANTS: Dict[str, str] = {
    "Tomato": "tomato", "Potato": "potato", "Corn_(maize)": "corn / maize", "Pepper,_bell": "bell pepper",
    "Grape": "grape", "Apple": "apple", "Orange": "orange / citrus", "Strawberry": "strawberry",
    "Soybean": "soybean", "Squash": "squash / pumpkin", "Peach": "peach", "Cherry_(including_sour)": "cherry",
    "Blueberry": "blueberry", "Raspberry": "raspberry",
}
OTHER, NOT_PLANT, UNSURE = "other", "not_plant", "unsure"
CHOICES = [*PLANTS, OTHER, NOT_PLANT, UNSURE]

# Đúng câu lệnh đã đo ngày 25/12 (189 ảnh cây đã biết và ngoài phạm vi, 60 ảnh cây lạ). Đổi câu lệnh thì phải đo lại.
PROMPT = (
    "You identify which plant is in a photo sent by a farmer in Vietnam. Look only at leaf shape, margin, veins, "
    "arrangement and stems. Leaves may be diseased. Do not name any disease.\n"
    "Supported plants: " + "; ".join(f"{key} = {name}" for key, name in PLANTS.items()) + ".\n"
    "First list the most likely plant species, supported or not. Then answer:\n"
    '- choice: the code of the supported plant if it is that plant; "other" if it is a plant that is not in the list '
    '(for example rice, coffee, mango); "not_plant" if there is no plant leaf; "unsure" if you cannot tell.\n'
    "- confidence: 0 to 1, how sure you are of choice."
)
SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "plant": {"type": "STRING"},
        "choice": {"type": "STRING", "enum": CHOICES},
        "confidence": {"type": "NUMBER"},
    },
    "required": ["plant", "choice", "confidence"],
    "property_ordering": ["plant", "choice", "confidence"],
}


def check_plant(image: bytes, mime_type: str, client: Any = None) -> Optional[Dict[str, Any]]:
    """{"choice", "confidence"} hoặc None khi Gemini không trả lời được. Tối đa hai lượt gọi, lấy câu trả lời đến trước."""
    client = client or gemini_client
    if not client.is_available():
        return None
    first = _pool.submit(_ask, client, image, mime_type)
    done, _ = wait([first], timeout=SECOND_CALL_AFTER_SECONDS)
    if done and first.result():
        return first.result()
    pending = {_pool.submit(_ask, client, image, mime_type)} | ({first} - done)
    while pending:
        done, pending = wait(pending, return_when=FIRST_COMPLETED)
        for call in done:
            if call.result():
                return call.result()
    return None


def _ask(client: Any, image: bytes, mime_type: str) -> Optional[Dict[str, Any]]:
    try:
        from google.genai import types

        response = client._client.models.generate_content(
            model=client.model_name,
            contents=[types.Part.from_bytes(data=image, mime_type=mime_type), PROMPT],
            config=types.GenerateContentConfig(
                temperature=0,
                response_mime_type="application/json",
                response_schema=SCHEMA,
                http_options=types.HttpOptions(timeout=TIMEOUT_MS),
            ),
        )
        data = json.loads(response.text)
        if data["choice"] not in CHOICES:
            raise ValueError("choice ngoài danh sách")
        return {"choice": data["choice"], "confidence": min(1.0, max(0.0, float(data["confidence"])))}
    except Exception as exc:
        # Không ghi nội dung lỗi: có thể kèm dữ liệu ảnh
        logger.warning("[PlantCheck] không có câu trả lời: %s (%s)", upstream_error_code(exc), type(exc).__name__)
        return None
