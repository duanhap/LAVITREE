"""
Câu hỏi chăm sóc chung (tưới, bón, làm giàn...) không nhắc bệnh, sâu hay thuốc.

Web thật 23/12: hỏi "hướng dẫn hệ thống tưới nhỏ giọt cho cà chua", tài khoản có kế hoạch cà chua ghi bệnh nhện đỏ thì
Lavi nói về nhện đỏ, không trả lời cách tưới. Bảo thủ: còn nghi ngờ thì trả False để đi luồng cũ.
"""

import re
from typing import Optional

from app.agent.disease_mentions import describes_symptoms
from app.agent.guardrails import CHEMICAL_PESTICIDES_PHI, UNVERIFIED_CHEMICALS, _contains_term, find_banned_substances
from app.agent.plan_autoattach import _prepare_message, fold_text

_CARE = re.compile(
    r"(?<!\w)(?:tuoi|bon (?:phan|lot|thuc|voi|bao nhieu|gi|the nao|nhu the nao)|phan bon|lam dat|len luong|lam gian|cam coc|"
    r"tia (?:canh|choi|la|ngon)|bam ngon|gieo|uom|trong (?:the nao|nhu the nao|cach|vao|mua|day|thua)|cach trong|khoang cach|"
    r"mat do|phu goc|tu goc|phu bat|che phu|thu phan)(?!\w)"
)
_HEALTH = re.compile(
    r"(?<!\w)(?:bị|bệnh|sâu|rầy|rệp|nhện|bọ|nấm|virus|vi rút|khuẩn|đốm|thối|héo|mốc|vàng|cháy|xoăn|úa|rụng|chết|khảm|sương mai|"
    r"phấn trắng|thuốc|phun|xịt|trị|chữa|liều|khỏi|lây|chế phẩm|cách ly)(?!\w)"
)
# Gõ không dấu: "sau" có thể là "sâu", "bi" có thể là "bị", nên cứ gặp là đi luồng cũ
_HEALTH_FOLDED = re.compile(
    r"(?<!\w)(?:bi|benh|sau|ray|rep|nhen|bo|nam|virus|vi rut|khuan|dom|thoi|heo|moc|vang|chay|xoan|ua|rung|chet|kham|suong mai|"
    r"phan trang|thuoc|phun|xit|tri|chua (?!hong|bi)|lieu|khoi|lay|che pham|cach ly)(?!\w)"
)
_SCHEDULE = re.compile(
    r"(?<!\w)(?:ke hoach|lich|hom nay|ngay mai|mai|hom qua|tuan nay|tuan toi|tuan sau|buoc|doi sang|doi ngay|nhac|dang ky|xong)(?!\w)"
)
# "Tưới phun mưa", "vòi phun" là cách tưới, không phải phun thuốc
_SPRINKLER = re.compile(r"(?<!\w)(?:tưới phun(?: mưa| sương)?|phun mưa|phun sương|vòi phun|tuoi phun(?: mua| suong)?|phun mua|phun suong|voi phun)(?!\w)")


def is_general_care_question(message: Optional[str]) -> bool:
    if not message or not message.strip():
        return False
    norm, folded, accented = _prepare_message(message)
    # "cà chua tươi", "cây một tháng tuổi" bỏ dấu trùng với "tưới"
    care_text = fold_text(re.sub(r"(?<!\w)(?:tươi|tuổi)(?!\w)", " ", norm)) if accented else folded
    if not _CARE.search(care_text) or _SCHEDULE.search(folded):
        return False
    text = _SPRINKLER.sub(" ", norm if accented else folded)
    if (_HEALTH if accented else _HEALTH_FOLDED).search(text) or describes_symptoms(text):
        return False
    return not find_banned_substances(message) and not any(
        _contains_term(message, term) for term in [*CHEMICAL_PESTICIDES_PHI, *UNVERIFIED_CHEMICALS]
    )
