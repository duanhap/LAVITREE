"""
Bốn câu hỏi gợi ý dưới mỗi câu trả lời của Lavi, viết như lời nông dân nói.

Chọn bằng mẫu từ những gì lượt này đã biết (cây, bệnh, địa điểm, ngày hái, công cụ đã gọi, sản phẩm đang hiện,
kế hoạch), không gọi thêm mô hình. Nguyên tắc:
- Luôn đúng 4 câu, không trùng, mỗi câu tối đa MAX_CHARS ký tự.
- Câu trả lời đã nói tới chủ đề nào thì bỏ câu gợi ý về chủ đề đó.
- Hai câu hỏi khác nhau về cùng một bệnh nhận các gợi ý khác nhau: chủ đề và cách viết xoay theo câu hỏi, không ngẫu nhiên.
- Không hỏi lại điều người dùng vừa hỏi; câu đã gợi ý hoặc đã hỏi trong phiên thì xếp xuống cuối.
- Thiếu cây / ngày hái / địa điểm thì không bịa, dùng câu không cần thông tin đó.
- Không bao giờ có liều hay tên thuốc. Chưa rõ ngày hái hoặc sắp hái thì không gợi ý phun thuốc hóa học.
- Khách chưa đăng nhập không được gợi ý về kế hoạch và lịch sử khám lá.
"""

from __future__ import annotations

import hashlib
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
NEAR_HARVEST_DAYS = 14  # "Sắp hái rồi" chỉ đúng khi còn chừng hai tuần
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
    "timing": r"lúc nào|giờ nào|buổi nào|sáng hay chiều",
    "disposal": r"tiêu hủy|bỏ ở đâu|bỏ đâu|đem đốt|chôn",
    "tools": r"dụng cụ|\bkéo\b",
    "density": r"mật độ|khoảng cách|trồng (?:thưa|dày)",
    "soil": r"đất trồng|luân canh|xử lý đất",
    "severity": r"nhổ bỏ|chặt|đốn bỏ|bị nặng",
    "recheck": r"bao lâu .*(?:đỡ|khỏi)|theo dõi",
    "banned_check": r"(?:bị|chất|thuốc) cấm",
    "banned_dispose": r"(?:bị|chất|thuốc) cấm",
}
_TOPICS = {k: (re.compile(p), re.compile(_strip_accents(p))) for k, p in _TOPIC_PATTERNS.items()}

# Chủ đề câu trả lời đã nói tới. Chỉ nhận các cách nói rõ để không bỏ nhầm câu còn hữu ích.
_COVERED_PATTERNS: Dict[str, str] = {
    "weather": r"dự báo|trời (?:đang |sắp |sẽ )?mưa|có mưa|không mưa|độ ẩm|thời tiết",
    "after_rain": r"(?:sau|tạnh|hết|ngớt) (?:khi |trận |cơn )?mưa|mưa xong|tạnh ráo|ngớt mưa",
    "harvest": r"cách ly\W+\d|(?:thời gian|ngày|kịp) cách ly|chờ (?:ít nhất |đủ )?\d+ ngày|sắp (?:hái|thu hoạch)",
    "spread": r"lây (?:lan|sang)|lan sang|lan rộng|cây xung quanh|cách ly (?:khu vực|cây|vùng)",
    "bio": r"sinh học|hữu cơ|trichoderma|bacillus|không (?:cần )?dùng thuốc hóa học",
    "leaves": r"(?:cắt|ngắt|tỉa|hái) (?:bỏ |bớt |tỉa )?(?:các |những )?(?:lá|cành)|cắt tỉa",
    "disposal": r"tiêu h[uủ][yỷ]|(?:đem|mang) (?:ra )?xa vườn|đem đốt|chôn (?:lấp|sâu)|để h[uủ][yỷ]",
    "recog": r"dấu hiệu|triệu chứng|nhận biết|vết (?:bệnh|đốm|úng|nâu|cháy)|đốm (?:nâu|đen|vàng|tròn)|úng nước",
    "prevent": r"phòng (?:ngừa|bệnh|trừ)|vụ (?:sau|tới)|giống (?:kháng|chống)",
    "cause": r"nguyên nhân|tác nhân|do (?:nấm|vi khuẩn|virus|vi rút)|nấm \w+ gây",
    "water": r"\btưới\b",
    "common": r"hay bị|thường gặp",
    "timing": r"sáng sớm|chiều mát|chiều tối|buổi (?:sáng|chiều)|thời điểm phun",
    "tools": r"dụng cụ|\bkéo\b",
    "density": r"mật độ|khoảng cách|trồng (?:thưa|dày)|thông thoáng|thoáng khí",
    "soil": r"luân canh|xử lý đất|tàn dư|vệ sinh (?:đồng ruộng|vườn)",
    "severity": r"nhổ bỏ|nhổ cây",
    "recheck": r"kiểm tra lại|theo dõi|chụp lại|đánh giá lại",
    "banned_dispose": r"đang giữ loại thuốc này|trạm trồng trọt",
}
_COVERED = {k: re.compile(p) for k, p in _COVERED_PATTERNS.items()}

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
    ("tools", "Dụng cụ làm vườn có cần rửa sau khi dùng không?"),
    ("density", "Trồng dày quá có làm cây dễ bị bệnh không?"),
    ("soil", "Đất trồng sau vụ bị bệnh cần xử lý thế nào?"),
    ("disposal", "Lá bệnh cắt xuống thì bỏ ở đâu?"),
)


