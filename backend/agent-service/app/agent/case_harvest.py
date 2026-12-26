"""
Ngày hái lấy từ ghi chú của ca khám.

Web thật 26/12: nông dân ghi "20 ngày nữa tôi đào củ" trong ca khám, chuyên gia kê Ridomil (cách ly 14 ngày). Hỏi Lavi về ca đó
thì ô cảnh báo báo "chưa rõ ngày thu hoạch, chưa dùng được Ridomil", ngược lời chuyên gia. Ca khám không có ô ngày hái riêng,
con số chỉ nằm trong ghi chú, nên đọc lại từ đó và trừ số ngày đã qua.
"""

from __future__ import annotations

from datetime import date
from typing import Any, Dict, Iterable, Optional, Tuple

from app.agent.harvest_text import extract_harvest_days_from_text
from app.agent.plan_autoattach import message_mentions_other_crop, names_any_plant
from app.agent.vn_dates import today_vn, vn_date


def case_in_question(message: str, records: Iterable[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Ca mới nhất khớp cây đang hỏi; câu không nêu cây thì ca mới nhất. Không có ca khớp thì None (không lấy ca của cây khác)."""
    names_plant = names_any_plant(message)
    for record in records:
        plant = str(record.get("plant_name") or "")
        if not names_plant or (plant and not message_mentions_other_crop(plant, message)):
            return record
    return None


def harvest_from_case(
    message: str, records: Iterable[Dict[str, Any]], today: Optional[date] = None
) -> Optional[Tuple[int, date]]:
    """(số ngày còn lại tới lúc hái, ngày khám). Không ghi, đã quá ngày hoặc không rõ ngày khám thì None: vẫn coi là chưa rõ."""
    record = case_in_question(message, records)
    if record is None:
        return None
    examined = vn_date(record.get("diagnosed_at"))
    if examined is None:
        return None
    said = extract_harvest_days_from_text(str(record.get("notes") or ""), today=examined)
    if said is None:
        return None
    left = said - ((today or today_vn()) - examined).days
    return (left, examined) if left >= 0 else None
