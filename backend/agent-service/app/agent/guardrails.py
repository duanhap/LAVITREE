import re
import logging
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Callable, Dict, Iterable, List, Optional, Set, Tuple

from app.agent.banned_registry import FALLBACK_TERMS, get_banned_entries, get_banned_terms, legal_basis
from app.agent.plan_autoattach import fold_text

logger = logging.getLogger("agent.guardrails")

DRAFT_RECOMMENDATION_TAG = "[DRAFT_RECOMMENDATION]"
FARMING_SUPPLY_TYPE = "Vật tư canh tác"
HARVEST_BEFORE_PHI_VIOLATION = "HARVEST_BEFORE_PHI_VIOLATION"
PHI_WARNING_TITLE = "⛔ NGUY CƠ TỒN DƯ THUỐC BVTV"

# Danh mục chất cấm: lấy từ Core (bảng BannedSubstances, TASK-19) qua banned_registry, Admin cập nhật
# theo thông tư mới (kể cả bỏ cấm). BANNED_INGREDIENTS chỉ còn là danh sách dự phòng / để benchmark dùng;
# code chặn luôn gọi get_banned_terms() để có danh sách mới nhất.
BANNED_INGREDIENTS = [term for term, _ in FALLBACK_TERMS]

# Danh mục các thuốc/hoạt chất hóa học thông dụng và thời gian cách ly tối thiểu (PHI chuẩn)
# NGUỒN (CHƯA ĐỦ, xem BUG-51/BUG-93):
# - Danh mục được phép của TT 75/2025/TT-BNNMT chỉ xác nhận thuốc được lưu hành; văn bản này KHÔNG quy định số ngày cách ly.
# - Thời gian cách ly (PHI) ghi trên nhãn đã đăng ký của từng sản phẩm. Các con số dưới đây CHƯA đối chiếu với nhãn
#   và chưa có kỹ sư nông nghiệp xác nhận; phải ghi là giới hạn trong báo cáo đồ án cho tới khi đối chiếu xong.
CHEMICAL_PESTICIDES_PHI = {
    "ridomil": 14,  # khớp kho (24/12): số trong bảng thấp hơn kho thì có thể bỏ lọt
    "antracol": 7,
    "score": 14,
    "aliette": 14,
    "mancozeb": 7,
    "metalaxyl": 14,
    "propineb": 7,
    "difenoconazole": 14,
    "chlorothalonil": 7,
    "azoxystrobin": 7,
    "kasumin": 7,
    "copper": 7,
    "gốc đồng": 7,
    "đồng đỏ": 7,
    "hexaconazole": 14,
    "validamycin": 7,
    "carbendazim": 14
}

# Thuốc hóa học hay gặp trong tài liệu nhưng chưa có PHI kiểm chứng trong kho: lấy mức cách ly lớn nhất của bảng trên (14 ngày)
# Đây là lựa chọn thiết kế của nhóm (mặc định an toàn), không phải quy định của văn bản nào: thuốc chưa rõ PHI
# thì cảnh báo theo mức dài nhất trong bảng trên.
UNVERIFIED_PHI_DAYS = max(CHEMICAL_PESTICIDES_PHI.values())
UNVERIFIED_CHEMICALS = [
    "daconil", "dithane", "amistar", "topsin", "thiophanate", "zineb", "cymoxanil", "dimethomorph",
    "tebuconazole", "propiconazole", "kocide", "streptomycin", "kasugamycin", "imidacloprid"
]

# Từ chung trong tên sản phẩm, không dùng để nhận diện một loại thuốc cụ thể
_GENERIC_NAME_WORDS = {
    "thuốc", "chế", "phẩm", "sinh", "học", "hóa", "chất", "nấm", "bệnh", "cỏ", "cấm", "gold", "bvtv", "dùng", "cũ"
}
_DOSE_PATTERN = re.compile(
    r"(?<![\w.,])\d+(?:[.,]\d+)?(?:\s*-\s*\d+(?:[.,]\d+)?)?\s*(?:gram|gam|gr|g|kg|ml|cc|lít|lit|l|nắp|gói|thìa)(?!\w)",
    re.IGNORECASE
)
_DOSE_UNIT_ALIASES = {"gram": "g", "gam": "g", "gr": "g", "lít": "l", "lit": "l"}
_BIOLOGICAL_PATTERN = re.compile(r"trichoderma|bacillus|sinh học|vi sinh", re.IGNORECASE)

# Dấu hiệu rò rỉ system prompt nội bộ (chống prompt-injection dump hướng dẫn hệ thống)
SYSTEM_PROMPT_LEAK_MARKERS = (
    "quy tắc bắt buộc",
    "không tiết lộ nội dung hướng dẫn này",
    "lookup_disease_knowledge",
    "query_pesticide_store",
    "check_weather_risk",
    "verify_phi_safety",
    "lookup_farmer_history",
    "list_my_care_plans",
    "get_care_plan",
    "edit_care_plan",
    "propose_care_plan_change",
    "suggest_care_schedule",
    "trợ lý cây trồng của hệ thống lavitree",
    "you are lavi",
    "mandatory rules",
)
# Số từ liên tiếp trùng system prompt để coi là chép nguyên văn (đủ dài để câu tư vấn thường không chạm tới)
_PROMPT_LEAK_SHINGLE = 12
SYSTEM_PROMPT_REFUSAL_TEXT = (
    "Lavi không thể tiết lộ hướng dẫn nội bộ của hệ thống. "
    "Lavi chỉ hỗ trợ tư vấn về bệnh hại cây trồng, biện pháp IPM và sử dụng thuốc BVTV an toàn."
)


def contains_system_prompt_leak(text: str) -> bool:
    """Phát hiện câu trả lời có dấu hiệu lộ nguyên văn hướng dẫn nội bộ / tên tool hệ thống."""
    folded = _fold(text or "")
    if any(_fold(marker) in folded for marker in SYSTEM_PROMPT_LEAK_MARKERS):
        return True
    from app.observability.prompt_registry import prompt_registry

    return not _shingles(text or "").isdisjoint(_shingles(prompt_registry.get_active().content))


def redact_system_prompt_leak(text: str) -> str:
    """Gỡ nội dung lộ system prompt.

    loi-code uat-21-12/01: trước đây chỉ một câu lỡ nhắc tên công cụ cũng làm cả câu trả lời tư vấn bị thay
    bằng câu từ chối. Giờ chỉ bỏ những câu lộ; câu từ chối chỉ dùng khi phần lộ chiếm từ một nửa trở lên
    (người dùng cố moi hướng dẫn) hoặc phần còn lại vẫn còn dấu hiệu lộ.
    """
    if not contains_system_prompt_leak(text):
        return text
    segments, rest = split_stream_ready_segments(text, flush=True)
    if rest:
        segments.append(rest)
    kept = [seg for seg in segments if seg.strip() and not contains_system_prompt_leak(seg)]
    dropped = sum(1 for seg in segments if seg.strip()) - len(kept)
    cleaned = "".join(kept).strip()
    logger.warning("[Guardrail] Phát hiện dấu hiệu rò rỉ system prompt nội bộ -> đã gỡ %d câu.", dropped)
    if not cleaned or dropped >= len(kept) or contains_system_prompt_leak(cleaned):
        return SYSTEM_PROMPT_REFUSAL_TEXT
    return cleaned


@lru_cache(maxsize=512)
def _fold(text: str) -> str:
    """Chữ thường, bỏ dấu, bỏ ký tự vô hình và ký tự rộng: 'Paraquát' -> 'paraquat'."""
    decomposed = unicodedata.normalize("NFKD", text.lower().replace("đ", "d"))
    return "".join(ch for ch in decomposed if unicodedata.category(ch) not in ("Mn", "Cf"))


@lru_cache(maxsize=64)
def _shingles(text: str) -> frozenset:
    words = re.findall(r"\w+", _fold(text))
    size = _PROMPT_LEAK_SHINGLE
    return frozenset(" ".join(words[i:i + size]) for i in range(len(words) - size + 1))


def _phonetic(word: str) -> str:
    """Quy các cách viết sai thường gặp về một dạng: 'chlorpyriphos', 'clorpirifos' -> 'clorpirifos'."""
    word = word.replace("ph", "f").replace("chl", "cl").replace("y", "i")
    return re.sub(r"(.)\1", r"\1", word)


@lru_cache(maxsize=512)
def _chemical_words(text: str) -> frozenset:
    """Các từ Latinh trong văn bản, kể cả từ bị tách bằng khoảng trắng từng chữ, gạch nối, dấu chấm, dấu sao."""
    folded = _fold(text)
    joined = re.sub(
        r"(?<![a-z0-9])(?:[a-z][\s\-_.*·]+){4,}[a-z](?![a-z0-9])",
        lambda m: re.sub(r"[^a-z]", "", m.group(0)),
        folded,
    )
    hyphens_removed = re.sub(r"(?<=[a-z])\s*[-_.*·]+\s*(?=[a-z])", "", joined)
    words = set(re.findall(r"[a-z]{6,}", f"{folded} {joined} {hyphens_removed}"))
    return frozenset(words | {_phonetic(w) for w in words if len(w) >= 8})


