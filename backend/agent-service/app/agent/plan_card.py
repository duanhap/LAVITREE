"""
Thẻ kế hoạch Lavi vừa soạn mà người dùng chưa bấm Áp dụng (UAT 23/12).

Bác Sáu nhắn "đổi sang ridomil trong kế hoạch", Lavi đáp "đã cập nhật kế hoạch" nhưng thẻ vẫn như cũ. Ở đây nhớ nội dung
thẻ của cuộc trò chuyện để soạn lại đúng thẻ đó, và chặn câu nói đã đổi khi lượt này không tạo hay sửa gì.
"""
import json
import re
import threading
from collections import OrderedDict
from datetime import date
from typing import Any, Dict, List, Optional, Tuple, Sequence

from app.agent.harvest_text import extract_harvest_days_from_text
from app.agent.plan_intent import MEDICINE_NOT_CHOSEN
from app.agent.place_text import own_place_from_text, place_from_text, same_place
from app.agent.plan_autoattach import fold_text

_MAX_CARDS = 500
_lock = threading.Lock()
_cards: "OrderedDict[Tuple[str, str], Dict[str, Any]]" = OrderedDict()
_edits: "OrderedDict[Tuple[str, str], Tuple[str, List[Dict[str, Any]]]]" = OrderedDict()

_CHANGE = re.compile(
    r"(?<!\w)(?:"
    r"(?:doi|thay)(?: het| lai| giup| cho| toi| tui| minh)* (?:sang|qua|thanh|bang|thuoc|loai|ngay|buoc|viec|lich)"
    r"|chuyen (?:sang|qua)"
    r"|(?:bo|xoa|them)(?: bot| di| giup| mot| 1| cho| toi| tui| minh)* (?:buoc|viec|phun|thuoc|lan|ngay)"
    r"|(?:khong|khoi|thoi) (?:phun|xit)(?: thuoc)? nua"
    r"|sua(?: lai)? (?:the|ke hoach|ngay|buoc|viec|lich)"
    r"|(?:lui|doi) (?:ngay|lich|viec)"
    r")(?!\w)"
)
# Dời việc mà không nói chữ "đổi": "ngày 27 phun nha", "phun ngày 27", "tỉa lá trước rồi mới phun" (web thật 23/12)
_MOVE = re.compile(
    r"(?<!\w)(?:"
    r"(?:ngay \d{1,2}(?:/\d{1,2})?|mai|mot|thu (?:hai|ba|tu|nam|sau|bay)|chu nhat) (?:moi |hay |hang )?(?:phun|xit|tia|cat|bon)"
    r"|(?:phun|xit|tia|cat|bon)(?: \w+){0,2} (?:vao )?ngay \d{1,2}"
    r"|(?:tia|cat|don|ngat)(?: \w+){0,3} truoc (?:roi|xong)(?: \w+){0,2} (?:phun|xit)"
    r")(?!\w)"
)
# Hỏi ý kiến chứ chưa nhờ đổi
_ONLY_ASKING = re.compile(r"(?<!\w)(?:co nen|vi sao|tai sao|sao phai|khi nao|bao lau|the nao|cach nao|bao gio)(?!\w)")
_CLAIMS_CHANGE = re.compile(
    r"(?<!\w)(?:đã|vừa)\s+(?:tự động\s+)?(?:cập nhật|đổi|chuyển|thay|sửa|điều chỉnh|thêm|bỏ|dời)(?!\w)[^.!?\n]{0,120}?(?<!\w)(?:kế hoạch|thẻ|lịch|vị trí|địa điểm|nơi trồng)(?!\w)"
    r"|(?<!\w)(?:kế hoạch|thẻ|lịch)(?!\w)[^.!?\n]{0,160}?(?<!\w)đã được\s+(?:tự động\s+)?(?:cập nhật|đổi|chuyển|thay|sửa|điều chỉnh)(?!\w)",
    re.IGNORECASE,
)
_PRESS_APPLY = re.compile(r"(?<!\w)bấm\W+(?:vào\W+)?(?:nút\W+)?áp dụng(?!\w)", re.IGNORECASE)
CARD_NOT_CHANGED_NOTE = (
    "**Thẻ kế hoạch chưa đổi.** Bạn nhắn rõ điều muốn đổi, ví dụ \"đổi sang thuốc ...\" hoặc \"đổi ngày hái\", Lavi soạn lại thẻ cho bạn xem."
)


