"""
Bốn câu hỏi gợi ý dưới mỗi câu trả lời của Lavi, viết như lời nông dân nói.

Chọn bằng mẫu từ những gì lượt này đã biết (cây, bệnh, địa điểm, ngày hái, công cụ đã gọi, sản phẩm đang hiện,
kế hoạch), không gọi thêm mô hình. Nguyên tắc:
- Luôn đúng 4 câu, không trùng, mỗi câu tối đa MAX_CHARS ký tự.
- Không hỏi lại điều người dùng vừa hỏi; câu đã gợi ý hoặc đã hỏi trong phiên thì xếp xuống cuối.
- Thiếu cây / ngày hái / địa điểm thì không bịa, dùng câu không cần thông tin đó.
- Không bao giờ có liều hay tên thuốc. Chưa rõ ngày hái hoặc sắp hái thì không gợi ý phun thuốc hóa học.
- Khách chưa đăng nhập không được gợi ý về kế hoạch và lịch sử khám lá.
"""

from __future__ import annotations

import re
import threading
import unicodedata
from collections import OrderedDict
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple

from app.agent.disease_mentions import disease_from_text, mentioned_suffixes
from app.agent.guardrails import _DOSE_PATTERN, UNVERIFIED_PHI_DAYS, _contains_term, build_filter_terms
from app.agent.plan_autoattach import fold_text
from app.agent.trace_explain import _PLANT_BY_PREFIX, disease_label, plant_label

COUNT = 4
MAX_CHARS = 60

Question = Tuple[str, str]  # (chủ đề, câu hỏi)


def _strip_accents(text: str) -> str:
    t = unicodedata.normalize("NFD", text)
    return "".join(c for c in t if unicodedata.category(c) != "Mn").replace("đ", "d")


# Chủ đề người dùng đang hỏi. So trên câu có dấu ("mưa" khác "mua", "mùa"); câu gõ không dấu thì so mẫu bỏ dấu.
_TOPIC_PATTERNS: Dict[str, str] = {
    "weather": r"\bmưa\b|thời tiết|dự báo|trời nắng",
    "after_rain": r"(?:sau|tạnh|hết) (?:khi )?mưa|mưa xong",
    "spread": r"\blây\b|lan sang|lan rộng",
    "bio": r"không (?:cần )?(?:dùng |phun )?thuốc|sinh học|hữu cơ|không hóa chất",
    "cause": r"vì sao|tại sao|nguyên nhân|do đâu|do nấm",
    "recog": r"dấu hiệu|nhận biết|triệu chứng|bệnh gì|phân biệt",
    "leaves": r"cắt (?:bỏ|lá|tỉa)|tỉa (?:lá|cành)",
    "prevent": r"\bphòng\b|ngừa",
    "harvest": r"sắp (?:hái|thu hoạch)|cách ly|ngưng phun|ngừng phun|(?:mới|thì) (?:được )?(?:hái|thu hoạch)|kịp",
    "water": r"\btưới\b",
    "common": r"hay bị|bệnh (?:nào )?thường gặp",
    "plan": r"kế hoạch",
    "history": r"lịch sử|lần khám|khám lá",
    "banned_check": r"(?:bị|chất|thuốc) cấm",
    "banned_dispose": r"(?:bị|chất|thuốc) cấm",
}
_TOPICS = {k: (re.compile(p), re.compile(_strip_accents(p))) for k, p in _TOPIC_PATTERNS.items()}

_GREETING = re.compile(
    r"^(?:xin )?(?:chao|hello|hi|alo|cam on|thank|thanks|ok|oke|tam biet|bye|da|vang|uh|u)(?!\w)"
)
# Từ nhà nông. Câu không dấu chỉ so các từ không trùng nghĩa khác ("la" có thể là "là", "hai" là số hai…).
_FARM_ACCENTED = re.compile(
    r"(?<!\w)(?:cây|lá|quả|rễ|thân|vườn|ruộng|luống|bệnh|nấm|sâu|rầy|rệp|thuốc|phun|hái|thu hoạch|tưới|bón|phân|đất|"
    r"giống|trồng|mưa|thời tiết|cách ly|kế hoạch|chế phẩm|nông|đốm|héo|thối|vàng lá|mùa vụ|vụ)(?!\w)"
)
_FARM_BARE = re.compile(
    r"(?<!\w)(?:cay|vuon|ruong|luong rau|benh|thuoc|phun|thu hoach|tuoi|thoi tiet|cach ly|ke hoach|che pham|dom la|"
    r"vang la|nam la)(?!\w)"
)
# Cây ngoài 14 cây của mô hình: sổ tay không có, nên không gán bệnh / cây đang nhớ của phiên cho câu này
_OTHER_PLANTS = re.compile(
    r"(?<!\w)(?:lúa|cà phê|dưa (?:leo|chuột|hấu|lưới)|xoài|sầu riêng|hồ tiêu|chuối|mít|bưởi|chanh|vải|nhãn|ổi|"
    r"thanh long|rau muống|cải|hành|tỏi|lạc|sắn|mía|chè|hoa hồng)(?!\w)"
)

