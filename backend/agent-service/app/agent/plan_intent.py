"""Nhận biết câu nhờ Lavi TẠO kế hoạch chăm vườn, để bảo đảm lượt đó thật sự gọi công cụ tạo thẻ đề xuất."""
import re
from typing import Any, Dict, List, Optional, Sequence

from app.agent.busy_text import split_busy
from app.agent.guardrails import CHEMICAL_PESTICIDES_PHI, UNVERIFIED_CHEMICALS, _contains_term
from app.agent.harvest_text import drop_harvest_time, extract_harvest_days_from_text, harvest_is_unknown, mark_harvest_reply, says_harvest
from app.agent.place_text import drop_places, own_place_from_text, place_from_reply, place_from_text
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
    "trong hai tuần tới, theo thứ tự: dọn lá bệnh và thoát nước trước, rồi phun (nếu có), vài ngày sau kiểm tra lại lá, sau đó mới bón phân, "
    "cuối cùng là bước HARVEST vào ngày hái. "
    "Người dùng chưa biết ngày hái thì KHÔNG tự đặt ngày hái và KHÔNG thêm bước HARVEST. "
    "Việc phun thuốc chỉ đưa vào khi người dùng nhờ phun hoặc hỏi xịt thuốc gì: khi đó BẮT BUỘC gọi query_pesticide_store, rồi thêm "
    "MỘT lần phun step_type SPRAY kèm product_id của thuốc hợp bệnh nhất trong kết quả, ghi liều đúng theo kho (kho chưa có liều riêng cho "
    "cây này thì dùng liều chung của kho, ghi rõ là liều chung và nhắc xem lại nhãn; không tự đặt số), và nói đây là gợi ý, người dùng đổi thuốc được. "
    "Trong câu trả lời chỉ nêu đúng MỘT thuốc đã đưa vào thẻ kèm một câu vì sao chọn, không liệt kê thêm thuốc khác và không nhắc lại liều (liều đã có trong thẻ). "
    "Người dùng nói chỉ dùng thuốc sinh học thì chỉ chọn sản phẩm sinh học; kho không có loại nào hợp thì KHÔNG thêm bước phun và nói rõ là kho chưa có. "
    "Người dùng có nói bệnh mới vài lá hay đã lan rộng thì xếp việc cho hợp; đã lan gần cả vườn thì khuyên thêm một câu là nên hỏi chuyên gia. "
    "Người dùng không nhắc tới thuốc hoặc nói để chọn sau thì không tra kho, trả lời thêm một câu là chọn thuốc sau cũng được. "
    "KHÔNG viết lịch chỉ bằng chữ trong câu trả lời: việc nào nói ra cũng phải nằm trong thẻ. "
    "Chỉ khi người dùng chưa nói loài cây thì mới hỏi lại đúng thông tin đó thay vì gọi công cụ. "
    "Cả lượt chỉ tạo MỘT thẻ. Sau khi có thẻ đề xuất, trả lời ngắn gọn về các việc trong thẻ."
)

REDO_PLAN_INSTRUCTION = (
    "Người dùng nhờ LẬP LẠI kế hoạch ĐANG CÓ ở trên, KHÔNG phải thêm kế hoạch thứ hai. Gọi propose_care_plan_change với care_plan_id của kế hoạch đó, "
    "KHÔNG dùng create_plan. Việc nào đổi thì update_step đúng step_id của việc đó, thiếu thì add_step, thừa thì delete_step; việc không cần đổi thì để nguyên. "
    "Người dùng chọn thuốc thì BẮT BUỘC gọi query_pesticide_store trước, rồi sửa bước phun chưa làm đang có thành thuốc đó: title, product_id và dosage_text theo kho; "
    "chỉ add_step SPRAY khi kế hoạch chưa có bước phun nào. Người dùng nói không phun thuốc thì chỉ delete_step các bước SPRAY, vẫn giữ bón phân và việc khác. Người dùng nói ngày hái khác thì thêm update_plan harvest_date; không nói thì giữ nguyên ngày hái và nơi trồng. "
    "Người dùng chưa nói muốn đổi gì thì hỏi lại đúng một câu, không gọi công cụ. "
    "Sau khi có thẻ, mở đầu bằng \"Lavi đã soạn thẻ sửa kế hoạch\" kèm tên kế hoạch, nói ngắn gọn đổi những gì rồi mời bấm Áp dụng. Chưa bấm thì KHÔNG nói là đã cập nhật."
)