def remember_card(conversation_id: str, owner_id: Optional[str], operations: Any, waiting_sprays: Sequence[str] = (), follows_expert: bool = False) -> None:
    """Nhớ thẻ tạo kế hoạch mới nhất của cuộc trò chuyện (chỉ trong bộ nhớ, mất khi khởi động lại)."""
    card = next((op for op in operations or [] if isinstance(op, dict) and op.get("op") == "create_plan" and op.get("title")), None)
    if card is None or not conversation_id:
        return
    old = last_card(conversation_id, owner_id) or {}
    if old.get("title") == card.get("title") and not card.get("harvest_date"):
        waiting_sprays = waiting_sprays or old.get("sprays_waiting_harvest") or ()
    if waiting_sprays:
        card = {**card, "sprays_waiting_harvest": list(waiting_sprays)}
    if follows_expert or (old.get("title") == card.get("title") and old.get("follows_expert")):
        card = {**card, "follows_expert": True}
    with _lock:
        key = (conversation_id, owner_id or "")
        _cards.pop(key, None)
        _cards[key] = card
        while len(_cards) > _MAX_CARDS:
            _cards.popitem(last=False)


def remember_edit(conversation_id: str, owner_id: Optional[str], plan_id: Any, operations: Any) -> None:
    """Nhớ thẻ sửa kế hoạch đã lưu mà người dùng có thể chưa bấm Áp dụng."""
    ops = [op for op in operations or [] if isinstance(op, dict) and op.get("op") != "create_plan"]
    if not ops or not plan_id or not conversation_id:
        return
    with _lock:
        key = (conversation_id, owner_id or "")
        _edits.pop(key, None)
        _edits[key] = (str(plan_id), ops)
        while len(_edits) > _MAX_CARDS:
            _edits.popitem(last=False)


_ABOUT_SCHEDULE = re.compile(
    r"(?<!\w)(?:lam gi|viec gi|can lam|phai lam|co viec|viec tiep theo|viec nao|lich|ke hoach|ap dung|khi nao|bao gio|luc nao|hom nao|ngay nao|"
    r"doi|lui|tuan nay|tuan toi|hom nay|ngay mai|da doi|da luu)(?!\w)"
)


def asks_schedule(message: str) -> bool:
    """Chỉ nhắc đề xuất chưa lưu khi đang nói về lịch. Hỏi bệnh, hỏi thuốc mà cũng nhắc thì Lavi kể lại lịch thay vì trả lời (23/12)."""
    return bool(_ABOUT_SCHEDULE.search(fold_text(message)))