_GENERAL: Sequence[Question] = (
    # Câu đầu là ví dụ riêng cho cà chua (xem build_follow_ups)
    ("recog", "Lá cà chua có đốm nâu, viền vàng là bệnh gì?"),
    ("harvest", "Trước khi hái bao lâu thì phải ngưng phun thuốc?"),
    ("prevent", "Làm sao để vườn ít bị nấm bệnh?"),
    ("bio", "Có cách nào trị nấm lá mà không dùng thuốc hóa học?"),
    ("water", "Tưới nước thế nào để lá ít bị bệnh?"),
    ("leaves", "Lá bị bệnh có nên cắt bỏ không?"),
    ("spread", "Làm sao để bệnh không lây sang cây khác?"),
    ("cause", "Vì sao trời ẩm thì cây hay bị nấm?"),
)


def asked_topics(text: Optional[str]) -> Set[str]:
    low = unicodedata.normalize("NFC", text or "").lower()
    plain = low.isascii()
    return {name for name, (accented, bare) in _TOPICS.items() if (bare if plain else accented).search(low)}


def _mentioned_plant_prefixes(text: str) -> Set[str]:
    low = unicodedata.normalize("NFC", text).lower()
    found = set()
    for prefix, name in _PLANT_BY_PREFIX.items():
        if len(name) < 4 and name != "ngô":
            continue  # "cam", "nho", "bí", "táo", "đào" trùng chữ thường gặp (da cam, táo bón…)
        if re.search(rf"(?<!\w){re.escape(name)}(?!\w)", low):
            found.add(prefix)
    return found


def _subject(message: str, disease_code: Optional[str], names: Dict[str, str],
             care_plan: Dict[str, Any], uncertain: bool) -> Tuple[Optional[str], Optional[str]]:
    """(tên cây, tên bệnh) chắc chắn của lượt này; không chắc thì None."""
    code = disease_from_text(message, current_code=disease_code) or disease_code
    low = unicodedata.normalize("NFC", message or "").lower()
    if _OTHER_PLANTS.search(low):
        return None, None
    prefixes = _mentioned_plant_prefixes(message or "")
    if prefixes and code and code.split("___", 1)[0] not in prefixes:
        code = None  # đang hỏi cây khác với bệnh còn nhớ từ lượt trước
    if code is None and len(prefixes) == 1:
        return _PLANT_BY_PREFIX[next(iter(prefixes))], None
    plant = plant_label(code)
    if plant is None and code is None and not prefixes:
        # Chỉ nhận cây của kế hoạch khi sổ tay có cây đó
        plan_plant = (care_plan.get("plant_name") or "").strip().lower()
        plant = plan_plant if plan_plant in _PLANT_BY_PREFIX.values() else None
    disease = None if uncertain else disease_label(code, names)
    if disease and (len(disease) > 25 or "/" in disease or "(" in disease):
        disease = None
    return plant, disease


def is_general_turn(message: str, answer: str, tools_called: Iterable[str], has_image: bool,
                    plant: Optional[str], disease: Optional[str]) -> bool:
    """Chào hỏi, cảm ơn hoặc chuyện ngoài nông nghiệp."""
    if has_image or list(tools_called):
        return False
    folded = fold_text(message)
    low_message = unicodedata.normalize("NFC", message or "").lower()
    farm = _FARM_BARE if low_message.isascii() else _FARM_ACCENTED
    if (
        farm.search(low_message) or _OTHER_PLANTS.search(low_message)
        or _mentioned_plant_prefixes(low_message) or mentioned_suffixes(low_message)
    ):
        return False
    if _GREETING.search(folded) and len(folded.split()) <= 6:
        return True
    # Câu nối tiếp ("còn cách nào khác không?") thì câu trả lời vẫn nói về cây / bệnh đang theo dõi
    low = (answer or "").lower()
    return not any(name and name in low for name in (plant, disease))


