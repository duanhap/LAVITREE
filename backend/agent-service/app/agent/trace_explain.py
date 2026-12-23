"""
Câu chữ cho khung "bước tra cứu" mà nông dân đọc dưới câu trả lời của Lavi.

Gemini gọi công cụ thường không kèm chữ nào, nên trước đây mọi dòng suy nghĩ đều là "Lavi cần tra thêm
thông tin cho chắc." và mọi kết quả là "Đã có kết quả.". Ở đây dựng câu bằng mẫu, từ các công cụ mô hình
định gọi, tham số của chúng và những gì đã biết (cây, bệnh, nơi trồng, số ngày còn lại tới khi hái).
Không gọi thêm mô hình. Trang quản trị vẫn xem dữ liệu thô như cũ.

An toàn: câu tóm tắt không bao giờ nêu liều, và chỉ nêu tên thuốc bị chặn / chất cấm khi đi kèm
"không kịp" / "bị cấm" (kiểm lại bằng cùng bộ từ khóa của chốt chặn câu trả lời).
"""

import re
from typing import Any, Dict, Iterable, List, Optional, Sequence

from app.agent.disease_mentions import _DISEASE_NAMES
from app.agent.guardrails import (
    _DOSE_PATTERN,
    _contains_term,
    build_filter_terms,
    contains_system_prompt_leak,
    humanize_disease_codes,
)

# Tên cây theo tiền tố mã lớp ảnh (14 cây của mô hình)
_PLANT_BY_PREFIX: Dict[str, str] = {
    "Apple": "táo",
    "Blueberry": "việt quất",
    "Cherry_(including_sour)": "anh đào",
    "Corn_(maize)": "ngô",
    "Grape": "nho",
    "Orange": "cam",
    "Peach": "đào",
    "Pepper,_bell": "ớt chuông",
    "Potato": "khoai tây",
    "Raspberry": "mâm xôi",
    "Soybean": "đậu nành",
    "Squash": "bí",
    "Strawberry": "dâu tây",
    "Tomato": "cà chua",
}

# Hậu tố mã bệnh -> tên ngắn quen thuộc (lấy tên đầu tiên trong bảng nhận diện tên bệnh)
_DISEASE_BY_SUFFIX: Dict[str, str] = {}
for _phrase, _suffix in _DISEASE_NAMES:
    _DISEASE_BY_SUFFIX.setdefault(_suffix, _phrase)

TOOL_ACTION_LABELS: Dict[str, str] = {
    "lookup_disease_knowledge": "Tra sổ tay về bệnh và cách chữa",
    "check_weather_risk": "Xem dự báo thời tiết ở vườn",
    "query_pesticide_store": "Tìm thuốc phù hợp trong cửa hàng",
    "verify_phi_safety": "Kiểm tra số ngày phải chờ sau khi phun mới được hái",
    "lookup_farmer_history": "Xem lại các lần khám lá trước của bạn",
    "list_my_care_plans": "Xem các kế hoạch chăm vườn của bạn",
    "get_care_plan": "Mở kế hoạch chăm vườn",
    "edit_care_plan": "Soạn thay đổi cho kế hoạch",
    "propose_care_plan_change": "Soạn đề xuất đổi kế hoạch để bạn duyệt",
    "suggest_care_schedule": "Xếp lịch làm việc theo thời tiết",
}
GENERIC_ACTION_LABEL = "Tra thêm thông tin"
GENERIC_THOUGHT = "Lavi cần tra thêm thông tin cho chắc."
GENERIC_SUMMARY = "Đã có kết quả."