def asked_topics(text: Optional[str]) -> Set[str]:
    low = unicodedata.normalize("NFC", text or "").lower()
    plain = low.isascii()
    return {name for name, (accented, bare) in _TOPICS.items() if (bare if plain else accented).search(low)}


def covered_topics(answer: Optional[str], *, has_products: bool = False, weather_checked: bool = False) -> Set[str]:
    """Các chủ đề câu trả lời (hoặc thẻ sản phẩm đi kèm, vốn ghi sẵn số ngày cách ly) đã nói tới."""
    low = unicodedata.normalize("NFC", answer or "").lower()
    covered = {name for name, pattern in _COVERED.items() if pattern.search(low)}
    if has_products:
        covered |= {"harvest", "bio"} if "sinh học" in low else {"harvest"}
    if weather_checked:
        covered.add("weather")
    return covered


def _order(seed: str, text: str) -> str:
    """Thứ tự ổn định theo câu hỏi: cùng câu hỏi thì cùng gợi ý, câu hỏi khác thì xoay sang gợi ý khác."""
    return hashlib.sha256(f"{seed}|{text}".encode("utf-8")).hexdigest()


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
        or disease_from_text(low_message)
    ):
        return False
    if _GREETING.search(folded) and len(folded.split()) <= 6:
        return True
    # Câu nối tiếp ("còn cách nào khác không?") thì câu trả lời vẫn nói về cây / bệnh đang theo dõi
    low = (answer or "").lower()
    return not any(name and name in low for name in (plant, disease))


def _context_questions(
    *, plant: Optional[str], disease: Optional[str], harvest_days: Optional[int], location_known: bool,
    tools: Set[str], logged_in: bool, has_plan: bool, plan_count: int, plan_card_shown: bool,
    chemical_ok: bool, rain: bool, treating: bool = False, incurable: bool = False,
) -> List[Question]:
    """Câu gắn với tình huống của lượt này: ngày hái, thời tiết, kế hoạch."""
    out: List[Question] = []
    if chemical_ok and plan_card_shown:
        pass  # Thẻ vừa soạn đã có thuốc kịp ngày hái
    elif chemical_ok:
        out.append(("harvest", "Thuốc nào kịp cách ly trước ngày hái?"))
    elif harvest_days is not None and harvest_days <= NEAR_HARVEST_DAYS:
        what = "chăm cây bệnh" if incurable else f"trị {disease}" if disease else "trị bệnh"
        out.append(("harvest", f"Sắp hái rồi thì {what} thế nào cho an toàn?"))
    elif not incurable:
        out.append(("harvest", "Phun thuốc xong bao lâu thì được hái?"))

    if treating and chemical_ok:
        out.append(("after_rain", "Phun xong gặp mưa thì có cần phun lại không?"))
        out.append(("timing", "Nên phun thuốc vào lúc nào trong ngày?"))
        out.append(("safety", "Đi phun thuốc cần mặc đồ bảo hộ gì?"))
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
    return out