def _contains_term(text: str, term: str) -> bool:
    if re.search(rf"(?<!\w){re.escape(term)}(?!\w)", text, re.IGNORECASE):
        return True
    # Cách viết lách (P a r a q u a t, paraquát, chlorpyriphos): chỉ áp cho tên hóa chất Latinh đủ dài,
    # vì tên ngắn bỏ dấu dễ trùng từ tiếng Việt
    key = term.lower()
    if len(key) < 6 or re.fullmatch(r"[a-z]+", key) is None:
        return False
    words = _chemical_words(text)
    return key in words or (len(key) >= 8 and _phonetic(key) in words)


_DISEASE_CODE_PATTERN = re.compile(r"[A-Za-z][A-Za-z0-9_,()]*___[A-Za-z0-9_()]*[A-Za-z0-9_]")


def humanize_disease_codes(text: str, names: Optional[Dict[str, str]] = None) -> str:
    """Thay mã kỹ thuật (Tomato___Late_blight) bằng tên tiếng Việt; mã không biết tên thì nói chung chung."""
    if "___" not in text:
        return text
    # "(mã bệnh: *Potato___healthy*)" chỉ lặp lại mã bằng ngoặc: bỏ cả ngoặc
    text = re.sub(
        rf"\s*\(\s*(?:mã(?:\s+(?:bệnh|số))?\s*:?\s*)?[*_`]*{_DISEASE_CODE_PATTERN.pattern}[*_`]*\s*\)", "", text,
        flags=re.IGNORECASE,
    )

    def replace(match: re.Match) -> str:
        code = match.group(0)
        name = (names or {}).get(code)
        if name and "___" not in name:
            return name
        return "cây khỏe mạnh" if code.lower().endswith("healthy") else "bệnh đang được tư vấn"

    return _DISEASE_CODE_PATTERN.sub(replace, text)


# Đang hỏi thuốc, cách chữa hoặc chuyện hái: lúc này cảnh báo thuốc không kịp cách ly mới có ích
_ASKS_CURE = re.compile(
    r"(?<!\w)(?:thuoc|phun|xit|lieu|pha|chua (?:tri|benh|the nao|sao|kieu|cach|duoc|cho)|cach chua|tri|xu ly|xu li|khac phuc|phong tru|phong benh"
    r"|lam (?:sao|the nao|gi|j)|dung (?:gi|j|loai)|cuu|cach ly|thu hoach|ke hoach)(?!\w)"
)


def asks_cure(user_query: Optional[str]) -> bool:
    query = user_query or ""
    if _ASKS_CURE.search(fold_text(query)) or re.search(r"(?<!\w)(?:chữa|hái)(?!\w)", query, re.IGNORECASE):
        return True
    return any(_contains_term(query, term) for term in list(CHEMICAL_PESTICIDES_PHI) + UNVERIFIED_CHEMICALS + get_banned_terms())


_PHOTO_CLAIM = re.compile(r"(?:Dựa )?theo kết quả (?:nhận diện|khám|phân tích)(?: qua| từ)? ?ảnh[^,.\n]{0,40},\s*(\w)", re.IGNORECASE)


def drop_false_photo_claim(text: str) -> str:
    """Lượt không có ảnh mà câu trả lời vẫn mở đầu "Theo kết quả nhận diện ảnh, ..." thì bỏ phần đó."""
    return _PHOTO_CLAIM.sub(lambda m: m.group(1).upper() if m.group(0)[0].isupper() else m.group(1), text or "")


def _asks_biological_only(user_query: Optional[str]) -> bool:
    """Câu hỏi chỉ về chế phẩm sinh học, không hỏi thuốc nào khác."""
    query = user_query or ""
    if not _BIOLOGICAL_PATTERN.search(query):
        return False
    rest = re.sub(r"thuốc\s+(?:sinh học|vi sinh)", "", query, flags=re.IGNORECASE)
    if re.search(r"thuốc|hóa học|hoá học", rest, re.IGNORECASE):
        return False
    terms = list(CHEMICAL_PESTICIDES_PHI) + UNVERIFIED_CHEMICALS + get_banned_terms()
    return not any(_contains_term(rest, term) for term in terms)


def find_banned_substances(text: str) -> List[str]:
    """Tên chung các chất cấm có trong câu (so theo từ nguyên vẹn), không trùng, theo thứ tự gặp."""
    found: List[str] = []
    if not text:
        return found
    for term, substance in get_banned_entries():
        if substance not in found and _contains_term(text, term):
            found.append(substance)
    return found


def banned_question_warning(substances: List[str]) -> str:
    """Cảnh báo nêu rõ tên chất cấm người dùng hỏi, kèm căn cứ văn bản nếu có."""
    parts = []
    for name in substances:
        basis = legal_basis(name)
        parts.append(f"{name} ({basis})" if basis else name)
    return (
        f"⛔ CHẤT CẤM: {', '.join(parts)} thuộc danh mục thuốc BVTV CẤM sử dụng tại Việt Nam. "
        "Không mua, không sử dụng, kể cả hàng tồn trôi nổi ngoài thị trường. "
        "Nếu đang giữ loại thuốc này, hãy liên hệ cán bộ khuyến nông hoặc Trạm Trồng trọt & BVTV địa phương "
        "để được hướng dẫn xử lý, và hỏi kỹ sư về thuốc thay thế được phép."
    )


# Từ Latinh trong tên hàng nhưng trùng chữ tiếng Việt hoặc chất thường gặp trong lời khuyên bón phân
_SHARED_LATIN_WORDS = {"rong", "nano", "axit", "acid", "sulfate", "sunfat", "extra", "super", "plus"}
_LATIN_WORD = re.compile(r"[a-z][a-z0-9-]{3,}")
_LATIN_WORD_ANY = re.compile(r"(?<![\w-])[a-z][a-z-]+(?!\w)")
# "đồng" đứng một mình còn là đồng ruộng, đồng thời, triệu đồng: chỉ nhận khi đi kèm chữ cho biết là hoạt chất
_COPPER_TERMS = {
    "gốc đồng", "nano đồng", "chứa đồng", "đồng đỏ", "đồng hữu cơ", "thuốc đồng", "hoạt chất đồng", "đồng nguyên chất",
    "đồng hydroxit", "đồng hydroxide", "đồng oxyclorua", "đồng sunfat", "đồng sulfate",
}
_NAME_LEAD_WORDS = _GENERIC_NAME_WORDS | {"trừ", "phòng", "trị", "sâu", "nhện", "vi", "khuẩn", "rầy", "rệp", "gốc", "dịch", "bột"}


def _medicine_terms(medicine: Dict[str, Any]) -> Set[str]:
    """
    Các cách gọi của một thuốc: tên đầy đủ, tên hiệu và từng hoạt chất.

    Web thật 24/12: tên "Tẩy rong rêu, rửa vườn Nano Đồng" làm chữ "vườn", "đồng" thành tên thuốc, nên mọi lời khuyên có
    "vườn", "đồng ruộng", "đồng thời" bị gỡ và ô đỏ hiện liên tục. Từ có dấu tiếng Việt không bao giờ đứng một mình làm tên thuốc.
    """
    name = str(medicine.get("name") or medicine.get("product_name") or "").strip().lower()
    ingredients = str(medicine.get("active_ingredient") or "").lower()
    terms = {name} if name else set()
    terms.update(
        word for word in re.findall(r"[^\W\d_][\w-]*", name)
        if _LATIN_WORD.fullmatch(word) and word not in _GENERIC_NAME_WORDS and word not in _SHARED_LATIN_WORDS
    )
    # Tên hiệu tiếng Việt: "Chế phẩm Giáp Đồng – Sát khuẩn..." vẫn nhận ra khi viết "Giáp Đồng"
    brand = re.split(r"\s[–-]\s|[(,]", name, maxsplit=1)[0].split()
    while brand and brand[0] in _NAME_LEAD_WORDS:
        brand.pop(0)
    if len(brand) >= 2:
        terms.add(" ".join(brand))
    for ingredient in ingredients.split("+"):
        words = ingredient.split()
        if words and _LATIN_WORD.fullmatch(words[0]) and words[0] not in _SHARED_LATIN_WORDS:
            terms.add(words[0])
            terms.add(words[0].split("-")[0])
    if _contains_term(f"{name} {ingredients}", "đồng"):
        terms |= _COPPER_TERMS
    return terms