_ERROR_SUMMARIES: Dict[str, str] = {
    "lookup_disease_knowledge": "Chưa mở được sổ tay, Lavi trả lời thận trọng",
    "check_weather_risk": "Chưa lấy được dữ liệu thời tiết, Lavi dùng cách an toàn",
    "query_pesticide_store": "Chưa tra được cửa hàng thuốc, Lavi chỉ khuyên cách làm an toàn",
    "verify_phi_safety": "Chưa kiểm tra được thời gian cách ly, Lavi không gợi ý thuốc hóa học",
    "lookup_farmer_history": "Chưa xem được các lần khám lá trước",
    "list_my_care_plans": "Chưa mở được các kế hoạch của bạn",
    "get_care_plan": "Chưa mở được kế hoạch này",
    "edit_care_plan": "Chưa sửa được kế hoạch",
    "propose_care_plan_change": "Chưa soạn được đề xuất",
    "suggest_care_schedule": "Chưa xếp được lịch",
}
GENERIC_ERROR_SUMMARY = "Chưa lấy được dữ liệu, Lavi dùng cách an toàn"


# ------------------------------------------------------------------------------
# Tên cây / bệnh / kế hoạch
# ------------------------------------------------------------------------------

def plant_label(disease_code: Optional[str]) -> Optional[str]:
    if not disease_code or "___" not in disease_code:
        return None
    return _PLANT_BY_PREFIX.get(disease_code.split("___", 1)[0])


def disease_label(disease_code: Optional[str], names: Optional[Dict[str, str]] = None) -> Optional[str]:
    """Tên bệnh ngắn tiếng Việt ("mốc sương"); lá khỏe hoặc mã không biết tên thì None."""
    if not disease_code or "___" not in disease_code:
        return None
    suffix = disease_code.split("___", 1)[1]
    if suffix.lower() == "healthy":
        return None
    if suffix in _DISEASE_BY_SUFFIX:
        return _DISEASE_BY_SUFFIX[suffix]
    name = (names or {}).get(disease_code)
    if name and "___" not in name:
        short = re.sub(r"^\s*bệnh\s+", "", name.strip(), flags=re.IGNORECASE)
        return short[:1].lower() + short[1:] if short else None
    return None


def _plan_title(ctx: Dict[str, Any], plan_id: Any = None) -> Optional[str]:
    plan = ctx.get("care_plan") or {}
    title = (plan.get("title") or "").strip()
    if not title:
        return None
    if plan_id and plan.get("id") and str(plan.get("id")) != str(plan_id):
        return None
    return title


def _hours_phrase(hours: Any) -> str:
    try:
        h = int(hours)
    except (TypeError, ValueError):
        h = 12
    if h >= 24:
        return f"{round(h / 24)} ngày tới"
    return f"{h} giờ tới"


def _location(args: Dict[str, Any], ctx: Dict[str, Any]) -> Optional[str]:
    from app.agent.react_agent import is_vague_location  # tránh import vòng

    for value in (args.get("location"), ctx.get("location")):
        if isinstance(value, str) and value.strip() and not is_vague_location(value):
            return value.strip()
    return None


# ------------------------------------------------------------------------------
# Dòng hành động
# ------------------------------------------------------------------------------

def describe_action(tool: str, args: Optional[Dict[str, Any]], ctx: Dict[str, Any]) -> str:
    """Một dòng việc Lavi đang làm, bằng lời thường: không tên hàm, không tham số thô."""
    args = args or {}
    names = ctx.get("disease_names") or {}
    if tool == "lookup_disease_knowledge":
        dis = disease_label(args.get("disease_code"), names)
        return f"Tra sổ tay cách chữa {dis}" if dis else TOOL_ACTION_LABELS[tool]
    if tool == "check_weather_risk":
        loc = _location(args, ctx)
        return f"Xem dự báo thời tiết ở {loc}" if loc else TOOL_ACTION_LABELS[tool]
    if tool == "query_pesticide_store":
        dis = disease_label(args.get("disease_code"), names)
        base = f"Tìm thuốc trị {dis} trong cửa hàng" if dis else TOOL_ACTION_LABELS[tool]
        return f"{base}, loại bám dính khi mưa" if args.get("require_rain_resistant") else base
    if tool == "verify_phi_safety":
        phi, harvest = args.get("phi_days"), args.get("harvest_days_left")
        if isinstance(phi, int) and isinstance(harvest, int):
            return f"Kiểm tra thuốc cách ly {phi} ngày có kịp trước ngày hái (còn {harvest} ngày)"
        return TOOL_ACTION_LABELS[tool]
    if tool in ("get_care_plan", "edit_care_plan", "suggest_care_schedule"):
        title = _plan_title(ctx, args.get("plan_id"))
        if title:
            verb = {
                "get_care_plan": "Mở kế hoạch",
                "edit_care_plan": "Sửa kế hoạch",
                "suggest_care_schedule": "Xếp lịch theo thời tiết cho kế hoạch",
            }[tool]
            return f"{verb} “{title}”"
        return TOOL_ACTION_LABELS[tool]
    return TOOL_ACTION_LABELS.get(tool, GENERIC_ACTION_LABEL)