# Việc của vụ sau hoặc ít liên quan lúc đang chữa: chỉ hiện khi hết câu sát việc
_LATER_TOPICS = {"soil", "prevent", "density", "history", "common"}
# Vừa hỏi thuốc, liều, kế hoạch thì cần câu về việc làm ngay ở vườn, không cần học lại dấu hiệu, nguyên nhân
_NOT_WHILE_TREATING = {"recog", "cause", "bio"}
_LATER_TEXTS = {"Nên đi thăm vườn vào lúc nào trong ngày?", "Chế phẩm sinh học nên phun buổi nào trong ngày?"}
# Cây đã nhiễm không khỏi được: không hỏi bao giờ đỡ, không hỏi cách trị
_NOT_FOR_INCURABLE = {"recheck", "bio", "timing"}


def is_incurable(code: Optional[str]) -> bool:
    """Bệnh do virus và vàng lá gân xanh, khớp isIncurableDisease ở frontend/web/src/features/diagnose/recoveryHelpers.ts."""
    return bool(re.search(r"virus|haunglongbing", code or "", re.IGNORECASE))


def _relevance(question: Question, treating: bool, has_disease: bool) -> int:
    topic, text = question
    if has_disease and (topic in _LATER_TOPICS or text in _LATER_TEXTS):
        return 2
    return 1 if treating and topic in _NOT_WHILE_TREATING else 0