def pending_move_lines(conversation_id: Optional[str], owner_id: Optional[str], plan: Dict[str, Any]) -> List[str]:
    """
    Các lần dời ngày đã đề xuất mà kế hoạch thật vẫn ghi ngày cũ. Web thật 23/12: chưa bấm Áp dụng, hỏi "tuần này làm gì"
    thì Lavi viết "24/12: phun (theo lịch đã dời sang 26/12)". So với kế hoạch vừa đọc nên bấm Áp dụng rồi thì tự hết.
    """
    with _lock:
        plan_id, ops = _edits.get((conversation_id or "", owner_id or ""), ("", []))
    if not plan_id or plan_id != str(plan.get("id") or ""):
        return []
    steps = {str(s.get("id")): s for s in plan.get("steps") or [] if isinstance(s, dict)}
    lines = []
    for op in ops:
        step = steps.get(str(op.get("step_id")))
        old, new = str((step or {}).get("scheduled_date") or "")[:10], str(op.get("scheduled_date") or "")[:10]
        if op.get("op") != "update_step" or not step or not new or old == new:
            continue
        if str(step.get("status") or "TODO").upper() in ("DONE", "SKIPPED"):
            continue
        try:
            was = f"{date.fromisoformat(old):%d/%m/%Y}" if old else "chưa đặt ngày"
            lines.append(f"  + \"{step.get('title')}\": lịch thật vẫn là {was}, đề xuất dời sang {date.fromisoformat(new):%d/%m/%Y}.")
        except ValueError:
            continue
    if not lines:
        return []
    return [
        "- ĐỀ XUẤT DỜI NGÀY CHƯA ĐƯỢC LƯU (người dùng chưa bấm Áp dụng):", *lines,
        "  Kể việc thì ghi ĐÚNG MỘT ngày cho mỗi việc, là ngày của lịch thật; KHÔNG nói đã dời, KHÔNG ghi hai ngày trong cùng một việc. "
        "Cuối câu trả lời về lịch nhắc một câu riêng: việc này đang có đề xuất dời, bấm Áp dụng trên thẻ thì lịch mới đổi.",
    ]


def last_card(conversation_id: Optional[str], owner_id: Optional[str]) -> Optional[Dict[str, Any]]:
    with _lock:
        return _cards.get((conversation_id or "", owner_id or ""))


def card_harvest_days(card: Dict[str, Any], today: date) -> Optional[int]:
    try:
        return max(0, (date.fromisoformat(str(card.get("harvest_date"))[:10]) - today).days)
    except ValueError:
        return None


def prune_before_spray(fn_args: Dict[str, Any]) -> Dict[str, Any]:
    """
    Kế hoạch mới: tỉa, cắt lá bệnh xong mới phun, không phun rồi mới cắt bỏ lá vừa phun (web thật 23/12: phun 24, tỉa 26).
    Chỉ kéo việc tỉa sớm lên cùng ngày lần phun đầu, không dời ngày phun nên không đụng thời gian cách ly.
    """
    ops = []
    for op in fn_args.get("operations") or []:
        steps = op.get("steps") if isinstance(op, dict) and op.get("op") == "create_plan" else None
        if isinstance(steps, list) and all(isinstance(s, dict) for s in steps):
            days = [str(s.get("scheduled_date"))[:10] for s in steps if s.get("step_type") == "SPRAY" and s.get("scheduled_date")]
            first = min(days) if days else None
            late = [
                s for s in steps
                if first and s.get("step_type") == "CULTURAL" and str(s.get("scheduled_date") or "")[:10] > first
                and re.search(r"(?<!\w)(?:tia|cat|ngat|don)(?!\w)[^,.]*(?<!\w)(?:la|canh)(?!\w)", fold_text(str(s.get("title") or "")))
            ][:1]
            if late:
                rest = [s for s in steps if s is not late[0]]
                at = next(i for i, s in enumerate(rest) if s.get("step_type") == "SPRAY" and str(s.get("scheduled_date"))[:10] == first)
                rest.insert(at, {**late[0], "scheduled_date": first})
                op = {**op, "steps": [{k: v for k, v in s.items() if k != "step_order"} for s in rest]}
        ops.append(op)
    return {**fn_args, "operations": ops} if ops else fn_args


def asks_card_change(message: str) -> bool:
    text = fold_text(message)
    if _ONLY_ASKING.search(text):
        return False
    # "mai phun được không" là hỏi, "mai phun nha" là nhờ
    return bool(_CHANGE.search(text)) or (
        bool(_MOVE.search(text)) and "?" not in message and not re.search(r"(?<!\w)(?:khong|ko|hong|chua)(?!\w)", text)
    )