# ------------------------------------------------------------------------------
# Dòng suy nghĩ
# ------------------------------------------------------------------------------

def _plan_phrase(tool: str, args: Dict[str, Any], ctx: Dict[str, Any]) -> str:
    """Cụm động từ ngắn để nối thành một câu: "tra sổ tay cách chữa", "xem mưa 12 giờ tới"…"""
    if tool == "lookup_disease_knowledge":
        return "tra sổ tay cách chữa"
    if tool == "check_weather_risk":
        return f"xem mưa {_hours_phrase(args.get('forecast_hours', 12))}"
    if tool == "query_pesticide_store":
        return "tìm thuốc kịp cách ly" if ctx.get("harvest_days") is not None else "tìm thuốc trong cửa hàng"
    if tool == "verify_phi_safety":
        return "kiểm tra thuốc có kịp cách ly trước ngày hái không"
    if tool == "lookup_farmer_history":
        return "xem lại các lần khám lá trước"
    if tool == "list_my_care_plans":
        return "xem các kế hoạch của bạn"
    if tool == "get_care_plan":
        return "mở kế hoạch"
    if tool == "edit_care_plan":
        return "sửa kế hoạch"
    if tool == "propose_care_plan_change":
        return "soạn đề xuất để bạn duyệt"
    if tool == "suggest_care_schedule":
        return "xếp lịch phun theo thời tiết"
    return "tra thêm thông tin"


def _join_vn(parts: Sequence[str]) -> str:
    if len(parts) <= 1:
        return "".join(parts)
    return ", ".join(parts[:-1]) + ", rồi " + parts[-1]


def situation_sentence(ctx: Dict[str, Any]) -> str:
    """ "Bạn hỏi về cà chua bị mốc sương ở Hà Nội, còn 14 ngày nữa hái." (bỏ phần chưa biết)."""
    code = ctx.get("disease_code")
    plant = plant_label(code) or ctx.get("plant_name")
    dis = disease_label(code, ctx.get("disease_names"))
    subject = ""
    if plant and dis:
        subject = f"{plant} bị {dis}"
    elif dis:
        subject = f"bệnh {dis}"
    elif plant:
        subject = str(plant)
    loc = _location({}, ctx)
    harvest = ctx.get("harvest_days")
    pieces: List[str] = []
    if subject:
        pieces.append(f"Bạn hỏi về {subject}" + (f" ở {loc}" if loc else ""))
    elif loc:
        pieces.append(f"Vườn của bạn ở {loc}")
    if isinstance(harvest, int):
        when = "hôm nay là hái" if harvest <= 0 else f"còn {harvest} ngày nữa hái"
        pieces.append(when if pieces else when[:1].upper() + when[1:])
    return (", ".join(pieces) + ".") if pieces else ""


def build_thought(calls: Iterable[Dict[str, Any]], ctx: Dict[str, Any], first_turn: bool = True) -> str:
    """Một câu nói Lavi sẽ làm gì, theo đúng thứ tự công cụ mô hình gọi."""
    phrases: List[str] = []
    for call in calls:
        phrase = _plan_phrase(call.get("fn_name") or "", call.get("fn_args") or {}, ctx)
        if phrase not in phrases:
            phrases.append(phrase)
    if not phrases:
        return GENERIC_THOUGHT
    plan = _join_vn(phrases)
    if first_turn:
        lead = situation_sentence(ctx)
        return f"{lead} Lavi sẽ {plan}.".strip()
    return f"Lavi tra tiếp: {plan}."