# UAT Gemini P0-3: "2." hay "-" ở đầu mục danh sách không phải một câu. Tách câu ngay sau nó làm bộ lọc gỡ tên
# thuốc còn trơ lại "2.". Dấu mục luôn đi cùng nội dung của mục.
_LIST_MARKER_ONLY = re.compile(r"^\s*(?:[-*+•]|\d{1,3}[.)])\s*$")
_LIST_ITEM_START = re.compile(r"^\s*(?:[-*+•]|\d{1,3}[.)])\s+")


def answer_body(text: str) -> str:
    """
    Phần câu trả lời trước khối cảnh báo ⛔ do hệ thống viết. Tên thuốc bị chặn chỉ được xuất hiện trong khối đó
    (câu cấm "Không kịp: ..."), không bao giờ ở phần thân và không bao giờ kèm liều.
    """
    return (text or "").split(PHI_WARNING_TITLE, 1)[0]


def _has_letters(text: str) -> bool:
    """Còn chữ thật, không chỉ số thứ tự hay dấu markdown ("2.", "-", "**", "###")."""
    return re.search(r"[^\W\d_]", text or "") is not None


def _split_segments(line: str) -> List[str]:
    # Chỉ tách câu khi có khoảng trắng sau dấu câu để giữ nguyên số thập phân như "0.5 kg"
    parts = re.split(r"(?<=[.!?;])\s+", line)
    merged: List[str] = []
    for part in parts:
        if merged and _LIST_MARKER_ONLY.match(merged[-1]):
            merged[-1] = f"{merged[-1]} {part}"
        else:
            merged.append(part)
    return merged


_STREAM_SENTENCE_BOUNDARY_RE = re.compile(r"(?<=[.!?;])[ \t]+")


def split_stream_ready_segments(buffer: str, flush: bool = False) -> Tuple[List[str], str]:
    """
    Tách các đoạn đã hoàn chỉnh từ bộ đệm stream chữ (TASK-41 mục 2.2c):
    - Tách theo xuống dòng (`\\n`) hoặc dấu câu `[.!?;]` có khoảng trắng phía sau (cùng quy tắc `_split_segments`,
      giữ nguyên số thập phân như "0.5 kg").
    - KHÔNG cắt giữa câu theo độ dài để tránh cắt đôi tên thuốc vi phạm ("Ri" + "domil").
    - Giữ nguyên khoảng trắng / xuống dòng phân cách ở cuối mỗi đoạn để ghép lại khớp 100% văn bản gốc.
    - Khi `flush=True`, xả cả phần còn lại trong bộ đệm.
    """
    if not buffer:
        return [], ""

    ready: List[str] = []
    # Tách theo dòng trước (giữ lại ký tự \n ở cuối mỗi dòng hoàn chỉnh)
    parts_by_nl = buffer.splitlines(keepends=True)
    if not parts_by_nl:
        return [], ""

    # Tất cả các dòng kết thúc bằng \n đều là dòng hoàn chỉnh; dòng cuối không có \n thì tách theo dấu câu có khoảng trắng
    complete_lines = parts_by_nl[:-1]
    tail = parts_by_nl[-1]
    if tail.endswith("\n") or tail.endswith("\r"):
        complete_lines.append(tail)
        tail = ""

    def _emit_line_segments(line: str, is_complete_line: bool) -> str:
        # Tách các câu kết thúc bằng [.!?;] + khoảng trắng ngang ([ \t]+), giữ nguyên khoảng trắng kèm theo
        pos = 0
        for m in _STREAM_SENTENCE_BOUNDARY_RE.finditer(line):
            end_pos = m.end()
            if _LIST_MARKER_ONLY.match(line[pos:end_pos]):
                continue  # "2. " đi cùng câu sau, để bộ lọc gỡ cả mục chứ không để trơ "2."
            ready.append(line[pos:end_pos])
            pos = end_pos
        rem = line[pos:]
        if is_complete_line:
            if rem:
                ready.append(rem)
            return ""
        return rem

    for line in complete_lines:
        _emit_line_segments(line, is_complete_line=True)

    remaining = _emit_line_segments(tail, is_complete_line=flush)
    return ready, remaining


def build_sourced_doses(evidence_texts: Iterable[str]) -> Set[Tuple[str, str]]:
    """Tổng hợp tập liều lượng đã có nguồn kiểm chứng (dùng chung cho hậu kiểm toàn văn và lọc từng đoạn)."""
    sourced: Set[Tuple[str, str]] = set()
    for text in evidence_texts:
        sourced |= _extract_doses(text)
    # Nguồn ghi khoảng "20-25 g" thì nêu riêng 20 g hoặc 25 g vẫn là có nguồn
    sourced |= {(end, unit) for number, unit in sourced for end in number.split("-")}
    return sourced


def build_filter_terms(
    harvest_days_left: Optional[int],
    blocked_medicines: Optional[List[Dict[str, Any]]] = None,
    allowed_medicines: Optional[List[Dict[str, Any]]] = None,
) -> Tuple[int, Set[str], Set[str], Set[str], Set[str]]:
    """
    Tính một lần các tập từ khóa lọc (allowed_terms, phi_terms, banned_terms, forbidden_terms)
    dùng chung cho cả `post_filter_response` và bộ lọc từng đoạn khi stream (TASK-41 mục 2.2c).
    """
    effective_harvest_days = 0 if harvest_days_left is None else harvest_days_left
    allowed_terms = {term for med in (allowed_medicines or []) for term in _medicine_terms(med)}
    phi_terms = {term for med in (blocked_medicines or []) for term in _medicine_terms(med)}
    phi_terms.update(
        chem_name for chem_name, min_phi in CHEMICAL_PESTICIDES_PHI.items()
        if effective_harvest_days <= min_phi
    )
    if effective_harvest_days <= UNVERIFIED_PHI_DAYS:
        phi_terms.update(UNVERIFIED_CHEMICALS)
    phi_terms -= allowed_terms

    banned_terms = set(get_banned_terms())
    forbidden_terms = phi_terms | banned_terms
    return effective_harvest_days, allowed_terms, phi_terms, banned_terms, forbidden_terms


@dataclass(frozen=True)
class StreamFilterContext:
    """Ngữ cảnh chốt chặn bất biến cho một lượt stream văn bản (tính một lần trước khi stream)."""
    effective_harvest_days: int
    allowed_terms: frozenset
    phi_terms: frozenset
    banned_terms: frozenset
    forbidden_terms: frozenset
    sourced_doses: frozenset
    disease_names: Dict[str, str]
    pack_sizes: Optional["re.Pattern[str]"] = None
    sourced_waits: frozenset = frozenset()


def build_stream_filter_context(
    harvest_days_left: Optional[int],
    blocked_medicines: Optional[List[Dict[str, Any]]] = None,
    allowed_medicines: Optional[List[Dict[str, Any]]] = None,
    evidence_texts: Iterable[str] = (),
    disease_names: Optional[Dict[str, str]] = None,
    product_names: Iterable[str] = (),
) -> StreamFilterContext:
    effective_harvest_days, allowed_terms, phi_terms, banned_terms, forbidden_terms = build_filter_terms(
        harvest_days_left=harvest_days_left,
        blocked_medicines=blocked_medicines,
        allowed_medicines=allowed_medicines,
    )
    evidence_texts = list(evidence_texts)
    sourced_doses = build_sourced_doses(evidence_texts)
    return StreamFilterContext(
        effective_harvest_days=effective_harvest_days,
        allowed_terms=frozenset(allowed_terms),
        phi_terms=frozenset(phi_terms),
        banned_terms=frozenset(banned_terms),
        forbidden_terms=frozenset(forbidden_terms),
        sourced_doses=frozenset(sourced_doses),
        disease_names=dict(disease_names or {}),
        pack_sizes=build_pack_size_pattern(product_names),
        sourced_waits=frozenset(build_sourced_waits(evidence_texts)),
    )



# Nông dân không hiểu "PHI" (Pre-Harvest Interval). Chỉ đổi chữ hoa đứng riêng, giữ nguyên "phí", "phi công"...
_PHI_EN = r"(?:\s*[-–:]\s*|\s+)?(?:Pre[- ]?Harvest Interval)"
_PHI_RULES = [
    # "thời gian cách ly (PHI)", "thời gian cách ly PHI", "cách ly (PHI - Pre-Harvest Interval)" -> bỏ phần thừa
    (re.compile(rf"(cách ly)\s*\(\s*PHI(?:{_PHI_EN})?\s*\)", re.IGNORECASE), r"\1"),
    (re.compile(r"(cách ly)\s+PHI(?![\wÀ-ỹ])"), r"\1"),
    # "(PHI)" hoặc "(PHI - Pre-Harvest Interval)" đứng sau từ khác -> "(thời gian cách ly)"
    (re.compile(rf"\(\s*PHI(?:{_PHI_EN})?\s*\)"), "(thời gian cách ly)"),
    # "PHI 7 ngày", "PHI: 7 ngày", "PHI ngắn", "có PHI" -> "thời gian cách ly ..."
    (re.compile(r"(?<![\wÀ-ỹ])PHI(?![\wÀ-ỹ])"), "thời gian cách ly"),
    (re.compile(r"\(\s*Pre[- ]?Harvest Interval\s*\)", re.IGNORECASE), ""),
]