# "vườn này của tôi ở Thái Bình thì sao", "tôi ở Thái Bình mà": nói nơi trồng, khác với "Thái Bình có mưa không"
_OWN_PLACE = re.compile(r"(?<!\w)(?:vuon|vuong|ruong|ray|nha|dat|trong|day|toi|tui|minh|em|bac|chu|co)(?: (?!(?:hoi|thoi|xem|mua|ban|gia|nghe|di|ve|biet)(?!\w))\w+){0,4}? (?:o|tai|duoi|tren|ngoai|la) (?:tinh |huyen |xa |thanh pho )?")


# Câu chỉ có nơi trồng và mấy chữ đệm: "Hưng Yên mới đúng", "sai rồi, ở Hưng Yên nhé"
_PLACE_FILLER = frozenset(
    "nhung ma a ah nhe nha nhen vuon vuong ruong ray dat nay cua toi tui minh em bac chu co con o tai la thi sai nham roi dung moi phai khong ko "
    "doi sua chuyen tu sang qua thanh dia diem noi trong cho the ke hoach lai giup ban lavi oi vua dang tinh huyen xa pho nho kia do ho voi chu thoi".split()
)


def _only_names_place(text: str, place: str, old_place: Any) -> bool:
    for name in (place, *re.split(r"[,;-]", str(old_place or ""))):
        if name.strip():
            text = text.replace(fold_text(name), " ")
    rest = re.sub(r"[^a-z0-9 ]", " ", text).split()
    return len(rest) <= 14 and all(word in _PLACE_FILLER for word in rest)


def corrects_card_place(card: Dict[str, Any], message: str) -> bool:
    """
    Người dùng nói vườn trong thẻ nằm ở nơi khác nơi thẻ đang ghi. Web thật 24/12: thẻ ghi Lâm Đồng, bác nói "vườn này của tôi ở
    Thái Bình thì sao", Lavi xem mưa Thái Bình nhưng vẫn bảo bấm Áp dụng thẻ Lâm Đồng.
    """
    place = own_place_from_text(message)
    text = fold_text(message)
    if not place or same_place(place, card.get("location")) or _ONLY_ASKING.search(text):
        return False
    if "?" not in message and _only_names_place(text, place, card.get("location")):
        return True
    return any(text[m.end():].startswith(fold_text(place)) for m in _OWN_PLACE.finditer(text))


def corrects_card_harvest(card: Dict[str, Any], message: str, today: date) -> bool:
    """
    Thẻ vừa soạn xong mà người dùng báo ngày hái khác: soạn lại thẻ. Web thật 25/12: nhắn "5 ngày nữa hái" thì Lavi vừa nói
    "thẻ chưa đổi" vừa nói "đã bỏ lần phun khỏi thẻ", còn thẻ cũ vẫn có thuốc cách ly 7 ngày.
    """
    days = extract_harvest_days_from_text(message)
    if days is None or days == card_harvest_days(card, today) or len(message) > 80:
        return False
    text = fold_text(message)
    return "?" not in message and not _ONLY_ASKING.search(text) and not re.search(
        r"(?<!\w)(?:khong|ko|hong|duoc|phun|xit|thuoc|benh|bi|gi|sao)(?!\w)", text)


def waiting_spray_note(names: Sequence[str]) -> str:
    return (
        f"**Về thuốc:** thẻ chưa có lần phun ({', '.join(names)}) vì chưa biết ngày hái, phun có thể không kịp hết thời gian cách ly. "
        "Khi biết, bạn nhắn cho Lavi, ví dụ \"1 tháng nữa hái\", Lavi soạn lại thẻ có lần phun kịp ngày hái."
    )


ADDS_SPRAY = re.compile(r"(?<!\w)(?:them|len lich|xep)(?: \w+){0,4}? (?:phun|xit|thuoc)(?!\w)")