_MD = re.compile(r"[*_`#>]+")


def clean_model_thought(text: str, ctx: Dict[str, Any]) -> Optional[str]:
    """
    Chữ Gemini gửi kèm lệnh gọi công cụ: bỏ markdown, rút gọn, đổi mã bệnh sang tên. Trả None nếu không dùng
    được (lộ tên hàm / hướng dẫn nội bộ, nêu liều, hay nêu thuốc bị chặn mà không nói "không kịp"/"bị cấm").
    """
    raw = text or ""
    if contains_system_prompt_leak(raw) or re.search(r"\b[a-z]+_[a-z_]+\b", raw):
        return None
    t = humanize_disease_codes(raw, ctx.get("disease_names"))
    t = re.sub(r"\s+", " ", _MD.sub("", t)).strip()
    if len(t) < 8:
        return None
    if len(t) > 240:
        cut = max(t.rfind(". ", 0, 240), t.rfind("; ", 0, 240))
        t = (t[: cut + 1] if cut > 60 else t[:237].rstrip() + "…").strip()
    return guard_text(t, ctx)


# ------------------------------------------------------------------------------
# Tóm tắt kết quả
# ------------------------------------------------------------------------------

def _int(value: Any) -> Optional[int]:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return int(value)
    return None


def _summarize_weather(args: Dict[str, Any], data: Dict[str, Any], ctx: Dict[str, Any]) -> str:
    if data.get("skipped"):
        return "Chưa biết vườn ở đâu nên Lavi chưa xem thời tiết"
    period = _hours_phrase(data.get("forecast_hours") or args.get("forecast_hours") or 12)
    loc = (data.get("location") or _location(args, ctx) or "").strip()
    where = f" ở {loc}" if loc else ""
    prob = _int(data.get("rainfall_probability_percent"))
    humid = _int(data.get("humidity_percent"))
    if data.get("is_rain") or (prob is not None and prob >= 60):
        text = f"{period[:1].upper()}{period[1:]}{where} có thể mưa" + (f" ({prob}%)" if prob is not None else "")
        text += ", nên chưa phun"
    elif prob is not None and prob >= 30:
        text = f"{period[:1].upper()}{period[1:]}{where} có khả năng mưa {prob}%"
    else:
        dry = "không mưa" if humid is not None and humid >= 85 else "khô ráo"
        text = f"{period[:1].upper()}{period[1:]}{where} {dry}" + (f" (khả năng mưa {prob}%)" if prob is not None else "")
    if humid is not None and humid >= 85:
        text += f", độ ẩm cao {humid}%, nấm bệnh dễ phát"
    if data.get("is_simulated"):
        text += " (số liệu mẫu)"
    return text


def _summarize_store(args: Dict[str, Any], data: Dict[str, Any], ctx: Dict[str, Any]) -> str:
    note = str(data.get("note") or "")
    if "KHÔNG CHẮC CHẮN" in note:
        return "Ảnh chưa nhận diện chắc chắn nên Lavi chưa tìm thuốc"
    if data.get("skipped"):
        return "Bệnh này là của cây khác nên Lavi chưa tìm thuốc"
    allowed = len(data.get("items") or [])
    blocked = int(ctx.get("store_blocked_count") or 0)
    found = allowed + blocked
    dis = disease_label(args.get("disease_code") or data.get("disease_code"), ctx.get("disease_names"))
    sample = " (danh mục mẫu)" if data.get("is_fallback") else ""
    if found == 0:
        return f"Cửa hàng chưa có thuốc trị {dis}{sample}" if dis else f"Cửa hàng chưa có thuốc phù hợp{sample}"
    harvest = ctx.get("harvest_days")
    if harvest is None:
        if blocked:
            return f"Tìm được {found} thuốc; chưa biết ngày hái nên Lavi chỉ giữ {allowed} thuốc an toàn{sample}"
        return f"Tìm được {found} thuốc{sample}"
    if blocked == 0:
        return f"Tìm được {found} thuốc, cả {found} thuốc kịp cách ly trước ngày hái{sample}"
    if allowed == 0:
        return f"Tìm được {found} thuốc, không thuốc nào kịp cách ly trước ngày hái{sample}"
    return f"Tìm được {found} thuốc, {allowed} thuốc kịp cách ly trước ngày hái{sample}"