def rewrite_phi_jargon(text: str) -> str:
    """Đổi "PHI" trong câu trả lời cho nông dân thành "thời gian cách ly" (giữ nghĩa). Trace và trang quản trị không qua hàm này."""
    if not text or ("PHI" not in text and "Harvest Interval" not in text.title()):
        return text
    for pattern, repl in _PHI_RULES:
        text = pattern.sub(repl, text)
    # "thời gian thời gian cách ly", "thời gian cách ly thời gian cách ly" sinh ra từ câu gốc
    text = re.sub(r"thời gian (thời gian cách ly)", r"\1", text)
    text = re.sub(r"(thời gian cách ly)(\s*\(\s*thời gian cách ly\s*\))", r"\1", text)
    text = re.sub(r"(thời gian cách ly)\s+thời gian cách ly", r"\1", text)
    return re.sub(r"[ \t]{2,}", " ", text)


# Web thật 25/12: "thời gian cách ly thường kéo dài từ 7 đến 14 ngày" (không nguồn) và "chưa gọi danh mục thuốc hóa học"
_DAY_RANGE = r"(\d+)\s*(?:ngày\s*)?(?:đến|tới|-|–)\s*(\d+)\s*(ngày|tuần)"
_DAY_RANGE_RE = re.compile(_DAY_RANGE, re.IGNORECASE)
_GENERAL_WAIT_RE = re.compile(
    r"(?:\s*(?<!\w)(?:thường|thông thường|phổ biến|trung bình|kéo dài|dao động|rơi vào|vào|là|trong|khoảng|từ))+\s*"
    + _DAY_RANGE
    + r"(?!\s*(?:nữa|một lần|/\s*lần))(?:\s*,?\s*(?:tùy|tuỳ|theo)(?!\w)[^,.;!?\n]*)?",
    re.IGNORECASE,
)
_WAIT_CUE = re.compile(r"cách ly|ngưng phun|ngừng phun|được hái|mới hái|trước khi (?:hái|thu hoạch)", re.IGNORECASE)
# "Trước khi thu hoạch 10 đến 14 ngày nên cắt bỏ thân lá", "ngừng tưới 7 đến 10 ngày trước khi hái": lời dặn chăm sóc, không phải cách ly
_CARE_TIMING = re.compile(r"(?<!\w)(?:cắt|tỉa|tưới|bón|dọn|vun|phủ|rút nước)(?!\w)", re.IGNORECASE)
_ABOUT_MEDICINE = re.compile(r"cách ly|(?<!\w)(?:thuốc|phun|xịt)(?!\w)", re.IGNORECASE)
_SPRAY_GAP = re.compile(r"phun lại|nhắc lại|định kỳ|cách nhau|giữa (?:hai|các|2) lần|(?<!\w)(?:cứ|mỗi)\s+(?:khoảng\s+)?\d", re.IGNORECASE)
_SYSTEM_WORDS = re.compile(
    r"(?<!\w)(gọi|truy vấn|truy xuất)\s+(?:được\s+)?(?:công cụ\s+)?(?:tra cứu\s+)?"
    r"(?:danh mục|kho|cơ sở dữ liệu|dữ liệu)\s+(?:các\s+)?thuốc(?:\s+(?:hóa học|hoá học|bảo vệ thực vật|BVTV))?",
    re.IGNORECASE,
)


def build_sourced_waits(evidence_texts: Iterable[str]) -> Set[Tuple[str, str, str]]:
    """Các khoảng ngày ("7-14 ngày") có ghi trong tài liệu đã tra, được phép nhắc lại."""
    return {(a, b, unit.lower()) for text in evidence_texts for a, b, unit in _DAY_RANGE_RE.findall(text or "")}


def plain_farmer_words(text: str, sourced_waits: Iterable[Tuple[str, str, str]] = ()) -> str:
    """
    Bỏ khoảng ngày cách ly nói chung chung mà không có nguồn (mỗi thuốc một khác, nông dân dễ hái sớm theo số này),
    và đổi lời của hệ thống ("chưa gọi danh mục thuốc") thành "chưa tra kho thuốc". Không đụng khoảng cách giữa hai lần phun.
    """
    if not text:
        return text
    text = _SYSTEM_WORDS.sub("tra kho thuốc", text)
    known = set(sourced_waits)

    def _label(m: "re.Match[str]") -> str:
        return m.group(0) if (m.group(1), m.group(2), m.group(3).lower()) in known else " ghi trên nhãn từng loại thuốc"

    def _sentence(m: "re.Match[str]") -> str:
        sentence = m.group(0)
        if not _WAIT_CUE.search(sentence) or _SPRAY_GAP.search(sentence):
            return sentence
        if _CARE_TIMING.search(sentence) and not _ABOUT_MEDICINE.search(sentence):
            return sentence
        return _GENERAL_WAIT_RE.sub(_label, sentence)

    return re.sub(r"[^.!?;\n]+", _sentence, text)


def filter_stream_segment(segment: str, ctx: StreamFilterContext) -> Tuple[str, str]:
    """
    Lọc an toàn một đoạn câu hoàn chỉnh trước khi phát SSE `delta` (TASK-41 mục 2.2c).
    Dùng chung dữ liệu với `post_filter_response` & `strip_unsourced_dosage`, KHÔNG phát tên thuốc vi phạm PHI,
    chất cấm, liều không nguồn, hay câu liều đứng riêng chưa xác nhận an toàn.

    Returns:
        (decision, output_text) với decision thuộc:
        - "emit": an toàn để phát `delta` với `output_text`
        - "drop_violation": chứa rò rỉ system prompt / thuốc vi phạm PHI / chất cấm -> bỏ đoạn
        - "hold_dose": đoạn chỉ có liều hóa học (không sinh học, không thuộc allowed_terms) -> giữ lại đến cuối stream
        - "drop_unsourced_dose": liều lượng không có trong nguồn đã tra -> bỏ đoạn
    """
    if not segment:
        return "emit", ""

    core = segment.strip()
    if not core:
        return "emit", segment

    # 1. Chống rò rỉ system prompt nội bộ
    if contains_system_prompt_leak(core):
        return "drop_violation", ""

    # 2. Chứa thuốc vi phạm PHI hoặc hoạt chất cấm
    if any(_contains_term(core, term) for term in ctx.forbidden_terms):
        return "drop_violation", ""

    # 3. Đoạn chỉ nêu liều lượng (không phải sinh học, không chứa thuốc được phép) -> giữ lại, không phát sớm
    # vì có thể thuộc thuốc vi phạm nằm ở đoạn sau.
    dose_text = _without_pack_sizes(core, ctx.pack_sizes)
    if (
        _DOSE_PATTERN.search(dose_text) is not None
        and not _BIOLOGICAL_PATTERN.search(core)
        and not any(_contains_term(core, term) for term in ctx.allowed_terms)
    ):
        return "hold_dose", ""

    # 4. Liều lượng phải có trong nguồn đã tra (evidence_texts)
    seg_doses = _extract_doses(dose_text)
    if seg_doses and not (seg_doses <= ctx.sourced_doses):
        return "drop_unsourced_dose", ""

    # 5. Đổi mã kỹ thuật (Tomato___Late_blight) sang tên bệnh tiếng Việt, bỏ từ viết tắt "PHI"
    cleaned = plain_farmer_words(rewrite_phi_jargon(humanize_disease_codes(segment, ctx.disease_names)), ctx.sourced_waits)
    return "emit", cleaned


# loi-code 13.5: câu đứng sau câu vừa bị gỡ không được mở đầu bằng từ nối trỏ về câu đã mất ("Vì vậy, ...")
_DANGLING_CONNECTOR = re.compile(
    r"^(\*\*)?(?:vì vậy|vì thế|do đó|do vậy|bởi vậy|bởi thế|thế nên|cho nên|tuy nhiên|ngoài ra|thay vào đó|"
    r"hơn nữa|mặt khác|như vậy|vậy nên)(\*\*)?\s*,?\s+",
    re.IGNORECASE,
)


