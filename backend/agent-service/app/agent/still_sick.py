"""
Đã phun, đã kiểm tra mà cây vẫn bệnh (người dùng hỏi 26/12: "kế hoạch chỉ 1 lần phun, xong rồi thì sao?").
Thử với Gemini: Lavi chỉ khuyên bằng chữ, không có thẻ, và bảo phun lại đúng thuốc vừa phun. Ở đây: sửa kế hoạch đang có,
thêm một lần phun và một lần kiểm tra, ưu tiên thuốc khác, và luôn nhắc có thể đoán sai bệnh nên cần chuyên gia.
"""
from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Any, Dict, List, Optional

from app.agent.plan_autoattach import fold_text

_STILL_SICK = re.compile(
    r"(?<!\w)van (?:(?:con|dang|bi|thay|cu) ){0,3}(?:benh|nang hon|lan|dom|bi)(?!\w)"
    r"|(?<!\w)(?:chua|khong|ko|k|hong|chang) (?:(?:thay|he|duoc|co) ){0,2}(?:do|khoi|giam|bot|het benh|an thua)(?!\w)"
    r"|(?<!\w)benh (?:van|nang hon|lan them|lan rong|quay lai|tai lai|bi lai)(?!\w)"
)
# Kho chưa ghi khoảng cách thì phun lại cùng thuốc phải cách ít nhất chừng này (nhóm chọn cho an toàn; kho có ghi thì Core kiểm theo kho)
MIN_DAYS_SAME_MEDICINE = 7
_ONLY_IF = re.compile(r"(?<!\w)(?:neu|lo|nho|gia su|truong hop) ")


def says_still_sick(message: str) -> bool:
    text = fold_text(message or "")
    return bool(_STILL_SICK.search(text)) and not _ONLY_IF.search(text)


def _done(plan: Optional[Dict[str, Any]], kind: str) -> List[Dict[str, Any]]:
    return [s for s in (plan or {}).get("steps") or [] if s.get("step_type") == kind and s.get("status") == "DONE"]


def treatment_failed(message: str, plan: Optional[Dict[str, Any]]) -> bool:
    """Kế hoạch đang chọn đã có lần phun hoặc kiểm tra làm xong, và người dùng nói cây vẫn bệnh."""
    return bool(plan and plan.get("disease_code")) and bool(_done(plan, "SPRAY") or _done(plan, "RECHECK")) and says_still_sick(message)


def used_product_ids(plan: Optional[Dict[str, Any]]) -> set:
    return {s["product_id"] for s in _done(plan, "SPRAY") if s.get("product_id")}


def instruction(plan: Dict[str, Any]) -> str:
    sprayed = "; ".join(
        f"{s.get('product_name') or s.get('title')} (product_id {s.get('product_id') or 'không rõ'}) ngày {str(s.get('scheduled_date') or '')[:10]}"
        for s in _done(plan, "SPRAY")
    )
    return (
        "Người dùng đã làm theo kế hoạch ĐANG CÓ ở trên mà CÂY VẪN BỆNH. BẮT BUỘC gọi propose_care_plan_change với care_plan_id của kế hoạch đó "
        "để hiện thẻ sửa, KHÔNG dùng create_plan, KHÔNG chỉ khuyên bằng chữ, KHÔNG sửa hay xóa việc đã làm xong. "
        f"Thuốc đã phun: {sprayed or 'chưa phun lần nào'}. "
        "Gọi query_pesticide_store trước, rồi add_step ĐÚNG MỘT bước SPRAY dùng thuốc KHÁC thuốc đã phun, hợp bệnh và kịp ngày hái, kèm product_id và "
        f"liều theo kho. Kho không còn thuốc nào khác hợp bệnh mới dùng lại thuốc cũ, cách lần phun trước đủ số ngày trong kho và ít nhất {MIN_DAYS_SAME_MEDICINE} ngày, rồi nói rõ lý do. "
        "Rồi add_step một bước RECHECK sau lần phun đó 3 ngày. Kế hoạch đã có bước SPRAY chưa làm thì giữ bước đó, không thêm nữa. "
        "Tên việc chỉ ghi ngắn \"Phun\" kèm tên thuốc, không ghi lý do trong tên. Kho chỉ có một thuốc thì nói \"kho chưa có thuốc khác cho bệnh này\", KHÔNG nói hết hàng. "
        "Người dùng nói không phun, hoặc không có thuốc nào kịp ngày hái, thì chỉ add_step CULTURAL dọn lá bệnh và RECHECK. "
        "Các việc khác giữ nguyên. Trả lời ngắn: thẻ thêm việc gì, vì sao chọn thuốc đó, KHÔNG nhắc lại liều (đã có trong thẻ), "
        "KHÔNG khẳng định bệnh đã kháng thuốc. PHẢI nói thêm một câu: phun rồi mà không đỡ thì có thể là bệnh khác, nên chụp lại lá hoặc hỏi chuyên gia trước khi phun tiếp."
    )


def repeats_medicine(operations: Any, plan: Optional[Dict[str, Any]], store: List[Dict[str, Any]]) -> Optional[str]:
    """Thẻ chỉ phun lại thuốc vừa phun trong khi kho còn loại khác: trả về lời nhắc cho mô hình, không thì None."""
    used = used_product_ids(plan)
    others = list(dict.fromkeys(
        f"{m.get('name') or m.get('product_name')} (product_id {m.get('id')})" for m in store
        if m.get("id") and m["id"] not in used and m.get("medicine_type") in ("Hóa học", "Sinh học")
    ))
    for op in operations or []:
        get = getattr(op, "get", lambda _k: None)
        if get("op") != "add_step" or get("product_id") not in used:
            continue
        if others:
            return f"Thuốc này vừa phun mà cây chưa đỡ. Gọi lại với một thuốc khác trong kho: {'; '.join(others[:4])}."
        last = max(str(s.get("scheduled_date") or "")[:10] for s in _done(plan, "SPRAY") if s.get("product_id") == get("product_id"))
        try:
            soonest = date.fromisoformat(last) + timedelta(days=MIN_DAYS_SAME_MEDICINE)
            too_soon = date.fromisoformat(str(get("scheduled_date"))[:10]) < soonest
        except ValueError:
            continue
        if too_soon:
            return f"Thuốc này phun ngày {last}, phun lại quá gần. Gọi lại với ngày phun từ {soonest} trở đi, bước RECHECK sau đó 3 ngày."
    return None