def _medicine_name_for_phi(phi: int, ctx: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Tên thuốc khi chỉ có đúng một thuốc đã tra có số ngày cách ly này (không đoán khi có nhiều thuốc)."""
    meds = [m for m in (ctx.get("allowed_medicines") or []) + (ctx.get("blocked_medicines") or [])
            if _int(m.get("phi_days")) == phi and (m.get("name") or "").strip()]
    names = {m["name"].strip() for m in meds}
    if len(names) != 1:
        return None
    return meds[0]


def _summarize_phi(args: Dict[str, Any], data: Dict[str, Any], ctx: Dict[str, Any]) -> str:
    phi = _int(data.get("phi_days", args.get("phi_days")))
    harvest = _int(data.get("harvest_days_left", args.get("harvest_days_left")))
    if data.get("risk_level") == "NOT_APPLICABLE" or phi is None:
        return "Chưa có số ngày cách ly: chỉ vật tư canh tác mới không phải chờ"
    verdict = "dùng được" if data.get("is_safe") else "không kịp, không dùng"
    tail = f" cần cách ly {phi} ngày, còn {harvest} ngày nữa hái: {verdict}"
    med = _medicine_name_for_phi(phi, ctx)
    if med:
        named = f"{med['name'].strip()}{tail}"
        if guard_text(named, ctx):
            return named
    return f"Thuốc{tail}"


def _summarize_knowledge(args: Dict[str, Any], data: Dict[str, Any], ctx: Dict[str, Any]) -> str:
    total = _int(data.get("total_found"))
    if total is None:
        total = len(data.get("citations") or [])
    dis = disease_label(args.get("disease_code") or data.get("disease_code"), ctx.get("disease_names"))
    about = f" về {dis}" if dis else ""
    if total <= 0:
        return f"Chưa tìm thấy tài liệu{about}, Lavi trả lời thận trọng"
    orgs = []
    for c in data.get("citations") or []:
        org = (c.get("organization") or "").strip()
        if org and org not in orgs:
            orgs.append(org)
    text = f"Có {total} tài liệu{about}"
    if 0 < len(orgs) <= 2:
        text += f" ({', '.join(orgs)})"
    return text


def _summarize_history(data: Dict[str, Any]) -> str:
    if data.get("is_authenticated") is False:
        return "Bạn chưa đăng nhập nên chưa có lịch sử khám lá"
    records = data.get("records") or []
    if not records:
        return "Chưa có lần khám lá nào trước đây"
    last = str(records[0].get("disease_name") or "").strip()
    text = f"Có {len(records)} lần khám lá trước"
    if last and "___" not in last:
        text += f", gần nhất: {last}"
    return text


def _summarize_plans(tool: str, data: Dict[str, Any]) -> str:
    if data.get("is_authenticated") is False or data.get("status") == "UNAUTHENTICATED":
        return "Cần đăng nhập để xem và sửa kế hoạch"
    if tool == "list_my_care_plans":
        total = _int(data.get("total")) or 0
        return f"Bạn có {total} kế hoạch đang theo dõi" if total else "Bạn chưa có kế hoạch nào đang theo dõi"
    if tool == "get_care_plan":
        if not data.get("found"):
            return "Không tìm thấy kế hoạch này trong tài khoản"
        plan = data.get("plan") or {}
        title = (plan.get("title") or "").strip()
        text = f"Đã mở kế hoạch “{title}”" if title else "Đã mở kế hoạch"
        days = _int(plan.get("days_to_harvest"))
        if days is not None and days >= 0:
            text += f", còn {days} ngày nữa hái"
        elif not plan.get("harvest_date"):
            text += ", chưa có ngày hái"
        return text
    status = data.get("status")
    if tool == "edit_care_plan":
        if status == "APPLIED":
            title = (data.get("plan_title") or "").strip()
            return f"Đã cập nhật kế hoạch “{title}”" if title else "Đã cập nhật kế hoạch"
        if status == "PROPOSAL_REQUIRED":
            return "Thay đổi này cần bạn duyệt, Lavi soạn đề xuất"
        if status == "NOT_FOUND":
            return "Không tìm thấy kế hoạch này trong tài khoản"
        return "Chưa sửa được kế hoạch"
    # propose_care_plan_change / suggest_care_schedule
    if status == "PROPOSED":
        if tool == "suggest_care_schedule":
            steps = len(((data.get("preview") or {}).get("steps")) or [])
            if steps:
                return f"Đã xếp {steps} việc vào lịch, chờ bạn duyệt"
        return "Đã soạn đề xuất, chờ bạn duyệt"
    if status == "NO_STEPS":
        return "Chưa xếp được việc nào vào lịch, Lavi giải thích lý do"
    if status == "BLOCKED_GUARDRAIL":
        return "Đề xuất có thuốc không an toàn nên hệ thống đã chặn"
    if status == "NOT_FOUND":
        return "Không tìm thấy kế hoạch này trong tài khoản"
    return "Chưa soạn được đề xuất, cần bạn nói rõ thêm"


def summarize_observation(
    tool: str,
    args: Optional[Dict[str, Any]],
    data: Any,
    ctx: Dict[str, Any],
    is_error: bool = False,
) -> str:
    """Một câu ngắn tiếng Việt nói công cụ tìm được gì. Lỗi thì nói chưa lấy được và Lavi làm cách an toàn."""
    args = args or {}
    if is_error or not isinstance(data, dict) or (set(data) == {"error"}):
        return _ERROR_SUMMARIES.get(tool, GENERIC_ERROR_SUMMARY)
    try:
        if tool == "check_weather_risk":
            text = _summarize_weather(args, data, ctx)
        elif tool == "query_pesticide_store":
            text = _summarize_store(args, data, ctx)
        elif tool == "verify_phi_safety":
            text = _summarize_phi(args, data, ctx)
        elif tool == "lookup_disease_knowledge":
            text = _summarize_knowledge(args, data, ctx)
        elif tool == "lookup_farmer_history":
            text = _summarize_history(data)
        elif tool in ("list_my_care_plans", "get_care_plan", "edit_care_plan",
                      "propose_care_plan_change", "suggest_care_schedule"):
            text = _summarize_plans(tool, data)
        else:
            text = GENERIC_SUMMARY
    except Exception:  # dữ liệu lạ không được làm hỏng lượt trả lời
        text = GENERIC_SUMMARY
    return guard_text(text, ctx) or GENERIC_SUMMARY


# ------------------------------------------------------------------------------
# Chốt chặn chung cho chữ trong khung bước tra cứu
# ------------------------------------------------------------------------------

_BLOCKED_OK = re.compile(r"không kịp|bị cấm|chất cấm", re.IGNORECASE)


def guard_text(text: str, ctx: Dict[str, Any]) -> Optional[str]:
    """
    None nếu câu nêu liều, hoặc nêu thuốc bị chặn (không kịp cách ly / chất cấm) mà không kèm "không kịp"
    hay "bị cấm". Dùng cùng bộ từ khóa với chốt chặn câu trả lời.
    """
    if not text:
        return None
    if _DOSE_PATTERN.search(text):
        return None
    _, _, phi_terms, banned_terms, _ = build_filter_terms(
        harvest_days_left=ctx.get("harvest_days"),
        blocked_medicines=ctx.get("blocked_medicines"),
        allowed_medicines=ctx.get("allowed_medicines"),
    )
    mentions = any(_contains_term(text, term) for term in set(phi_terms) | set(banned_terms))
    if mentions and not _BLOCKED_OK.search(text):
        return None
    return text