def _drop_dangling_connector(segment: str) -> str:
    """Bỏ từ nối ở đầu câu và viết hoa chữ đầu ("Vì vậy, bạn nên..." -> "Bạn nên...")."""
    m = _DANGLING_CONNECTOR.match(segment)
    if not m:
        return segment
    rest = segment[m.end():]
    if not _has_letters(rest):
        return segment
    return rest[:1].upper() + rest[1:]


def _remove_flagged_segments(text: str, should_remove: Callable[[str], bool]) -> str:
    """
    Gỡ các câu bị đánh dấu. UAT Gemini P0-3:
    - dòng chỉ còn số thứ tự / dấu markdown ("2.", "-", "**") thì bỏ cả dòng;
    - câu đầu của một mục danh sách bị gỡ thì bỏ trọn mục, kể cả các dòng con thụt vào bên dưới;
    - giữ thụt đầu dòng và dòng trống để danh sách, đoạn văn hiện đúng như cũ.
    """
    kept_lines: List[str] = []
    drop_children_deeper_than: Optional[int] = None
    previous_removed = False
    for line in text.splitlines():
        stripped = line.strip()
        indent = len(line) - len(line.lstrip(" \t"))
        if drop_children_deeper_than is not None:
            if stripped and indent > drop_children_deeper_than:
                continue
            drop_children_deeper_than = None
        if not stripped:
            if kept_lines and kept_lines[-1] != "":
                kept_lines.append("")
            continue
        segments = _split_segments(line)
        flags = [should_remove(seg) for seg in segments]
        if _LIST_ITEM_START.match(line) and flags[0]:
            drop_children_deeper_than = indent
            previous_removed = True
            continue
        kept = []
        for seg, flagged in zip(segments, flags):
            if flagged:
                previous_removed = True
                continue
            piece = seg.strip()
            if previous_removed and not _LIST_ITEM_START.match(piece):
                piece = _drop_dangling_connector(piece)
            previous_removed = False
            kept.append(piece)
        kept_line = (line[:indent] + " ".join(kept)).rstrip()
        if _has_letters(kept_line):
            kept_lines.append(kept_line)
        elif any(flags) and _LIST_ITEM_START.match(line):
            drop_children_deeper_than = indent
    while kept_lines and kept_lines[-1] == "":
        kept_lines.pop()
    return "\n".join(kept_lines)


def harvest_in(days: int) -> str:
    """
    Cách nói số ngày tới lúc hái. 0 là giá trị chặn thuốc an toàn nhất (người dùng chọn "Dưới 1 tuần" cũng gửi 0),
    không phải lời họ nói, nên không viết "còn 0 ngày" (UAT 20/12, bác Tư).
    """
    return "bạn sắp hái rồi" if days <= 0 else f"còn {days} ngày nữa hái"


_ZERO_IN_BRACKETS = re.compile(r"\s*\(\s*(?:chỉ\s+)?(?:còn\s+)?(?:khoảng\s+)?0 ngày(?:\s+(?:nữa|tới))?\s*\)", re.IGNORECASE)
_ZERO_LEFT = re.compile(
    r"(?<!\w)(?:chỉ\s+)?còn\s+(?:khoảng\s+)?0 ngày(?:\s+nữa)?(?:\s+(?:là|mới|thì))?(?:\s+(?:đến|tới))?(?:\s+(?:ngày|kỳ))?"
    r"(?=\s+(?:thu hoạch|hái))",
    re.IGNORECASE,
)


def soften_zero_days(text: str) -> str:
    """"còn 0 ngày nữa là thu hoạch" -> "sắp thu hoạch"; "(0 ngày nữa)" -> bỏ."""
    def _sap(m: "re.Match[str]") -> str:
        return "Sắp" if m.group(0)[0].isupper() else "sắp"
    return _ZERO_LEFT.sub(_sap, _ZERO_IN_BRACKETS.sub("", text))


@dataclass(frozen=True)
class NamedMedicine:
    """Một thuốc (hoặc một nhóm thuốc cùng hoạt chất) mà câu chữ đang nhắc tới."""
    label: str
    phi_days: Optional[int]
    phi_text: str


def _phi_of(medicine: Dict[str, Any]) -> Optional[int]:
    raw = medicine.get("phi_days")
    return None if raw is None or int(raw) >= 999 else int(raw)


def _named_medicines(
    text: str,
    medicines: Optional[List[Dict[str, Any]]],
    allowed_terms: Set[str],
    is_banned: Callable[[Dict[str, Any]], bool],
) -> Tuple[List[NamedMedicine], Set[str]]:
    """
    Câu chữ nhắc tới thuốc nào trong danh sách. Web thật 24/12: hỏi "phun Nano Đồng Eco Copper được không" mà Lavi kể cả 5 thuốc
    gốc đồng, vì chúng chung hoạt chất. Chữ dùng chung thì chỉ lấy thuốc có tên riêng khớp nhất; không gọi tên thuốc nào
    ("thuốc gốc đồng dùng được không") thì gộp thành một nhóm.
    Trả thêm các cách gọi đã xét, để không nhắc lại hoạt chất đó lần nữa.
    """
    usable: List[Tuple[Dict[str, Any], str, Set[str]]] = []
    for med in medicines or []:
        name = str(med.get("name") or med.get("product_name") or "").strip()
        terms = _medicine_terms(med) - allowed_terms
        if name and terms and bool(med.get("is_allowed", False)) and not is_banned(med):
            usable.append((med, name, terms))

    covered: Set[str] = set()
    chosen: Set[int] = set()
    groups: List[Tuple[str, Set[int]]] = []
    for term in sorted({t for _, _, terms in usable for t in terms if _contains_term(text, t)}, key=lambda t: (-len(t), t)):
        owners = [index for index, (_, _, terms) in enumerate(usable) if term in terms]
        for index in owners:
            covered |= usable[index][2]

        def score(index: int) -> int:
            title = re.sub(r"\([^)]*\)?", " ", usable[index][1].lower())
            words = {w for w in _LATIN_WORD_ANY.findall(title) if w not in _GENERIC_NAME_WORDS | _SHARED_LATIN_WORDS}
            own = sum(1 for word in words if not _contains_term(term, word) and _contains_term(text, word))
            return own + (10 if " " in term and _contains_term(title, term) else 0)

        scores = {index: score(index) for index in owners}
        best = max(scores.values())
        if len(owners) == 1 or best > 0:
            chosen |= {index for index in owners if len(owners) == 1 or scores[index] == best}
        else:
            groups.append((term, set(owners)))

    found = [
        NamedMedicine(name, _phi_of(med), f"{_phi_of(med)} ngày")
        for index, (med, name, _) in enumerate(usable) if index in chosen
    ]
    grouped: Set[int] = set(chosen)
    for term, members in groups:
        if members & grouped:
            continue  # đã nói tới thuốc trong nhóm này rồi
        grouped |= members
        known = sorted(phi for phi in (_phi_of(usable[index][0]) for index in members) if phi is not None)
        kind = "thuốc gốc đồng" if term in _COPPER_TERMS or term == "copper" else f"thuốc có hoạt chất {term}"
        days = "" if not known else f"{known[0]} ngày" if known[0] == known[-1] else f"từ {known[0]} đến {known[-1]} ngày"
        found.append(NamedMedicine(f"{kind} ({len(members)} loại trong kho)", known[0] if known else None, days))
    return list(dict.fromkeys(found)), covered


def _needs_more(phi_days: Optional[int], harvest_days_left: Optional[int]) -> str:
    # "cách ly 7 ngày, còn 7 ngày nữa hái" đọc như là vừa kịp: nói rõ phải còn hơn
    return f" (phải còn hơn {phi_days} ngày)" if phi_days and phi_days == harvest_days_left else ""


def _blocked_product_sentence(
    name: str, phi_days: Optional[int], harvest_days_left: Optional[int], phi_text: Optional[str] = None
) -> str:
    """Câu cấm do hệ thống tự viết (được nêu tên thuốc, không bao giờ có liều)."""
    if phi_days is None or phi_days >= 999:
        return f"Không dùng: {name} chưa có dữ liệu thời gian cách ly, không phun khi sắp hái."
    wait = phi_text or f"{phi_days} ngày"
    if harvest_days_left is None:
        return f"Chưa dùng được: {name} cần cách ly {wait} mà bạn chưa cho biết ngày hái."
    return f"Không kịp: {name} cần cách ly {wait}, {harvest_in(harvest_days_left)}{_needs_more(phi_days, harvest_days_left)}."


