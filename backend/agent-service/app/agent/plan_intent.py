"""Nhận biết câu nhờ Lavi TẠO kế hoạch chăm vườn, để bảo đảm lượt đó thật sự gọi công cụ tạo thẻ đề xuất."""
import re
from typing import Any, Dict, List, Optional, Sequence

from app.agent.harvest_text import mark_harvest_reply
from app.agent.plan_autoattach import fold_text, names_a_crop

PLAN_TOOLS = frozenset({"propose_care_plan_change", "suggest_care_schedule", "edit_care_plan"})

_CREATE_PLAN = re.compile(
    r"(?<!\w)(?:tạo|lập|lên|soạn|làm|xây dựng|tao|lap|len|soan|lam)(?!\w)[^.?!\n]{0,25}?(?<!\w)(?:kế hoạch|ke hoach)(?!\w)",
    re.IGNORECASE,
)
# "Tạo kế hoạch như thế nào?" là hỏi cách dùng, không phải nhờ tạo; "đừng tạo kế hoạch" là từ chối
_NOT_A_REQUEST = re.compile(
    r"(?<!\w)(?:cách|hướng dẫn|đừng|không cần|chưa cần|không muốn|khỏi)(?!\w)[^.?!\n]{0,15}?(?<!\w)(?:tạo|lập|lên|soạn|làm)(?!\w)"
    r"|kế hoạch[^.!\n]{0,20}?(?:thế nào|ra sao|ở đâu|là gì|được không|bằng cách nào)",
    re.IGNORECASE,
)

CREATE_PLAN_INSTRUCTION = (
    "Người dùng đang nhờ TẠO KẾ HOẠCH CHĂM VƯỜN. Trong lượt này BẮT BUỘC gọi propose_care_plan_change với create_plan "
    "để hiện thẻ đề xuất. Trường steps phải có ĐỦ việc, mỗi việc có scheduled_date và time_of_day: lấy đúng các việc, ngày, tên kế hoạch "
    "người dùng nêu; người dùng không nêu việc nào thì tra lookup_disease_knowledge (nếu có bệnh) rồi tự xếp 4 đến 8 việc chăm sóc "
    "trong hai tuần tới (dọn lá bệnh, thoát nước, kiểm tra lại lá, bón phân, bước HARVEST vào ngày hái...). "
    "Người dùng chưa biết ngày hái thì KHÔNG tự đặt ngày hái và KHÔNG thêm bước HARVEST. "
    "Việc phun thuốc chỉ đưa vào khi người dùng nhờ phun hoặc hỏi xịt thuốc gì: khi đó BẮT BUỘC gọi query_pesticide_store, rồi thêm "
    "MỘT lần phun step_type SPRAY kèm product_id của thuốc hợp bệnh nhất trong kết quả, ghi liều đúng theo kho (kho chưa có liều riêng cho "
    "cây này thì dùng liều chung của kho, ghi rõ là liều chung và nhắc xem lại nhãn; không tự đặt số), và nói đây là gợi ý, người dùng đổi thuốc được. "
    "Trong câu trả lời chỉ nêu đúng MỘT thuốc đã đưa vào thẻ kèm một câu vì sao chọn, không liệt kê thêm thuốc khác và không nhắc lại liều (liều đã có trong thẻ). "
    "Người dùng không nhắc tới thuốc thì không tra kho, trả lời thêm một câu là chọn thuốc sau cũng được. "
    "KHÔNG viết lịch chỉ bằng chữ trong câu trả lời: việc nào nói ra cũng phải nằm trong thẻ. "
    "Chỉ khi người dùng chưa nói loài cây thì mới hỏi lại đúng thông tin đó thay vì gọi công cụ. "
    "Cả lượt chỉ tạo MỘT thẻ. Sau khi có thẻ đề xuất, trả lời ngắn gọn về các việc trong thẻ."
)

CREATE_PLAN_REMINDER = (
    "Bạn chưa gọi propose_care_plan_change nên người dùng chưa nhận được kế hoạch nào. Nếu người dùng đã nói loài cây, "
    "hãy gọi ngay propose_care_plan_change với create_plan và đủ các bước, ngày đã nêu. "
    "Nếu chưa nói loài cây, hãy hỏi lại đúng thông tin đó."
)

PLAN_NOT_CREATED_NOTE = (
    "**Lavi chưa tạo được thẻ kế hoạch trong lần này.** Bạn gửi lại câu trên giúp mình, hoặc bấm **Tạo mới** ở khung Kế hoạch."
)

PLAN_OFFLINE_NOTE = (
    "**Lavi chưa tạo được kế hoạch** vì dịch vụ AI đang bận. Bạn gửi lại sau khoảng một phút, "
    "hoặc bấm **Tạo mới** ở khung Kế hoạch."
)

PLAN_LOGIN_NOTE = "**Lavi chưa tạo kế hoạch** vì bạn chưa đăng nhập hoặc phiên đăng nhập đã hết hạn. Bạn đăng nhập rồi gửi lại câu trên nhé."

# Từ vòng này mà vẫn chưa gọi công cụ tạo kế hoạch thì bắt buộc gọi, để không tra cứu đến hết lượt
FORCE_PLAN_TOOL_FROM_STEP = 3


def wants_new_plan(message: str) -> bool:
    text = message or ""
    return bool(_CREATE_PLAN.search(text)) and not _NOT_A_REQUEST.search(text)


