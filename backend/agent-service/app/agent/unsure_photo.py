"""
Nhớ ảnh vừa gửi mà máy chưa chắc bệnh, để câu hỏi sau không coi bệnh máy đoán là bệnh thật.

Web thật 24/12: ảnh lá nho bị đoán là đốm vòng khoai tây (chưa chắc). Lượt có ảnh Lavi dặn khoan phun, nhưng hỏi tiếp
"thế giờ phun thuốc gì cho khỏi" thì Lavi chỉ luôn cách chữa bệnh khoai tây.
"""
import re
import threading
from collections import OrderedDict
from typing import Dict, Optional, Tuple

from app.agent.crop_correction import _crops
from app.agent.disease_mentions import _fold, _norm, describes_symptoms
from app.agent.guardrails import CHEMICAL_PESTICIDES_PHI
from app.agent.plan_autoattach import _PLANT_PREFIX_NAMES, _own_plant_in_message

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


# Bệnh của các cây disease_from_text chưa biết (chỉ có cà chua, khoai tây, ngô, ớt). Tên theo danh mục web và cách gọi thường gặp
_OTHER_NAMES: Dict[str, Tuple[str, ...]] = {
    "Grape___Black_rot": ("thối đen",),
    "Grape___Esca_(Black_Measles)": ("sởi đen", "esca"),
    "Grape___Leaf_blight_(Isariopsis_Leaf_Spot)": ("cháy lá", "isariopsis"),
    "Apple___Apple_scab": ("vảy táo", "ghẻ", "đốm vảy"),
    "Apple___Black_rot": ("thối đen",),
    "Apple___Cedar_apple_rust": ("gỉ sắt", "rỉ sắt"),
    "Peach___Bacterial_spot": ("đốm vi khuẩn",),
    "Cherry_(including_sour)___Powdery_mildew": ("phấn trắng",),
    "Squash___Powdery_mildew": ("phấn trắng",),
    "Strawberry___Leaf_scorch": ("cháy lá",),
    "Orange___Haunglongbing_(Citrus_greening)": ("vàng lá gân xanh", "greening"),
}


def named_by_user(message: Optional[str]) -> Optional[str]:
    """
    Mã bệnh khi người dùng nêu cả tên cây lẫn tên bệnh ("nho bị thối đen"); None khi hỏi "có phải ... không", phủ định
    hoặc nêu nhiều bệnh. Web thật 25/12: không nhận ra tên này nên câu sau Lavi vẫn nói ảnh chưa chắc bệnh.
    """
    raw = _norm(message)
    text = _fold(raw)
    found = set()
    for code, names in _OTHER_NAMES.items():
        if not _own_plant_in_message(_PLANT_PREFIX_NAMES[code.split("___", 1)[0]], raw):
            continue
        for name in names:
            hit = re.search(rf"(?<!\w){re.escape(_fold(name))}(?!\w)", text)
            if hit and not re.search(r"(?<!\w)phai(?!\w)|(?:khong|chang) bi\s*$", text[:hit.start()]):
                found.add(code)
    return found.pop() if len(found) == 1 else None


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