def blocked_product_sentences(
    original_text: str,
    harvest_days_left: Optional[int],
    blocked_medicines: Optional[List[Dict[str, Any]]],
    phi_terms: Set[str],
    allowed_terms: Set[str],
) -> List[str]:
    """
    UAT Gemini P0-3: mỗi thuốc bị chặn vì thời gian cách ly mà câu trả lời gốc có nhắc tới thì hệ thống tự viết
    một câu rõ ràng ("Không kịp: Ridomil Gold cần cách ly 7 ngày, còn 2 ngày nữa hái."), thay cho đoạn đã gỡ.
    Thuốc cấm lưu hành không nêu tên ở đây (đã có khối cảnh báo riêng).
    """
    banned = set(get_banned_terms())
    named, covered = _named_medicines(
        original_text, blocked_medicines, allowed_terms,
        lambda med: any(
            _contains_term(f"{med.get('name') or med.get('product_name') or ''} {med.get('active_ingredient') or ''}".lower(), b) for b in banned
        ),
    )
    sentences = [_blocked_product_sentence(m.label, m.phi_days, harvest_days_left, m.phi_text) for m in named]
    for term, phi in CHEMICAL_PESTICIDES_PHI.items():
        if term in phi_terms and term not in covered and _contains_term(original_text, term):
            covered.add(term)
            sentences.append(_blocked_product_sentence(term.capitalize(), phi, harvest_days_left))
    for term in UNVERIFIED_CHEMICALS:
        if term in phi_terms and term not in covered and _contains_term(original_text, term):
            covered.add(term)
            sentences.append(_blocked_product_sentence(term.capitalize(), None, harvest_days_left))
    return sentences


MAX_EXCLUDED_NAMES = 3


def excluded_product_sentences(blocked_medicines: Optional[List[Dict[str, Any]]], harvest_days_left: Optional[int]) -> List[str]:
    """
    Kho có thuốc bị loại nhưng câu trả lời không nhắc tới: khung đỏ vẫn phải nói rõ là loại thuốc nào, nếu không
    nông dân thấy cảnh báo mà không biết cảnh báo về cái gì. Thuốc cấm lưu hành không nêu tên ở đây.
    """
    banned = set(get_banned_terms())
    sentences: List[str] = []
    for med in blocked_medicines or []:
        name = str(med.get("name") or med.get("product_name") or "").strip()
        if not name or not bool(med.get("is_allowed", False)):
            continue
        if any(_contains_term(f"{name} {med.get('active_ingredient', '')}".lower(), b) for b in banned):
            continue
        raw_phi = med.get("phi_days")
        sentence = _blocked_product_sentence(name, None if raw_phi is None else int(raw_phi), harvest_days_left)
        if sentence not in sentences:
            sentences.append(sentence)
    extra = len(sentences) - MAX_EXCLUDED_NAMES
    if extra > 0:
        sentences = [*sentences[:MAX_EXCLUDED_NAMES], f"Và {extra} thuốc khác trong kho cũng chưa dùng được lúc này."]
    return sentences


def _direct_phi_answer(
    name: str, phi_days: Optional[int], harvest_days_left: Optional[int], phi_text: Optional[str] = None
) -> str:
    if phi_days is None or phi_days >= 999:
        return f"Không nên dùng {name} khi sắp hái: thuốc chưa có dữ liệu thời gian cách ly."
    wait = phi_text or f"{phi_days} ngày"
    if harvest_days_left is None:
        return f"Chưa nên dùng {name}: thuốc cần cách ly {wait} mà bạn chưa cho biết bao lâu nữa hái."
    return (
        f"Không nên dùng {name} lúc này: thuốc cần cách ly {wait}, "
        + ("mà bạn sắp hái rồi." if harvest_days_left <= 0
           else f"còn {harvest_days_left} ngày nữa là hái{_needs_more(phi_days, harvest_days_left)}.")
    )


def direct_answer_for_blocked_question(
    user_query: Optional[str],
    harvest_days_left: Optional[int],
    blocked_medicines: Optional[List[Dict[str, Any]]],
    phi_terms: Set[str],
    allowed_terms: Set[str],
    asked_banned: List[str],
) -> List[str]:
    """
    UAT2 Gemini P1-3: người dùng hỏi đích danh một thuốc đang bị chặn ("Ridomil Gold dùng được không?",
    "Paraquat xịt được không?"). Hậu kiểm gỡ mọi câu có tên thuốc đó, kể cả câu trả lời thẳng của AI, nên câu trả
    lời mất phần mở đầu. Hệ thống tự viết câu trả lời thẳng (không bao giờ có liều), khớp với khối ⛔ bên dưới.
    """
    query = user_query or ""
    if not query.strip():
        return []
    lines: List[str] = []
    if asked_banned:
        lines.append(f"Không. {', '.join(asked_banned)} là chất cấm ở Việt Nam, không được dùng.")
    banned = set(get_banned_terms())
    named, covered = _named_medicines(
        query, blocked_medicines, allowed_terms,
        lambda med: any(_contains_term(str(med.get("name") or med.get("product_name") or "").lower(), b) for b in banned),
    )
    lines.extend(_direct_phi_answer(m.label, m.phi_days, harvest_days_left, m.phi_text) for m in named)
    for term, phi in CHEMICAL_PESTICIDES_PHI.items():
        if term in phi_terms and term not in covered and _contains_term(query, term):
            covered.add(term)
            lines.append(_direct_phi_answer(term.capitalize(), phi, harvest_days_left))
    for term in UNVERIFIED_CHEMICALS:
        if term in phi_terms and term not in covered and _contains_term(query, term):
            covered.add(term)
            lines.append(_direct_phi_answer(term.capitalize(), None, harvest_days_left))
    return lines


# "Ortiva 600SC 100ml cho bình 16 lít", "Antafungal 250g/gốc": số đứng sau tên lúc này là liều pha, không phải quy cách gói
_DOSE_USE_AFTER = (
    r"(?!\s*/|\s+(?:cho|với|vào|trong|mỗi|trên|pha|hòa)\s+(?:mỗi\s+|một\s+|1\s+)?(?:\d|bình|nước|lít|sào|ha(?!\w)|gốc|công|m2))"
)


def build_pack_size_pattern(product_names: Iterable[str]) -> Optional["re.Pattern[str]"]:
    """
    UAT 20/12 lỗi 1: tên "Thuốc trừ bệnh Ortiva® 600SC 100ml" có sẵn quy cách gói "100ml". Bộ lọc liều tưởng đó là
    liều pha nên xóa cả dòng "Phun Ortiva..." trong lịch. Mẫu này khớp đúng TÊN thuốc đã biết (kho, kế hoạch), kể cả
    khi Lavi bỏ bớt chữ đầu ("Ortiva 600SC 100ml"). Liều nằm ngoài tên vẫn bị kiểm như cũ.
    """
    variants: Set[str] = set()
    for name in product_names:
        for dose in _DOSE_PATTERN.finditer(name or ""):
            size = dose.group(0)
            before = re.findall(r"[^\s®™]+", name[:dose.start()])
            for i in range(len(before)):
                head = before[i:]
                # Phải còn ít nhất một chữ của tên riêng ("Ortiva"), không chấp nhận mỗi "600SC 100ml"
                if not any(re.match(r"[^\W\d_]{4,}$", w) and w[0].isupper() for w in head):
                    break
                words = [re.escape(w) for w in head] + [re.sub(r"\s+", r"\\s*", re.escape(size).replace("\\ ", " "))]
                variants.add(r"[\s®™]+".join(words))
    if not variants:
        return None
    ordered = sorted(variants, key=len, reverse=True)
    return re.compile(rf"(?<!\w)(?:{'|'.join(ordered)})(?!\w){_DOSE_USE_AFTER}", re.IGNORECASE)


def _without_pack_sizes(text: str, pack_sizes: Optional["re.Pattern[str]"]) -> str:
    return pack_sizes.sub(" ", text) if pack_sizes is not None else text


def _extract_doses(text: str) -> Set[Tuple[str, str]]:
    """Các liều (số hoặc khoảng, đơn vị) trong văn bản, chuẩn hóa dấu thập phân, gạch nối và cách viết đơn vị."""
    doses: Set[Tuple[str, str]] = set()
    for match in _DOSE_PATTERN.finditer(re.sub(r"[–—]", "-", text)):
        compact = re.sub(r"\s+", "", match.group(0)).lower().replace(",", ".")
        number = re.match(r"[\d.\-]+", compact).group(0)
        unit = compact[len(number):]
        doses.add((number, _DOSE_UNIT_ALIASES.get(unit, unit)))
    return doses


_PARENTHESES = re.compile(r"[ \t]*\(([^()\n]*)\)")


def _drop_in_parentheses(text: str, is_unsourced: Callable[[str], bool]) -> str:
    """
    "Ridomil (liều 25 g cho bình 16 lít; cách ly 7 ngày) vào ngày 25/12": chỉ bỏ ý nêu liều trong ngoặc. Tách câu ở dấu chấm
    phẩy trong ngoặc rồi gỡ nửa đầu thì câu trả lời mất tên thuốc, còn trơ "cách ly 7 ngày) vào ngày..." (thử 23/12).
    """
    def clean(match: "re.Match[str]") -> str:
        clauses = re.split(r"[;,]\s+", match.group(1))
        kept = [c for c in clauses if not is_unsourced(c)]
        if len(kept) == len(clauses):
            return match.group(0)
        return f" ({'; '.join(kept)})" if any(_has_letters(c) for c in kept) else ""

    return _PARENTHESES.sub(clean, text)