def _candidates(
    *, message: str, plant: Optional[str], disease: Optional[str], harvest_days: Optional[int], location_known: bool,
    tools: Set[str], logged_in: bool, has_plan: bool, plan_count: int, plan_card_shown: bool,
    products: List[Dict[str, Any]], chemical_ok: bool, rain: bool, banned: bool,
) -> List[Question]:
    out: List[Question] = []
    if banned:
        out += [
            ("banned_dispose", "Lỡ mua phải thuốc bị cấm thì xử lý thế nào?"),
            ("bio", "Có cách nào không dùng thuốc hóa học?"),
        ]
    if products:
        out.append(("harvest", "Các sản phẩm trên phải chờ mấy ngày mới được hái?"))
    elif chemical_ok:
        out.append(("harvest", "Thuốc nào kịp cách ly trước ngày hái?"))
    elif harvest_days is not None:
        what = f"trị {disease}" if disease else "trị bệnh"
        out.append(("harvest", f"Sắp hái rồi thì {what} thế nào cho an toàn?"))
    else:
        out.append(("harvest", "Phun thuốc xong bao lâu thì được hái?"))

    if disease:
        out.append(("spread", f"Làm sao để {disease} không lây sang cây khác?"))
    elif plant:
        out.append(("common", f"Cây {plant} hay bị những bệnh gì?"))

    if "check_weather_risk" in tools:
        if rain:
            out.append(("after_rain", "Mưa xong cần làm gì để cây ít bị bệnh?"))
    elif location_known:
        out.append(("weather", "Mấy ngày tới có mưa không?"))
    else:
        out.append(("weather", "Trời mưa nhiều thì chăm vườn thế nào?"))

    # Tạo / xem kế hoạch chỉ dành cho người đã đăng nhập. Vừa hiện thẻ kế hoạch thì để họ duyệt thẻ đó trước.
    if logged_in and not plan_card_shown:
        if has_plan:
            out.append(("plan", "Việc tiếp theo trong kế hoạch của tôi là gì?"))
        elif plan_count > 1:
            out.append(("plan", "Tôi đang có những kế hoạch chăm vườn nào?"))
        else:
            out.append(("plan", f"Lập giúp tôi kế hoạch chăm cây {plant}" if plant else "Lập giúp tôi kế hoạch chăm vườn"))

    out.append(("bio", "Có cách nào không dùng thuốc hóa học?"))
    if disease:
        out += [
            ("leaves", f"Lá bị {disease} có nên cắt bỏ không?"),
            ("recog", f"Dấu hiệu nhận biết {disease} là gì?"),
            ("prevent", f"Vụ tới phòng {disease} thế nào?"),
            ("cause", f"Vì sao cây bị {disease}?"),
        ]
    elif plant:
        out += [
            ("prevent", f"Phòng bệnh cho cây {plant} thế nào?"),
            ("water", f"Tưới nước cho cây {plant} thế nào để ít bị bệnh?"),
        ]
    if banned:
        out.append(("banned_check", "Làm sao biết một loại thuốc có bị cấm không?"))
    if logged_in and "lookup_farmer_history" not in tools:
        out.append(("history", "Các lần khám lá trước của tôi ra sao?"))
    return out


class _OfferedMemory:
    """Chủ đề đã gợi ý theo phiên, chỉ trong bộ nhớ tiến trình. Mất khi khởi động lại thì chỉ là có thể gợi ý lặp."""

    def __init__(self, max_sessions: int = 1000, keep: int = 8):
        self._data: "OrderedDict[str, List[str]]" = OrderedDict()
        self._max, self._keep = max_sessions, keep
        self._lock = threading.Lock()

    def get(self, key: str) -> List[str]:
        with self._lock:
            return list(self._data.get(key, []))

    def add(self, key: str, texts: List[str]) -> None:
        with self._lock:
            self._data[key] = (self._data.pop(key, []) + texts)[-self._keep:]
            while len(self._data) > self._max:
                self._data.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._data.clear()


offered_memory = _OfferedMemory()


def _norm(text: str) -> str:
    return re.sub(r"[^\w ]", "", fold_text(text)).strip()