# UAT 23/12 (bác Sáu): nhờ lập kế hoạch là Lavi soạn luôn, tự đoán ngày hái và tự quyết có phun hay không.
# Giờ thiếu điều gì thì hỏi đúng MỘT lượt trước khi soạn; lượt sau trả lời sao cũng soạn, không hỏi tiếp.
PLAN_QUESTION_HEAD = "Lavi hỏi trước rồi mới soạn kế hoạch nhé:"
_QUESTIONS = {
    "crop": "Bạn trồng cây gì?",
    "harvest": "Khoảng bao lâu nữa bạn hái?",
    "medicine": "Bạn có muốn phun thuốc không? Nếu có, Lavi chọn sẵn một loại hợp bệnh và kịp ngày hái để bạn xem.",
}
_MEDICINE_SAID = re.compile(r"(?<!\w)(?:thuoc|phun|xit|sinh hoc|huu co)(?!\w)")
_STEPS_SAID = re.compile(r"(?<!\w)(?:cat|tia|don|bon|tuoi|lam co|nho co|kiem tra|ve sinh|thoat nuoc|vun goc)(?!\w)")
_CROP_SAID = re.compile(r"(?<!\w)(?:cay|vuon|ruong) (?!trong|nay|cua|nha|toi|tui|minh|o|giup|cho|moi|khac|cay)\w+")
_REPLY = re.compile(
    r"(?<!\w)(?:co|khong|ko|k|hong|hok|khoi|u|uh|uhm|ok|oke|duoc|tuy|sao cung duoc|chua biet|cu lam|ngay|tuan|thang|tet|hai|thu hoach)(?!\w)"
)
_CANCEL = re.compile(r"(?<!\w)(?:thoi|khoi|dung|khong can|ko can)(?!\w)[^.?!]{0,12}(?:ke hoach|lap|len|tao|nua)(?!\w)|^\s*thoi\s*[.!]*$")


def missing_plan_info(message: str, harvest_days: Optional[int], has_disease: bool, has_crop: bool = False) -> List[str]:
    """Những điều cần hỏi trước khi soạn kế hoạch. Người dùng đã tự nêu việc cần làm thì soạn luôn theo lời họ."""
    text = fold_text(message)
    if _STEPS_SAID.search(text):
        return []
    missing = []
    if not has_crop and not names_a_crop(message) and not _CROP_SAID.search(text):
        missing.append("crop")
    if harvest_days is None:
        missing.append("harvest")
    if has_disease and not _MEDICINE_SAID.search(text):
        missing.append("medicine")
    return missing


def plan_question_text(missing: Sequence[str]) -> str:
    asks = [_QUESTIONS[key] for key in missing]
    body = asks[0] if len(asks) == 1 else "\n".join(f"{i}. {ask}" for i, ask in enumerate(asks, 1))
    return f"{PLAN_QUESTION_HEAD}\n\n{body}\n\nChưa biết thì bạn cứ nói chưa biết. Soạn xong bạn xem lại, bấm **Áp dụng** thì kế hoạch mới được lưu."


def plan_quick_replies(missing: Sequence[str]) -> List[str]:
    """Câu trả lời bấm sẵn. Chưa nói cây gì thì không đoán hộ."""
    if "crop" in missing:
        return []
    if "harvest" not in missing:
        return ["Có phun thuốc", "Không phun thuốc"]
    if "medicine" not in missing:
        return ["2 tuần nữa hái", "1 tháng nữa hái", "2 tháng nữa hái", "Chưa biết ngày hái"]
    return [
        "1 tháng nữa hái, có phun thuốc",
        "1 tháng nữa hái, không phun thuốc",
        "2 tuần nữa hái, có phun thuốc",
        "Chưa biết ngày hái, không phun thuốc",
    ]


def answered_plan_request(history: Optional[Sequence[Dict[str, Any]]], reply: str) -> Optional[str]:
    """
    Lavi vừa hỏi các điều còn thiếu và người dùng đang trả lời: ghép với câu nhờ ban đầu thành một câu nhờ đủ ý.
    Người dùng đổi chuyện, hỏi câu khác hoặc thôi không lập nữa thì trả None để xử lý như câu thường.
    """
    turns = list(history or [])
    if len(turns) < 2 or turns[-1].get("role") != "assistant" or turns[-2].get("role") != "user":
        return None
    asked = str(turns[-1].get("content") or "")
    if PLAN_QUESTION_HEAD not in asked:
        return None
    text = fold_text(reply)
    if not text or "?" in text or _CANCEL.search(text) or wants_new_plan(reply):
        return None
    short_crop = _QUESTIONS["crop"] in asked and len(text.split()) <= 8
    if not (short_crop or _REPLY.search(text) or _MEDICINE_SAID.search(text)):
        return None
    typed_plain = reply.isascii()
    reply = reply.strip()
    if _QUESTIONS["harvest"] in asked:
        reply = mark_harvest_reply(reply)
    if _QUESTIONS["medicine"] in asked and not _MEDICINE_SAID.search(fold_text(reply)):
        # "1 tháng, có" / "1 tháng, không": chữ có / không là trả lời câu hỏi phun thuốc
        tail = re.sub(r"chua biet|khong biet|ko biet|khong ro", " ", fold_text(reply))
        if re.search(r"(?<!\w)(?:khong|ko|k|hong|hok|khoi)(?!\w)", tail):
            reply += ", không phun thuốc"
        elif re.search(r"(?<!\w)(?:co|u|uh|ok|oke|duoc)(?!\w)", tail):
            reply += ", có phun thuốc"
    request = str(turns[-2].get("content") or "").strip().rstrip(".")
    # Cả hai câu gõ không dấu thì giữ không dấu, vì chỗ đọc tên bệnh và ngày hái xét câu có dấu / không dấu riêng
    return f"{request}. {fold_text(reply) if request.isascii() and typed_plain else reply}"