def pending_spray(history: Optional[Sequence[Dict[str, Any]]], card: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """
    Lần phun đang chờ ngày hái khi người dùng vừa báo ngày hái: câu nhờ thêm phun ngay trước đó, hoặc thuốc còn chờ của thẻ đã
    lưu. Web thật 25/12: báo "1 tháng nữa hái" thì mô hình chỉ ghi ngày hái mà lại nói đã thêm lần phun.
    """
    asked = next((str(h.get("content") or "") for h in reversed(history or []) if h.get("role") == "user"), "")
    names = [n for n in (card or {}).get("sprays_waiting_harvest") or [] if n != MEDICINE_NOT_CHOSEN]
    if ADDS_SPRAY.search(fold_text(asked)) and "?" not in asked:
        return {"text": asked.strip()[:200], "follows_expert": bool((card or {}).get("follows_expert"))}
    if names:
        return {"text": f"thêm lần phun {', '.join(names)}", "follows_expert": bool((card or {}).get("follows_expert"))}
    return None


def card_request(card: Dict[str, Any], message: str) -> str:
    """Câu nhờ đủ ý để cả lượt đọc đúng cây, bệnh, nơi trồng, ngày hái của thẻ, không lẫn sang vườn khác."""
    parts = [f"Lập lại kế hoạch chăm {card.get('plant_name') or 'cây'}"]
    disease = re.sub(r"\s*\(.*?\)", "", str(card.get("disease_name_vi") or "")).strip()
    if disease:
        parts.append(f"bị {disease[:1].lower()}{disease[1:]}")
    # Câu nhờ nêu nơi mới thì bỏ nơi cũ của thẻ: có cả hai tên thì không biết lấy nơi nào, Lavi lại xem mưa ở nơi cũ
    if card.get("location") and not own_place_from_text(message):
        parts.append(f"ở {card['location']}")
    text = " ".join(parts)
    if card.get("follows_expert") or "chuyen gia" in fold_text(json.dumps(card, ensure_ascii=False, default=str)):
        # Thẻ theo lời chuyên gia thì soạn lại vẫn theo lời đó: giữ tên bệnh, việc chuyên gia dặn và luật về liều
        text += f" ({card.get('title')}) theo lời chuyên gia dặn"
    if card.get("sprays_waiting_harvest") and extract_harvest_days_from_text(message) is not None:
        names = [n for n in card["sprays_waiting_harvest"] if n != MEDICINE_NOT_CHOSEN]
        text += f", có phun thuốc {', '.join(names)}".rstrip()
    if card.get("harvest_date") and extract_harvest_days_from_text(message) is None:
        try:
            text += f", thu hoạch ngày {date.fromisoformat(str(card['harvest_date'])[:10]):%d/%m/%Y}"
        except ValueError:
            pass
    return f"{text}. {message.strip()}"


def card_context(card: Dict[str, Any], message: str) -> str:
    waiting = [n for n in card.get("sprays_waiting_harvest") or [] if n != MEDICINE_NOT_CHOSEN]
    waiting_line = (
        f"\n  Thuốc đang chờ ngày hái: {', '.join(waiting)}. Cửa hàng CÓ thuốc này, không nói kho không có." if waiting else ""
    )
    steps = [
        {k: s.get(k) for k in ("scheduled_date", "time_of_day", "step_type", "title", "product_id", "dosage_text", "notes") if s.get(k) is not None}
        for s in card.get("steps") or []
    ]
    if card.get("sprays_waiting_harvest") and extract_harvest_days_from_text(message) is not None:
        waiting_line += (
            "\n  Trước đó họ đã nhờ phun nhưng chưa biết ngày hái nên thẻ chưa có lần phun. Giờ đã biết: BẮT BUỘC thêm MỘT bước SPRAY "
            "kèm product_id, chọn thuốc kịp hết thời gian cách ly trước ngày hái."
        )
    return (
        f"- Người dùng muốn SỬA THẺ KẾ HOẠCH Lavi vừa soạn (chưa lưu), lời họ: \"{message.strip()}\".\n"
        f"  Thẻ hiện tại: tên \"{card.get('title')}\", ngày hái {card.get('harvest_date') or 'chưa biết'}, các việc: {json.dumps(steps, ensure_ascii=False)}\n"
        "  Gọi propose_care_plan_change với create_plan để soạn lại CẢ thẻ: giữ y nguyên các việc họ không nhắc, chỉ đổi đúng điều họ nói. "
        "Đổi thuốc thì gọi query_pesticide_store trước, thay thuốc mới vào mọi việc phun của thuốc cũ, ghi liều của thuốc mới và sửa tên việc cho khớp. "
        "Thuốc họ chọn không kịp ngày hái hoặc kho không có thì nói thẳng lý do và giữ thẻ cũ. Trả lời ngắn: đã đổi gì, rồi nhắc xem thẻ mới và bấm Áp dụng."
    ) + waiting_line


def new_place_line(card: Dict[str, Any], message: str) -> Optional[str]:
    place = own_place_from_text(message)
    if not place or same_place(place, card.get("location")):
        return None
    return (
        f"- Nơi trồng đúng là {place}, không phải {card.get('location') or 'nơi trong thẻ cũ'}: soạn lại thẻ với location \"{place}\", "
        f"xem thời tiết ở {place} để chọn ngày phun, và nói rõ một câu là đã đổi nơi trồng sang {place}."
    )


def talk_about_card(card: Dict[str, Any], saved: bool) -> str:
    """
    Thẻ thật sự đang có gì. Web thật 23/12: thẻ đã bỏ hết lần phun và đã lưu, hỏi "xịt ridomil được không" thì Lavi
    lại bảo bấm Áp dụng để thêm thuốc đó vào lịch.
    """
    if saved:
        return (
            f"- Kế hoạch \"{card.get('title')}\" Lavi soạn trong cuộc này ĐÃ ĐƯỢC LƯU: không bảo bấm Áp dụng nữa, không nói tới thẻ đề xuất cũ. "
            "Hỏi về một thuốc thì trả lời về thuốc đó; muốn đưa vào lịch thì bảo họ nhắn \"thêm lần phun thuốc ... vào kế hoạch\"."
        )
    sprays = [str(s.get("title") or "") for s in card.get("steps") or [] if s.get("step_type") == "SPRAY"]
    if sprays:
        return (
            f"- Các lần phun đang có trong thẻ: {'; '.join(sprays)}. Thuốc khác thì CHƯA có trong thẻ, bấm Áp dụng không thêm thuốc đó. "
            "Hỏi liều, cách pha thì PHẢI gọi query_pesticide_store lại rồi đọc liều của đúng thuốc trong thẻ, không trả lời từ trí nhớ."
        )
    return (
        "- Thẻ hiện KHÔNG có lần phun nào: không nói thuốc nào đã chọn hay đã có trong thẻ, bấm Áp dụng không thêm thuốc. "
        "Muốn có thuốc thì bảo họ nhắn \"thêm lần phun thuốc ...\"."
    )


def keep_card_title(fn_args: Dict[str, Any], card: Dict[str, Any], message: str) -> Dict[str, Any]:
    """Core bỏ thẻ cũ khi thẻ mới cùng tên trong một cuộc: giữ tên để người dùng không thấy hai thẻ na ná."""
    creates = [op for op in fn_args.get("operations") or [] if isinstance(op, dict) and op.get("op") == "create_plan"]
    if len(creates) != 1 or "doi ten" in fold_text(message):
        return fn_args
    return {**fn_args, "operations": [{**op, "title": card["title"]} if op is creates[0] else op for op in fn_args["operations"]]}


_STEP_FIELDS = ("step_type", "title", "scheduled_date", "time_of_day", "notes")
# Nhờ bỏ một việc chăm sóc (không phải bỏ phun, bỏ thuốc): khi đó thiếu việc là đúng ý người dùng
_DROPS_CARE = re.compile(r"(?<!\w)(?:bo|xoa|bot|chi giu|chi can)(?!\w)(?!(?: bot| di| giup| cho| toi| tui| minh| het| buoc| viec| lan)* (?:phun|xit|thuoc))")


def keep_card_steps(fn_args: Dict[str, Any], card: Dict[str, Any], message: str, today: date) -> Dict[str, Any]:
    """
    Nhờ đổi thuốc mà mô hình chỉ gửi lại các lần phun thì vườn mất việc cắt lá, thoát nước, kiểm tra lại (web thật 23/12).
    Việc không phải phun, không phải thu hoạch mà thẻ mới thiếu thì lấy lại từ thẻ cũ. Lần phun thì theo thẻ mới, trừ khi họ chỉ đổi
    nơi trồng: thuốc đã chọn phải còn nguyên, Core tự dời ngày phun theo mưa ở nơi mới.
    """
    ops = fn_args.get("operations") or []
    creates = [op for op in ops if isinstance(op, dict) and op.get("op") == "create_plan"]
    if len(creates) != 1 or not isinstance(creates[0].get("steps"), list) or _DROPS_CARE.search(fold_text(message)):
        return fn_args
    new_steps = [s for s in creates[0]["steps"] if isinstance(s, dict)]
    titles = {fold_text(str(s.get("title") or "")) for s in new_steps}
    last_day = str(creates[0].get("harvest_date") or card.get("harvest_date") or "9999-12-31")[:10]
    lost = []
    only_place = corrects_card_place(card, message) and not re.search(r"(?<!\w)(?:thuoc|phun|xit)(?!\w)", fold_text(message))
    for kind in ("CULTURAL", "FERTILIZE", "RECHECK", "NOTE", *(("SPRAY",) if only_place else ())):
        old = [s for s in card.get("steps") or [] if s.get("step_type") == kind]
        # Mô hình có thể đổi tên hoặc dời ngày một việc: chỉ bù đúng số việc còn thiếu của loại đó
        short = len(old) - sum((s.get("step_type") or "CULTURAL") == kind for s in new_steps)
        dates = {str(s.get("scheduled_date") or "")[:10] for s in new_steps if (s.get("step_type") or "CULTURAL") == kind}
        missing = [s for s in old if fold_text(str(s.get("title") or "")) not in titles]
        missing.sort(key=lambda s: str(s.get("scheduled_date") or "")[:10] in dates)
        lost += [
            s for s in missing[:max(short, 0)]
            if not s.get("scheduled_date") or today.isoformat() <= str(s["scheduled_date"])[:10] <= last_day
        ]
    if not lost:
        return fn_args
    kept = [{k: s[k] for k in _STEP_FIELDS if s.get(k) is not None} for s in lost]
    steps = [{k: v for k, v in s.items() if k != "step_order"} for s in new_steps] + kept
    steps.sort(key=lambda s: str(s.get("scheduled_date") or "9999-12-31")[:10])
    return {**fn_args, "operations": [{**op, "steps": steps} if op is creates[0] else op for op in ops]}


def correct_false_change(answer: str) -> str:
    """Lượt này không tạo hay sửa thẻ nào mà câu trả lời nói đã đổi: bỏ câu đó và nói thật."""
    if not _CLAIMS_CHANGE.search(answer):
        return answer
    lines = []
    for line in answer.splitlines():
        kept = [s for s in re.split(r"(?<=[.!?])\s+", line) if not _CLAIMS_CHANGE.search(s) and not _PRESS_APPLY.search(s)]
        lines.append(" ".join(kept) if len(kept) else "")
    rest = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
    return f"{CARD_NOT_CHANGED_NOTE}\n\n{rest}".strip()