def build_follow_ups(
    *,
    message: str,
    answer: str = "",
    disease_code: Optional[str] = None,
    disease_names: Optional[Dict[str, str]] = None,
    location: Optional[str] = None,
    harvest_days: Optional[int] = None,
    tools_called: Iterable[str] = (),
    logged_in: bool = False,
    care_plan: Optional[Dict[str, Any]] = None,
    plan_count: int = 0,
    plan_card_shown: bool = False,
    suggested_products: Optional[List[Dict[str, Any]]] = None,
    allowed_medicines: Optional[List[Dict[str, Any]]] = None,
    blocked_medicines: Optional[List[Dict[str, Any]]] = None,
    guardrail_triggered: bool = False,
    weather: Optional[Dict[str, Any]] = None,
    has_image: bool = False,
    image_uncertain: bool = False,
    is_organic: bool = False,
    banned_asked: bool = False,
    history: Optional[List[Dict[str, Any]]] = None,
    already_offered: Iterable[str] = (),
) -> List[str]:
    plan = care_plan or {}
    tools = set(tools_called)
    names = dict(disease_names or {})
    if plan.get("disease_code") and plan.get("disease_name_vi"):
        names.setdefault(plan["disease_code"], plan["disease_name_vi"])
    plant, disease = _subject(message, disease_code, names, plan, image_uncertain)

    # Thuốc hóa học chỉ được nhắc khi biết ngày hái và còn đủ xa, hoặc kho vừa trả thuốc đã qua kiểm cách ly
    has_safe_chemical = any(
        str(m.get("medicine_type", "Hóa học")).strip().lower() == "hóa học" for m in allowed_medicines or []
    )
    chemical_ok = (
        harvest_days is not None and (harvest_days > UNVERIFIED_PHI_DAYS or has_safe_chemical)
        and not (guardrail_triggered or is_organic or banned_asked or image_uncertain)
    )

    general = not banned_asked and is_general_turn(message, answer, tools, has_image, plant, disease)
    pool: List[Question] = []
    if not general:
        weather_ok = bool(weather) and not (weather or {}).get("skipped")
        pool = _candidates(
            message=message, plant=plant, disease=disease, harvest_days=harvest_days,
            location_known=bool((location or "").strip()) or weather_ok,
            tools=tools if weather_ok else tools - {"check_weather_risk"},
            logged_in=logged_in, has_plan=bool(plan), plan_count=plan_count, plan_card_shown=plan_card_shown,
            products=suggested_products or [], chemical_ok=chemical_ok,
            rain=weather_ok and bool((weather or {}).get("is_rain")), banned=banned_asked,
        )
    # Lượt nói về cây / bệnh cụ thể: câu ví dụ về cà chua chỉ là phương án cuối
    pool += list(_GENERAL) if general else [*_GENERAL[1:], _GENERAL[0]]

    _, _, _, _, forbidden = build_filter_terms(harvest_days, blocked_medicines, allowed_medicines)

    def safe(text: str) -> bool:
        return (
            len(text) <= MAX_CHARS
            and _DOSE_PATTERN.search(text) is None
            and not any(_contains_term(text, term) for term in forbidden)
        )

    user_turns = [str(h.get("content") or "") for h in history or [] if h.get("role") == "user"]
    asked_now = asked_topics(message)
    asked_before = {t for turn in user_turns for t in asked_topics(turn)}
    asked_texts = {_norm(t) for t in [message, *user_turns]}
    offered = {_norm(t) for t in already_offered}

    usable = [(topic, text) for topic, text in pool if safe(text) and _norm(text) not in asked_texts]
    fresh = [q for q in usable if q[0] not in asked_now]
    chosen: List[str] = []
    topics: Set[str] = set()

    def take(questions: Iterable[Question], distinct_topics: bool = True) -> None:
        for topic, text in questions:
            if len(chosen) == COUNT:
                return
            if text in chosen or (distinct_topics and topic in topics):
                continue
            chosen.append(text)
            topics.add(topic)

    take(q for q in fresh if _norm(q[1]) not in offered and q[0] not in asked_before)
    take(q for q in fresh if _norm(q[1]) not in offered)
    take(fresh)
    take(fresh, distinct_topics=False)
    # Hiếm khi tới đây (câu hỏi chạm gần hết các chủ đề): thà hơi gần chủ đề còn hơn thiếu câu
    take(usable, distinct_topics=False)
    take(_GENERAL, distinct_topics=False)
    return chosen