REDO_PLAN_REMINDER = (
    "Bạn chưa gọi propose_care_plan_change nên kế hoạch chưa có gì thay đổi. Hãy gọi ngay với care_plan_id của kế hoạch đang có, "
    "sửa đúng những gì người dùng vừa nêu, không dùng create_plan."
)

EXPERT_PLAN_INSTRUCTION = (
    "KẾ HOẠCH THEO LỜI CHUYÊN GIA: tìm trong các lần khám ở trên ca khớp cây và bệnh người dùng nêu (expert_confirmed true). "
    "Tên kế hoạch (title) PHẢI có đúng tên bệnh chuyên gia kết luận và tên cây, không dùng first_guess. "
    "Ca có class_code thì điền disease_code theo đó; class_code trống là bệnh chuyên gia tự ghi, chưa có trong Sổ tay: điền disease_code 'KHONG_CO' "
    "và ghi tên bệnh vào notes của kế hoạch, KHÔNG gán mã của bệnh khác. "
    "Các việc lấy từ expert_notes trước, đủ mọi việc chuyên gia dặn, không bỏ việc nào. Bệnh chưa có trong Sổ tay thì chỉ thêm việc chăm sóc chung: dọn lá bệnh, thoát nước, kiểm tra lại lá; "
    "KHÔNG tự thêm thuốc nào chuyên gia không nhắc. "
    "Dòng 'Thuốc tham khảo' có product_id thì thêm một bước SPRAY với đúng product_id đó; liều chỉ lấy từ lời chuyên gia, chuyên gia không ghi liều thì "
    "dosage_text là 'Theo nhãn, hỏi lại chuyên gia'. KHÔNG chép chữ product_id vào tên việc, ghi chú hay câu trả lời. "
    "Số ngày cách ly của thuốc đó từ bằng số ngày còn lại tới lúc hái trở lên thì KHÔNG thêm bước phun và nói rõ: thuốc chuyên gia gợi ý (nêu tên) không kịp "
    "ngày hái, nên hỏi lại chuyên gia. KHÔNG nói kho chưa có thuốc. "
    "Chuyên gia dặn không phun thì KHÔNG thêm bước phun."
)

CREATE_PLAN_REMINDER = (
    "Bạn chưa gọi propose_care_plan_change nên người dùng chưa nhận được kế hoạch nào. Nếu người dùng đã nói loài cây, "
    "hãy gọi ngay propose_care_plan_change với create_plan và đủ các bước, ngày đã nêu. "
    "Nếu chưa nói loài cây, hãy hỏi lại đúng thông tin đó."
)

# Nhờ phun mà chưa biết ngày hái nên chưa chọn được thuốc nào
MEDICINE_NOT_CHOSEN = "chưa chọn thuốc"