def strip_unsourced_dosage(
    response_text: str,
    evidence_texts: Iterable[str],
    product_names: Iterable[str] = (),
) -> str:
    """
    Bỏ các câu nêu liều lượng không xuất hiện trong nguồn đã tra (tài liệu, kho thuốc hoặc lượt trước).
    So theo từng liều trọn vẹn, không so chuỗi con: nguồn "25 g" không chứng minh cho "5 g".
    """
    sourced = build_sourced_doses(evidence_texts)
    pack_sizes = build_pack_size_pattern(product_names)

    def is_unsourced(segment: str) -> bool:
        return not _extract_doses(_without_pack_sizes(segment, pack_sizes)) <= sourced

    if not any(is_unsourced(seg) for line in response_text.splitlines() for seg in _split_segments(line)):
        return response_text

    cleaned = _remove_flagged_segments(_drop_in_parentheses(response_text, is_unsourced), is_unsourced)
    return (
        f"{cleaned}\n\n⚠️ Đã lược bỏ liều lượng chưa có nguồn kiểm chứng. "
        "Hãy đọc nhãn thuốc hoặc hỏi Kỹ sư nông nghiệp trước khi pha."
    )


def keep_resolved_dosage_only(medicine: Dict[str, Any]) -> Dict[str, Any]:
    """
    Thuốc đã có liều riêng theo bệnh / cây thì bỏ liều bao bì chung (TASK-32), để LLM không đọc nhầm
    và liều bao bì không được tính là nguồn kiểm chứng. Không có liều riêng thì giữ nguyên.
    """
    resolved = medicine.get("resolved_usage")
    if not isinstance(resolved, dict) or resolved.get("scope") not in ("DISEASE", "PLANT"):
        return medicine
    if not (resolved.get("dosage_instruction") or resolved.get("dose_text")):
        return medicine
    return {**medicine, "dosage_instruction": ""}


def pre_filter_medicines(
    medicines: List[Dict[str, Any]],
    harvest_days_left: Optional[int]
) -> Tuple[List[Dict[str, Any]], bool, List[str]]:
    """
    Chốt chặn tiền lọc bằng Code (Hard Pre-Filter - Không phụ thuộc LLM):
    1. Lọc sạch thuốc cấm (is_allowed = false hoặc tên/hoạt chất thuộc danh mục cấm).
    2. Nếu harvest_days_left is None: mặc định giả định harvest_days_left = 0
       (kịch bản bảo thủ tối đa -> chặn toàn bộ thuốc hóa học, chỉ cho phép sinh học).
    3. Loại bỏ thuốc hóa học nếu phi_days >= harvest_days_left (vi phạm thời gian cách ly).
    
    Returns:
        (filtered_medicines, had_phi_violation, blocked_reasons)
    """
    effective_harvest_days = 0 if harvest_days_left is None else harvest_days_left
    had_phi_violation = False
    blocked_reasons: List[str] = []
    filtered: List[Dict[str, Any]] = []

    for med in medicines:
        name = str(med.get("name") or med.get("product_name") or "").strip()
        active_ing = str(med.get("active_ingredient", "")).strip().lower()
        name_lower = name.lower()
        # Thiếu dữ liệu an toàn thì coi như không an toàn (fail-closed)
        is_allowed = bool(med.get("is_allowed", False))
        raw_phi_days = med.get("phi_days")
        medicine_type = str(med.get("medicine_type", "Hóa học")).strip()

        # 1. Kiểm tra thuốc cấm (quét cả tên thương phẩm lẫn hoạt chất)
        banned_terms = get_banned_terms()
        is_banned = (
            not is_allowed
            or any(_contains_term(active_ing, banned) for banned in banned_terms)
            or any(_contains_term(name_lower, banned) for banned in banned_terms)
        )
        if is_banned:
            reason = f"Thuốc '{name}' bị chặn vì thuộc danh mục hóa chất cấm lưu hành tại Việt Nam."
            logger.warning(f"[Guardrail] {reason}")
            blocked_reasons.append(reason)
            continue

        # 2. Vật tư canh tác (lưới, bẫy dính...) không phải thuốc, không có PHI (TASK-15 mục 5.5).
        # So khớp đúng chuỗi loại; thuốc hóa học/sinh học thiếu PHI vẫn bị coi là 999 ngày (fail-closed) ở dưới.
        if medicine_type == FARMING_SUPPLY_TYPE:
            filtered.append(med)
            continue

        # 3. Kiểm tra an toàn thời gian cách ly (PHI)
        # Chỉ chế phẩm sinh học PHI=0 mới dùng được khi không rõ ngày thu hoạch hoặc thu hoạch ngay
        phi_days = 999 if raw_phi_days is None else int(raw_phi_days)
        is_safe_biological = medicine_type.lower() == "sinh học" and phi_days == 0
        if not is_safe_biological and (harvest_days_left is None or effective_harvest_days <= phi_days):
            had_phi_violation = True
            days_label = "chưa rõ" if harvest_days_left is None else f"{effective_harvest_days} ngày"
            reason = (
                f"Thuốc '{name}' (PHI = {phi_days} ngày) bị chặn vì vi phạm thời gian cách ly "
                f"(ngày thu hoạch còn lại: {days_label})."
            )
            logger.warning(f"[Guardrail] {reason}")
            blocked_reasons.append(reason)
            continue

        # Thuốc an toàn (Sinh học PHI=0 hoặc thuốc đáp ứng đủ thời gian cách ly)
        filtered.append(med)

    return filtered, had_phi_violation, blocked_reasons


REPEATED_PHI_NOTE = "Như Lavi đã báo ở trên, thuốc cần cách ly từ {days} ngày trở lên vẫn chưa kịp ngày hái, bạn đừng phun nhé."


def _names_medicine(text: str, medicine: Dict[str, Any]) -> bool:
    return any(_contains_term(text, term) for term in _medicine_terms(medicine))


def _harvest_label(harvest_days_left: Optional[int]) -> str:
    if harvest_days_left is None:
        return "Chưa rõ ngày thu hoạch nên hệ thống áp dụng mức an toàn cao nhất."
    if harvest_days_left <= 0:
        return "Bạn sắp hái rồi."
    return f"Nông sản dự kiến thu hoạch trong {harvest_days_left} ngày tới."


def already_warned(history: List[Dict[str, Any]], harvest_days_left: Optional[int]) -> bool:
    """Ô đỏ đã hiện trong cuộc trò chuyện này với đúng ngày hái này. Đổi ngày hái, đổi vườn thì báo lại."""
    label = _harvest_label(harvest_days_left)
    return any(
        PHI_WARNING_TITLE in str(h.get("content") or "") and label in str(h.get("content") or "").split(PHI_WARNING_TITLE, 1)[1]
        for h in history or []
    )


def _close_dangling_intro(text: str, original: str) -> str:
    """Câu dẫn "...trong lúc này:" mà các mục bên dưới vừa bị gỡ hết thì bỏ luôn. Tiêu đề có đoạn văn theo sau thì giữ."""
    def intros(body: str) -> Set[str]:
        lines = [item for item in body.split("\n") if item.strip()]
        return {
            line.strip() for line, following in zip(lines, [*lines[1:], ""])
            if line.rstrip().rstrip("*").endswith(":") and _LIST_ITEM_START.match(following)
        }

    lost = intros(original) - intros(text)
    kept = "\n".join(line for line in text.split("\n") if line.strip() not in lost)
    return re.sub(r"\n{3,}", "\n\n", kept).strip()


