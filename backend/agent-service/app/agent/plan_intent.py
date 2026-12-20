"""Nhận biết câu nhờ Lavi TẠO kế hoạch chăm vườn, để bảo đảm lượt đó thật sự gọi công cụ tạo thẻ đề xuất."""
import re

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
    "Việc phun thuốc chỉ đưa vào khi người dùng nhờ phun hoặc hỏi xịt thuốc gì: khi đó BẮT BUỘC gọi query_pesticide_store, rồi thêm "
    "MỘT lần phun step_type SPRAY kèm product_id của thuốc hợp bệnh nhất trong kết quả, ghi liều đúng theo kho (kho chưa có liều riêng cho "
    "cây này thì dùng liều chung của kho, ghi rõ là liều chung và nhắc xem lại nhãn; không tự đặt số), và nói đây là gợi ý, người dùng đổi thuốc được. "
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