def _handbook_questions(plant: Optional[str], disease: Optional[str], ask_history: bool) -> List[Question]:
    """Câu Lavi trả lời được từ sổ tay (hoặc lịch sử khám lá). Một chủ đề có thể có vài cách viết; chỉ chọn một."""
    out: List[Question] = [
        ("bio", "Có cách nào không dùng thuốc hóa học?"),
        ("bio", "Có chế phẩm sinh học nào dùng được không?"),
        ("disposal", "Lá bệnh cắt xuống thì bỏ ở đâu?"),
        ("tools", "Cắt lá bệnh xong có cần rửa dụng cụ không?"),
        ("severity", "Cây bị nặng thì có nên nhổ bỏ không?"),
        ("recheck", "Làm sao biết cây đã đỡ bệnh?"),
        ("soil", "Đất trồng sau vụ bị bệnh cần xử lý thế nào?"),
        ("timing", "Chế phẩm sinh học nên phun buổi nào trong ngày?"),
        ("disposal", "Lá bệnh có đem ủ phân được không?"),
        ("tools", "Dụng cụ cắt lá bệnh nên rửa bằng gì?"),
        ("severity", "Khi nào thì nên nhổ bỏ cây bị bệnh?"),
        ("recheck", "Theo dõi cây sau khi xử lý thì nhìn vào đâu?"),
        ("soil", "Vụ sau có nên đổi sang trồng cây khác không?"),
        ("timing", "Nên đi thăm vườn vào lúc nào trong ngày?"),
    ]
    if ask_history:
        out.append(("history", "Các lần khám lá trước của tôi ra sao?"))
    if disease:
        out += [
            ("spread", f"Làm sao để {disease} không lây sang cây khác?"),
            ("spread", "Cây bên cạnh chưa bị bệnh thì giữ thế nào?"),
            ("leaves", f"Lá bị {disease} có nên cắt bỏ không?"),
            ("recog", f"Dấu hiệu nhận biết {disease} là gì?"),
            ("recog", f"Làm sao phân biệt {disease} với bệnh khác?"),
            ("prevent", f"Vụ tới phòng {disease} thế nào?"),
            ("prevent", f"Có giống nào ít bị {disease} không?"),
            ("cause", f"Vì sao cây bị {disease}?"),
            ("cause", f"Trời thế nào thì {disease} dễ phát sinh?"),
            ("water", f"Cây bị {disease} thì tưới nước thế nào?"),
            ("water", "Có nên tưới lên lá lúc cây đang bệnh không?"),
            ("density", f"Trồng thưa hơn có bớt {disease} không?"),
            ("density", "Làm sao cho vườn thoáng để bớt bệnh?"),
        ]
    elif plant:
        out += [
            ("common", f"Cây {plant} hay bị những bệnh gì?"),
            ("prevent", f"Phòng bệnh cho cây {plant} thế nào?"),
            ("water", f"Tưới nước cho cây {plant} thế nào để ít bị bệnh?"),
            ("density", f"Trồng {plant} dày quá có dễ bị bệnh không?"),
        ]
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
    weather_ok = bool(weather) and not (weather or {}).get("skipped")
    seed = f"{_norm(message)}|{disease_code or ''}"
    treating = plan_card_shown or bool(tools & {"query_pesticide_store", "propose_care_plan_change", "suggest_care_schedule"})
    incurable = bool(disease) and is_incurable(disease_from_text(message, current_code=disease_code) or disease_code)

    def rotate(questions: Iterable[Question]) -> List[Question]:
        return sorted(questions, key=lambda q: _order(seed, q[1]))

    context: List[Question] = []
    handbook: List[Question] = []
    if not general:
        context = rotate(_context_questions(
            plant=plant, disease=disease, harvest_days=harvest_days,
            location_known=bool((location or "").strip()) or weather_ok,
            tools=tools if weather_ok else tools - {"check_weather_risk"},
            logged_in=logged_in, has_plan=bool(plan), plan_count=plan_count, plan_card_shown=plan_card_shown,
            chemical_ok=chemical_ok and not incurable, rain=weather_ok and bool((weather or {}).get("is_rain")),
            treating=treating, incurable=incurable,
        ))
        handbook = rotate(_handbook_questions(plant, disease, logged_in and "lookup_farmer_history" not in tools))
        if incurable:
            handbook = [q for q in handbook if q[0] not in _NOT_FOR_INCURABLE]
        handbook.sort(key=lambda q: _relevance(q, treating, bool(disease)))
        # Lượt nói về cây / bệnh cụ thể: câu ví dụ về cà chua chỉ là phương án cuối
        handbook += [*(q for q in rotate(_GENERAL[1:]) if not (incurable and q[0] in _NOT_FOR_INCURABLE)), _GENERAL[0]]
    else:
        handbook = rotate(_GENERAL)
    if banned_asked:
        context = [
            ("banned_dispose", "Lỡ mua phải thuốc bị cấm thì xử lý thế nào?"),
            ("banned_check", "Làm sao biết một loại thuốc có bị cấm không?"),
        ]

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

    covered = covered_topics(answer, has_products=bool(suggested_products), weather_checked=weather_ok)
    chosen: List[str] = []
    topics: Set[str] = set()

    def take(questions: Iterable[Question], limit: int = COUNT, distinct_topics: bool = True) -> None:
        for topic, text in questions:
            if len(chosen) >= limit:
                return
            if text in chosen or (distinct_topics and topic in topics):
                continue
            # So với cả danh mục thuốc cấm nên khá chậm: chỉ kiểm câu sắp được chọn
            if not safe(text):
                continue
            chosen.append(text)
            topics.add(topic)

    def allowed(questions: List[Question], *skip: Iterable[str]) -> List[Question]:
        skipped = set().union(*skip)
        return [
            q for q in questions
            if q[0] not in skipped and _norm(q[1]) not in asked_texts and _norm(q[1]) not in offered
        ]

    everything = [*context, *handbook]
    # Tối đa 2 câu theo tình huống (ngày hái, thời tiết, kế hoạch), còn lại là sổ tay, để các lượt không giống nhau
    take(allowed(context, asked_now, covered, asked_before), limit=2)
    take(allowed(handbook, asked_now, covered, asked_before))
    take(allowed(everything, asked_now, covered))
    # Hết câu mới thì gợi lại câu cũ, rồi mới tới chủ đề đã được nói tới; vẫn không hỏi lại điều vừa hỏi
    offered = set()
    take(allowed(everything, asked_now, covered))
    take(allowed(everything, asked_now, covered), distinct_topics=False)
    take(allowed(everything, asked_now), distinct_topics=False)
    take(allowed(everything), distinct_topics=False)
    take(_GENERAL, distinct_topics=False)
    return chosen