# Thẻ đã hiện rồi mô hình mới hỏng ở câu giải thích: nói "chưa tạo được" là sai
PLAN_CARD_READY_NOTE = (
    "**Thẻ kế hoạch đã soạn xong**, Lavi chỉ chưa kịp viết phần giải thích. Bạn xem các việc trong thẻ, đúng ý thì bấm **Áp dụng**."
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


_TONES = str.maketrans("", "", "wjfz")


def fix_plan_typo(message: str) -> str:
    """
    Bộ gõ kẹt dấu: "ké hoawjch", "kees hoachj" là "kế hoạch". Web thật 25/12: không nhận ra câu nhờ nên Lavi không hỏi
    ngày hái, nơi trồng mà mượn nơi của vườn khác.
    """
    def pair(m: "re.Match[str]") -> str:
        first, second = (fold_text(w).translate(_TONES) for w in m.groups())
        if first.rstrip("sx") not in ("ke", "kee") or second[:1] != "h":
            return m.group(0)
        near = second.rstrip("sxr") in ("hoach", "hoahc", "haoch", "hoch", "hach", "hoac", "hoachh", "hoaach")
        # "kể hoặc", "kê hoặc" là chữ thật
        return "kế hoạch" if near and fold_text(m.group(2)) != "hoac" else m.group(0)

    return re.sub(r"(?<!\w)(k\w{1,3})\s+(h\w{3,7})(?!\w)", pair, message or "", flags=re.IGNORECASE)


_BARE_POTATO = re.compile(
    r"(?<!\w)khoai(?!\w)(?!\s+(?:tây|tay|lang|mì|mi|môn|mon|sọ|so|từ|tu|mỡ|mo|sáp|sap|nướng|nuong)(?!\w))", re.IGNORECASE)


def name_the_potato(message: str, disease_code: Optional[str]) -> str:
    """Đang nói bệnh khoai tây mà gõ "vườn khoai này": không ghi đủ tên thì Lavi lấy kế hoạch cà chua ra trả lời (25/12)."""
    if not str(disease_code or "").startswith("Potato"):
        return message
    return _BARE_POTATO.sub("khoai tay" if message.isascii() else "khoai tây", message)


# "Lập lại kế hoạch", "lập kế hoạch lại": muốn đổi kế hoạch đang có. "Lập kế hoạch rồi gửi lại", "thêm kế hoạch mới" thì không
_REDO_PLAN = re.compile(r"(?<!\w)(?:tao|lap|len|soan|lam|xay dung) lai (?:\w+ ){0,3}?ke hoach(?!\w)|(?<!\w)ke hoach (?:\w+ ){0,2}?lai(?!\w)")
_ANOTHER_PLAN = re.compile(r"(?<!\w)(?:ke hoach (?:moi|khac)|them (?:mot |1 )?ke hoach|(?:vuon|lo|ruong|cay) (?:khac|moi))(?!\w)")


def redoes_plan(message: str) -> bool:
    text = fold_text(fix_plan_typo(message or ""))
    return wants_new_plan(message) and bool(_REDO_PLAN.search(text)) and not _ANOTHER_PLAN.search(text)


def names_plan_change(message: str) -> bool:
    """Câu nhờ lập lại có nói đổi gì (thuốc, việc, ngày hái, nơi trồng) hay chỉ nói "lập lại"."""
    return bool(
        says_medicine(message) or _STEPS_SAID.search(fold_text(message)) or own_place_from_text(message)
        or extract_harvest_days_from_text(message) is not None
    )


def wants_new_plan(message: str) -> bool:
    text = fix_plan_typo(message or "")
    return bool(_CREATE_PLAN.search(text)) and not _NOT_A_REQUEST.search(text)


# UAT 23/12 (bác Sáu): nhờ lập kế hoạch là Lavi soạn luôn, tự đoán ngày hái và tự quyết có phun hay không.
# Giờ thiếu điều gì thì hỏi đúng MỘT lượt trước khi soạn; lượt sau trả lời sao cũng soạn, không hỏi tiếp.
PLAN_QUESTION_HEAD = "Lavi hỏi trước rồi mới soạn kế hoạch nhé:"
_QUESTIONS = {
    "crop": "Bạn trồng cây gì?",
    "severity": "Bệnh lan tới đâu rồi?",
    "place": "Vườn bạn ở tỉnh nào? Lavi xem dự báo mưa để chọn ngày phun.",
    "harvest": "Khoảng bao lâu nữa bạn hái?",
    "medicine": "Bạn có muốn phun thuốc không? Nếu có, Lavi chọn sẵn một loại hợp bệnh và kịp ngày hái để bạn xem.",
}
_MEDICINE_SAID = re.compile(r"(?<!\w)(?:thuoc|phun|xit|sinh hoc|huu co)(?!\w)")
_OTHER_MEDICINES = ("ortiva", "trichoderma", "bacillus", "boocđo", "booc đô", "nano đồng", "nano dong")


def says_medicine(message: str) -> bool:
    """
    Người dùng đã nói tới chuyện phun thuốc, kể cả chỉ nêu tên thuốc. Web thật 26/12: "tôi dùng ridomil nhé hãy lập kế hoạch
    lại" mà Lavi vẫn hỏi "Bạn có muốn phun thuốc không?".
    """
    return bool(_MEDICINE_SAID.search(fold_text(message))) or named_medicine(message)


def named_medicine(message: str) -> bool:
    return any(_contains_term(message or "", name) for name in (*CHEMICAL_PESTICIDES_PHI, *UNVERIFIED_CHEMICALS, *_OTHER_MEDICINES))


_SEVERITY_SAID = re.compile(
    r"(?<!\w)(?:(?:vai|may|it|nhieu|nua|moi) (?:la|cay|vuon|so la|bi|cham)|(?:ca|gan het|khap|nua) (?:vuon|ruong|cay)|nang|nhe|lan rong)(?!\w)"
)
_NO_SPRAY = re.compile(r"(?<!\w)(?:khong|ko|k|hong|hok|khoi)(?: \w+){0,2} (?:phun|xit|thuoc)(?!\w)")
_STEPS_SAID = re.compile(r"(?<!\w)(?:cat|tia|don|bon|tuoi|lam co|nho co|kiem tra|ve sinh|thoat nuoc|vun goc)(?!\w)")
_CROP_SAID = re.compile(r"(?<!\w)(?:cay|vuon|ruong) (?!trong|nay|cua|nha|toi|tui|minh|o|giup|cho|moi|khac|cay)\w+")
_REPLY = re.compile(
    r"(?<!\w)(?:co|khong|ko|k|hong|hok|khoi|u|uh|uhm|ok|oke|duoc|tuy|sao cung duoc|chua biet|cu lam|ngay|tuan|thang|tet|hai|thu hoach)(?!\w)"
)
_CANCEL = re.compile(r"(?<!\w)(?:thoi|khoi|dung|khong can|ko can)(?!\w)[^.?!]{0,12}(?:ke hoach|lap|len|tao|nua)(?!\w)|^\s*thoi\s*[.!]*$")


def missing_plan_info(
    message: str, harvest_days: Optional[int], has_disease: bool, has_crop: bool = False, has_place: bool = True,
) -> List[str]:
    """Những điều cần hỏi trước khi soạn kế hoạch. Người dùng đã tự nêu việc cần làm thì soạn luôn theo lời họ."""
    text = fold_text(message)
    if _STEPS_SAID.search(text):
        return []
    missing = []
    if not has_crop and not names_a_crop(message) and not _CROP_SAID.search(text):
        missing.append("crop")
    if harvest_days is None and not harvest_is_unknown(message):
        missing.append("harvest")
    if has_disease and not says_medicine(message):
        missing.append("medicine")
    # Bệnh nặng nhẹ chỉ hỏi kèm khi đằng nào cũng phải hỏi, không vì riêng điều này mà bắt người dùng chờ
    if missing and has_disease and not _SEVERITY_SAID.search(text):
        missing.insert(1 if missing[0] == "crop" else 0, "severity")
    # Nơi trồng cũng vậy, và chỉ cần khi còn khả năng phun: để tránh ngày mưa
    if missing and not has_place and has_disease and not _NO_SPRAY.search(text):
        missing.insert(missing.index("harvest") if "harvest" in missing else len(missing) - 1, "place")
    return missing


# Hộp hỏi từng câu trên web (UAT 23/12): (chữ trên nút, chữ gửi đi, giải thích ngắn). Chữ gửi đi phải đọc lại được
# bằng answered_plan_request và extract_harvest_days_from_text.
_FORM = {
    "crop": ("Cây trồng", "text", [
        ("Cà chua", "trồng cà chua", ""),
        ("Khoai tây", "trồng khoai tây", ""),
        ("Ớt chuông", "trồng ớt chuông", ""),
        ("Cam", "trồng cam", ""),
    ]),
    "severity": ("Mức bệnh", None, [
        ("Mới vài lá", "mới vài lá bị", "Thường kịp dọn lá bệnh rồi theo dõi"),
        ("Nhiều lá, nhiều cây", "nhiều lá bị", "Cần làm sớm và kiểm tra lại sát ngày"),
        ("Gần cả vườn", "lan gần cả vườn", "Nên hỏi thêm chuyên gia"),
        ("Chưa rõ", "chưa rõ mức bệnh", ""),
    ]),
    "place": ("Nơi trồng", "text", [
        ("Lâm Đồng", "ở Lâm Đồng", ""),
        ("Đồng Tháp", "ở Đồng Tháp", ""),
        ("Hà Nội", "ở Hà Nội", ""),
        ("Để sau", "chưa nói nơi trồng", "Lịch phun sẽ chưa xét được mưa"),
    ]),
    "harvest": ("Ngày hái", "date", [
        ("Khoảng 2 tuần nữa", "2 tuần nữa hái", "Ít thuốc kịp hết thời gian cách ly"),
        ("Khoảng 1 tháng nữa", "1 tháng nữa hái", ""),
        ("Khoảng 2 tháng nữa", "2 tháng nữa hái", ""),
        ("Chưa biết", "chưa biết ngày hái", "Kế hoạch sẽ chưa có ngày hái, thêm sau được"),
    ]),
    "medicine": ("Phun thuốc", None, [
        ("Lavi chọn giúp", "có phun thuốc", "Chưa rành thuốc thì chọn ô này, đổi lại được"),
        ("Thuốc sinh học", "có phun thuốc nhưng chỉ dùng thuốc sinh học", "Làm từ nấm, vi khuẩn có lợi. Hợp khi bệnh mới chớm"),
        ("Thuốc hóa học", "có phun thuốc hóa học", "Hợp khi bệnh lan nhiều. Nhớ mang đồ bảo hộ khi phun"),
        ("Không phun", "không phun thuốc", "Chỉ dọn lá bệnh, thoát nước, theo dõi"),
    ]),
}


_BIO_FIRST_NOTE = "Lavi xem thuốc sinh học trước, như bạn đã chọn trong phần Vườn"
_CHEMICAL_CHOSEN = re.compile(r"(?<!\w)(?:dung|phun|xit)(?: thuoc)? hoa hoc(?!\w)")
_CHEMICAL_REFUSED = re.compile(r"(?<!\w)(?:khong|ko|k|hong|hok|dung co|han che|it|khoi)(?: \w+){0,2} hoa hoc(?!\w)")
_WIDE_SPREAD = re.compile(r"(?<!\w)(?:nhieu (?:la|cay)|(?:ca|gan het|khap|nua) (?:vuon|ruong)|lan rong)(?!\w)")
BIO_MAY_NOT_BE_ENOUGH = (
    "- Bệnh đã lan nhiều. Nếu thuốc trong thẻ là thuốc sinh học thì PHẢI nói thẳng một câu: bệnh lan nhiều, thuốc sinh học có thể "
    "không đủ, nên hỏi chuyên gia, muốn đổi sang thuốc hóa học thì nhắn Lavi."
)

BIO_FIRST_IN_PLAN = (
    "- Hồ sơ vườn chọn thuốc sinh học trước: nếu thẻ có bước phun thì chọn thuốc có medicine_type là Sinh học trong kết quả kho. Kho không có "
    "loại nào kịp ngày hái mới chọn thuốc hóa học và nói rõ lý do."
)


def chooses_chemical(message: str) -> bool:
    """Người dùng nói rõ lần này dùng thuốc hóa học: hơn mục "sinh học trước" trong hồ sơ vườn, chỉ cho kế hoạch này."""
    text = fold_text(message)
    return bool(_CHEMICAL_CHOSEN.search(text)) and not _CHEMICAL_REFUSED.search(text)


def disease_spread_wide(message: str) -> bool:
    return bool(_WIDE_SPREAD.search(fold_text(message)))


def plan_question_form(missing: Sequence[str], bio_first: bool = False) -> List[Dict[str, Any]]:
    """Các câu hỏi dạng chọn cho web hỏi lần lượt. Máy khách không biết trường này vẫn dùng được chữ và nút trả lời nhanh."""
    form = []
    for key in missing:
        header, other, options = _FORM[key]
        question = "Bạn muốn trị bệnh bằng cách nào?" if key == "medicine" else _QUESTIONS[key]
        if key == "medicine" and bio_first:
            options = [(options[0][0], options[0][1], _BIO_FIRST_NOTE), *options[1:]]
        form.append({
            "key": key, "header": header, "question": question, "other": other,
            "options": [{"label": label, "value": value, "note": note} for label, value, note in options],
        })
    return form


OTHER_PLACE_HINT = "Vườn ở nơi khác thì bạn nói tên tỉnh nhé."


def plan_question_text(missing: Sequence[str], known_place: Optional[str] = None) -> str:
    asks = [_QUESTIONS[key] for key in missing]
    body = asks[0] if len(asks) == 1 else "\n".join(f"{i}. {ask}" for i, ask in enumerate(asks, 1))
    place = f"Lavi xem mưa ở **{known_place}** để xếp lịch. {OTHER_PLACE_HINT}\n\n" if known_place else ""
    return f"{PLAN_QUESTION_HEAD}\n\n{body}\n\n{place}Chưa biết thì bạn cứ nói chưa biết. Soạn xong bạn xem lại, bấm **Áp dụng** thì kế hoạch mới được lưu."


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


_START_SAID = re.compile(r"(?<!\w)(?:bat dau|tinh)(?: lam)?(?: tu| vao)?(?: ngay| hom)? (?:mai|mot|nay|kia|\d{1,2}/\d{1,2}|\d{1,2})(?!\w)")
_DAY_SAID = re.compile(
    r"(?<!\w)(?:\d{1,2}/\d{1,2}(?:/\d{4})?|\d{4}-\d{2}-\d{2}|ngay \d{1,2}|(?:hom|bua) nay|(?<!suong )(?<!hoa )mai|ngay (?:kia|mot)"
    r"|thu (?:hai|ba|tu|nam|sau|bay|[2-7])|chu nhat|cuoi tuan|(?:moi|cach|sau) \w+ (?:ngay|tuan)|\w+ (?:ngay|tuan) (?:nua|mot lan|1 lan))(?!\w)"
)


def names_task_days(message: str) -> bool:
    """
    Người dùng có tự nêu ngày cho việc nào không (không tính ngày hái, ngày bắt đầu và ngày họ bận). Có thì giữ đúng ngày họ nói;
    không thì ngày là do Lavi chọn, Core được xếp lại theo quy tắc lịch.
    """
    for clause in re.split(r"[,;\n]|\.(?!\d)", split_busy(message)[1]):
        days = _DAY_SAID.findall(_START_SAID.sub(" ", fold_text(clause)))
        if len(days) > (1 if says_harvest(clause) else 0):
            return True
    return False


PLAN_CARD_CONTEXT = (
    "- Trong cuộc trò chuyện này Lavi ĐÃ soạn một thẻ kế hoạch (xem câu trả lời trước). Thuốc trong thẻ là thuốc Lavi đã chọn: "
    "người dùng hỏi xịt gì, chọn loại nào thì nêu đúng thuốc đó trước, nói vì sao, nhiều nhất thêm MỘT loại thay thế. "
    "Liều đã có trong thẻ nên KHÔNG viết con số liều nào; muốn nói liều thì phải gọi query_pesticide_store trong lượt này trước. "
    "Không mời lập kế hoạch lần nữa. Chỉ khi câu đang hỏi nói về kế hoạch, lịch hay thuốc trong thẻ thì mới nhắc bấm Áp dụng "
    "(nếu chưa bấm), muốn đổi thuốc thì nói tên thuốc; hỏi chuyện khác thì trả lời xong là dừng, không nhắc thẻ."
)


def made_plan_card(history: Optional[Sequence[Dict[str, Any]]]) -> bool:
    """Lavi đã trả lời kèm thẻ kế hoạch trong cuộc này (câu trả lời có nhắc bấm Áp dụng), không tính câu đang hỏi thêm."""
    return any(
        turn.get("role") == "assistant" and "áp dụng" in str(turn.get("content") or "").lower()
        and "kế hoạch" in str(turn.get("content") or "").lower() and PLAN_QUESTION_HEAD not in str(turn.get("content") or "")
        for turn in history or []
    )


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
    said_place = (_QUESTIONS["place"] in asked or OTHER_PLACE_HINT in asked) and (
        own_place_from_text(reply) or re.match(r"(?:o|chua noi noi) \w", text))
    if not (short_crop or said_place or _REPLY.search(text) or says_medicine(reply)):
        return None
    typed_plain = reply.isascii()
    reply = reply.strip()
    if _QUESTIONS["harvest"] in asked:
        reply = mark_harvest_reply(reply)
    if _QUESTIONS["medicine"] in asked and not says_medicine(reply):
        # "1 tháng, có" / "1 tháng, không": chữ có / không là trả lời câu hỏi phun thuốc
        tail = re.sub(r"chua biet|khong biet|ko biet|khong ro", " ", fold_text(reply))
        if re.search(r"(?<!\w)(?:khong|ko|k|hong|hok|khoi)(?!\w)", tail):
            reply += ", không phun thuốc"
        elif re.search(r"(?<!\w)(?:co|u|uh|ok|oke|duoc)(?!\w)", tail):
            reply += ", có phun thuốc"
    request = str(turns[-2].get("content") or "").strip().rstrip(".")
    # Web thật 25/12: nhờ lập ở Đà Nẵng, Lavi đang hỏi thì báo "vườn này ở Hưng Yên". Ghép cả hai tên thì không biết lấy
    # nơi nào nên thẻ vẫn ghi Đà Nẵng. Điều nói sau thay điều nói trước, ngày hái cũng vậy.
    place = own_place_from_text(reply)
    if place:
        request = drop_places(request)
        if not place_from_text(reply) and not place_from_reply(reply):
            reply += f", ở {place}"
    if extract_harvest_days_from_text(reply) is not None or harvest_is_unknown(reply):
        request = drop_harvest_time(request)
    # Cả hai câu gõ không dấu thì giữ không dấu, vì chỗ đọc tên bệnh và ngày hái xét câu có dấu / không dấu riêng
    return f"{request}. {fold_text(reply) if request.isascii() and typed_plain else reply}"