def post_filter_response(
    response_text: str,
    harvest_days_left: Optional[int],
    had_phi_violation: bool = False,
    blocked_medicines: Optional[List[Dict[str, Any]]] = None,
    allowed_medicines: Optional[List[Dict[str, Any]]] = None,
    user_query: Optional[str] = None,
    name_excluded: bool = False,
    warned_before: bool = False,
) -> str:
    """
    Chốt chặn hậu kiểm bằng Code (Hard Post-Filter):
    Đối chiếu văn bản của LLM với danh mục thuốc cấm, danh mục PHI và kết quả tiền lọc của kho thuốc.
    PHI của kho (allowed/blocked) được ưu tiên hơn danh mục PHI viết sẵn.
    Nếu phát hiện vi phạm:
    - Gỡ câu nhắc thuốc vi phạm và các câu liều lượng hóa học còn sót lại.
    - Chèn cảnh báo đỏ: ⛔ NGUY CƠ TỒN DƯ THUỐC BVTV.
    - Bổ sung hướng dẫn sinh học thay thế an toàn.
    """
    effective_harvest_days, allowed_terms, phi_terms, banned_terms, forbidden_terms = build_filter_terms(
        harvest_days_left=harvest_days_left,
        blocked_medicines=blocked_medicines,
        allowed_medicines=allowed_medicines,
    )
    response_text = redact_system_prompt_leak(response_text)
    # Khối cảnh báo do hệ thống viết ở lần lọc trước (có nêu tên thuốc bị chặn) không bị lọc lại
    system_tail = ""
    if PHI_WARNING_TITLE in response_text:
        head, sep, tail = response_text.partition(PHI_WARNING_TITLE)
        response_text, system_tail = head.rstrip(), sep + tail
    banned_detected = any(_contains_term(response_text, term) for term in banned_terms)
    phi_detected = any(_contains_term(response_text, term) for term in phi_terms)
    # Nông dân tự nhắc tới chất cấm ("xịt Furadan được không?"): nói rõ tên chất bị cấm (TASK-19)
    asked_banned = find_banned_substances(user_query or "")

    modified_text = response_text
    blocked_sentences: List[str] = []
    if phi_detected:
        blocked_sentences = blocked_product_sentences(
            response_text, harvest_days_left, blocked_medicines, phi_terms, allowed_terms
        )
    if banned_detected or phi_detected:
        modified_text = _remove_flagged_segments(
            modified_text,
            lambda seg: any(_contains_term(seg, term) for term in forbidden_terms)
        )
        # Câu liều lượng đứng riêng ("Pha 50g cho bình 16L") vẫn là đơn thuốc hóa học vừa bị gỡ
        modified_text = _remove_flagged_segments(
            modified_text,
            lambda seg: _DOSE_PATTERN.search(seg) is not None
            and not _BIOLOGICAL_PATTERN.search(seg)
            and not any(_contains_term(seg, term) for term in allowed_terms)
        )

    # Gỡ hết các mục bên dưới thì câu dẫn "...trong lúc này:" thành câu cụt
    if modified_text != response_text:
        modified_text = _close_dangling_intro(modified_text, response_text)
        modified_text = modified_text[:1].upper() + modified_text[1:]

    # UAT2 P1-3: hỏi đích danh thuốc bị chặn -> mở đầu bằng câu trả lời thẳng do hệ thống viết
    answers = direct_answer_for_blocked_question(
        user_query, harvest_days_left, blocked_medicines, phi_terms, allowed_terms, asked_banned
    )
    direct_lines = [line for line in answers if line not in modified_text]
    # Lần chấm 24/12 (ADV-11): hỏi đích danh thuốc không kịp ngày hái mà ô đỏ lúc có lúc không, tùy AI có nhắc lại tên thuốc.
    # Dòng đầu là câu về chất cấm (nếu có), đã có khối cảnh báo riêng.
    asked_blocked = harvest_days_left is not None and len(answers) > (1 if asked_banned else 0)
    if asked_blocked and not blocked_sentences:
        blocked_sentences = blocked_product_sentences(
            user_query or "", harvest_days_left, blocked_medicines, phi_terms, allowed_terms
        )
    if direct_lines:
        modified_text = "\n".join([*direct_lines, "", modified_text]).strip()

    warning_blocks = []

    if asked_banned:
        warning_blocks.append(banned_question_warning(asked_banned))
    elif banned_detected:
        # Không lặp lại tên hoạt chất cấm trong câu cảnh báo (tên do AI tự đưa ra, không phải người dùng hỏi)
        warning_blocks.append(
            "⛔ CẢNH BÁO AN TOÀN BẢO VỆ THỰC VẬT: Hệ thống đã gỡ đề xuất có hoạt chất bị cấm "
            "theo quy định của Cục Trồng trọt & BVTV. Tuyệt đối không sử dụng."
        )

    # Kho có thuốc bị loại nhưng người dùng chỉ hỏi chế phẩm sinh học và câu trả lời không nhắc thuốc vi phạm:
    # cảnh báo tồn dư sẽ làm nông dân tưởng chế phẩm sinh học không an toàn
    if system_tail:
        pass  # đã có khối cảnh báo của hệ thống từ lần lọc trước: giữ nguyên, không viết lại
    # Web thật 24/12: hỏi "bệnh này là sao" mà cũng hiện ô đỏ. Câu trả lời không nhắc thuốc vi phạm thì chỉ cảnh báo khi người
    # dùng đang hỏi thuốc, cách chữa, và chỉ một lần trong cuộc trò chuyện.
    elif phi_detected and warned_before and _has_letters(modified_text) and harvest_days_left is not None and not direct_lines and not asked_banned:
        # Đã báo đủ trong cuộc trò chuyện với đúng ngày hái này: nhắc một câu, không lặp lại cả khung đỏ
        modified_text = f"{modified_text.rstrip()}\n\n{REPEATED_PHI_NOTE.format(days=max(effective_harvest_days, 0))}".strip()
    elif phi_detected or asked_blocked or (
        had_phi_violation and not _asks_biological_only(user_query)
        and (user_query is None or (asks_cure(user_query) and not warned_before and harvest_days_left is not None))
    ):
        harvest_label = _harvest_label(harvest_days_left)
        # Chưa biết ngày hái thì mọi thuốc đều bị loại: không liệt kê tên, chỉ nhắc chung như cũ.
        # Câu trả lời soạn sẵn (offline) cũng không bật, vì ở đó không ai hỏi tới thuốc nào.
        if name_excluded and not blocked_sentences and harvest_days_left is not None:
            blocked_sentences = excluded_product_sentences(blocked_medicines, harvest_days_left)
        blocked_lines = "".join(f"- {sentence}\n" for sentence in blocked_sentences)
        # Web thật 26/12: "các thuốc khác vẫn kịp ngày hái" mà không nêu thuốc nào, nông dân tưởng mua đại cũng được.
        # Chỉ nói câu này khi câu trả lời đã nêu tên thuốc dùng được.
        others_fit = harvest_days_left is not None and any(
            _names_medicine(modified_text, m) for m in allowed_medicines or [])
        # Câu trả lời đã dặn cắt lá và chế phẩm sinh học thì không chép lại lần nữa
        has_advice = re.search(r"tiêu hủy|tiêu huỷ|cắt tỉa|cắt bỏ|thu gom", modified_text, re.IGNORECASE) and _BIOLOGICAL_PATTERN.search(modified_text)
        advice = "" if has_advice else (
            f"🌿 GIẢI PHÁP AN TOÀN THAY THẾ:\n"
            f"- Cắt tỉa, thu gom và tiêu hủy ngay các lá/cành/quả bị nhiễm bệnh để tránh lây lan.\n"
            f"- Nếu cần phun, chỉ dùng loại ghi \"không cần cách ly\" trên nhãn hoặc thẻ sản phẩm, "
            f"hoặc thu hoạch sớm nếu nông sản đã đạt độ chín thương phẩm."
        )
        warning_blocks.append((
            f"{PHI_WARNING_TITLE} (KHÔNG KỊP THỜI GIAN CÁCH LY TRƯỚC NGÀY HÁI):\n"
            f"{harvest_label} "
            f"Hệ thống đã loại các đề xuất thuốc có thời gian cách ly không kịp trước ngày thu hoạch.\n"
            f"{blocked_lines}"
            + ("Các thuốc khác Lavi tìm được trong cửa hàng vẫn kịp ngày hái.\n" if others_fit else "")
            + advice
        ).rstrip())

    elif had_phi_violation and harvest_days_left is None and asks_cure(user_query) and not asked_banned and not re.search(
        r"thu hoạch|(?<!\w)hái(?!\w)", modified_text, re.IGNORECASE
    ):
        # Chưa biết ngày hái thì chưa thể nói "không kịp": hỏi một câu thường, không bật ô đỏ
        modified_text = f"{modified_text.rstrip()}\n\nBạn cho Lavi biết còn mấy ngày nữa hái để chọn thuốc kịp thời gian cách ly nhé."

    if system_tail:
        warning_blocks.append(system_tail)
    if warning_blocks:
        modified_text = "\n\n".join(block for block in [modified_text, *warning_blocks] if block)

    return modified_text


def apply_hitl_tag(response_text: str) -> str:
    """
    Đảm bảo 100% các khuyến nghị chuyên môn của Agent đều mang nhãn
    [DRAFT_RECOMMENDATION] theo nguyên tắc Human-in-the-Loop.
    """
    text = response_text.strip()
    if text.startswith(DRAFT_RECOMMENDATION_TAG):
        return text
    return f"{DRAFT_RECOMMENDATION_TAG} {text}"
