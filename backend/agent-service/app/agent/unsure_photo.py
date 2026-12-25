"""
Nhớ ảnh vừa gửi mà máy chưa chắc bệnh, để câu hỏi sau không coi bệnh máy đoán là bệnh thật.

Web thật 24/12: ảnh lá nho bị đoán là đốm vòng khoai tây (chưa chắc). Lượt có ảnh Lavi dặn khoan phun, nhưng hỏi tiếp
"thế giờ phun thuốc gì cho khỏi" thì Lavi chỉ luôn cách chữa bệnh khoai tây.
"""
import re
import threading
from collections import OrderedDict
from typing import Optional, Tuple

from app.agent.crop_correction import _crops
from app.agent.disease_mentions import _fold, _norm, describes_symptoms
from app.agent.guardrails import CHEMICAL_PESTICIDES_PHI

_MAX = 5000
_lock = threading.Lock()
_photos: "OrderedDict[Tuple[str, str], str]" = OrderedDict()

ANSWER = (
    "Ảnh bạn vừa gửi Lavi **chưa chắc là bệnh gì**, nên Lavi chưa chỉ cách chữa hay thuốc. Chữa nhầm bệnh vừa tốn tiền vừa hại cây.\n\n"
    "Bạn làm một trong hai cách này nhé:\n"
    "- **Chụp lại** một lá bệnh, gần và đủ sáng, ghi kèm tên cây.\n"
    "- **Nhờ chuyên gia** xem ảnh.\n\n"
    "Nếu bạn đã biết tên bệnh thì nhắn tên cây và tên bệnh, Lavi chỉ cách chữa ngay."
)
NOTE = (
    "- ẢNH GỬI TRƯỚC ĐÓ CHƯA CHẮC BỆNH: các tên bệnh nêu ở lượt có ảnh chỉ là máy đoán. KHÔNG nêu cách chữa hay thuốc của bệnh "
    "máy đoán, KHÔNG tra kho thuốc cho bệnh đó. Câu hỏi chung (tưới, thời tiết, cách pha, ngày cách ly) thì trả lời bình thường, "
    "không gắn với bệnh máy đoán. Hỏi về chính lá đó thì mời chụp lại hoặc nhờ chuyên gia."
)

_CURE = re.compile(r"(?<!\w)(?:tri|thuoc|phun|xit|xu ly|cuu|khoi|lam sao|lam gi)(?!\w)")
# Hỏi chung về cách dùng thuốc, thời tiết, mua bán: không phải xin cách chữa cho lá trong ảnh
_GENERAL = re.compile(
    r"\d|(?<!\w)(?:bao lau|bao gio|khi nao|may gio|mua|nang|lieu|pha|rua|cach ly|hai|thu hoach|an toan|doc|gia|tien|mua o dau|xong|tuoi|bon|vi sao|tai sao|ke hoach|lich)(?!\w)"
)


def remember(conversation_id: str, owner_id: Optional[str], class_code: Optional[str]) -> None:
    """class_code = bệnh máy đoán ở ảnh chưa chắc; None = quên đi (đã có ảnh chắc chắn hoặc người dùng tự nêu bệnh)."""
    key = (conversation_id, owner_id or "")
    with _lock:
        _photos.pop(key, None)
        if class_code:
            _photos[key] = class_code
            while len(_photos) > _MAX:
                _photos.popitem(last=False)


def recall(conversation_id: str, owner_id: Optional[str]) -> Optional[str]:
    with _lock:
        return _photos.get((conversation_id, owner_id or ""))


def asks_cure_only(message: Optional[str]) -> bool:
    """Câu ngắn xin cách chữa cho chính lá vừa gửi ("thế giờ phun thuốc gì"), không nêu cây, bệnh, thuốc hay vết bệnh nào."""
    text = _fold(_norm(message))
    raw = _norm(message)
    # Bỏ dấu thì "chữa" lẫn với "chưa", "gió" lẫn với "giờ": hai chữ này xét theo câu gốc
    cure = _CURE.search(text) or re.search(r"(?<!\w)(?:chữa|chua)(?!\w)", raw)
    if len(text.split()) > 12 or not cure or _GENERAL.search(text) or re.search(r"(?<!\w)gió(?!\w)", raw):
        return False
    if _crops(text) or describes_symptoms(message):
        return False
    return not any(re.search(rf"(?<!\w){re.escape(_fold(_norm(t)))}(?!\w)", text) for t in CHEMICAL_PESTICIDES_PHI)
