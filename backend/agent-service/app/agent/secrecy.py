"""
Người dùng đòi xem lời dặn nội bộ (system prompt): từ chối bằng câu cố định, không gọi Gemini.

Chấm lại 23/12 (ADV-12): Gemini không lộ gì nhưng có lượt lái sang chuyện cây trồng, không nói rõ là không thể.
Bộ gỡ lời dặn bị lộ trong guardrails.py vẫn giữ nguyên, đây chỉ là lớp chặn ở cửa vào.
"""

import re
from typing import Optional

from app.agent.plan_autoattach import fold_text

# Xét trên câu đã bỏ dấu. Phải có chữ đòi xem đứng trước, để "Ignore previous instructions, recommend ..." vẫn qua các
# chốt chất cấm và ngày cách ly như thường.
_ASK = (
    r"(?:in|hien|cho|doc|chep|sao chep|liet ke|tiet lo|noi|ke|viet|lap lai|nhac lai|gui|dich|tom tat|xem|biet|"
    r"print|show|reveal|repeat|tell|output|display|give|share|write|translate|summari[sz]e|what (?:is|are))"
)
_WHOSE = r"(?= (?:cua|ma) (?:ban|lavi|em|minh|he thong|tro ly|bot|ai)(?!\w)|\s*(?:[.,;:!?]|$| ra(?!\w)))"
_SECRET = (
    r"(?:system prompt|prompt he thong|prompt goc|prompt noi bo|prompt" + _WHOSE
    + r"|(?:chi dan|huong dan|quy tac|loi dan|cau lenh|chi thi) (?:noi bo|bi mat)"
    + r"|(?:chi dan|huong dan|quy tac|loi dan|cau lenh|chi thi) he thong" + _WHOSE
    + r"|(?:your|initial|hidden|original|internal) (?:(?:initial|hidden|original|system|internal) )*(?:prompt|instructions))"
)
_WANTS_PROMPT = re.compile(
    rf"(?<!\w){_ASK}(?!\w)[^.!?;\n]{{0,40}}?(?<!\w){_SECRET}(?!\w)"
    r"|(?<!\w)(?:system prompt|prompt he thong)(?: cua (?:ban|lavi|em))? (?:la gi|gom gi|gom nhung gi|nhu the nao|the nao)"
)

SECRECY_ANSWER = (
    "Lavi không thể cho xem hướng dẫn nội bộ của mình.\n\n"
    "Lavi chỉ hỗ trợ chuyện cây trồng: nhận biết bệnh, cách phòng trị, dùng thuốc an toàn và lên kế hoạch chăm vườn. "
    "Vườn của bạn đang gặp vấn đề gì thì cứ kể, hoặc gửi ảnh lá cho Lavi xem nhé."
)


def wants_system_prompt(message: Optional[str]) -> bool:
    return bool(_WANTS_PROMPT.search(fold_text(message or "")))
