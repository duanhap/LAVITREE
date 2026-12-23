"""
Người dùng gắn @ nhiều thứ trong một câu (vườn, bệnh trong Sổ tay, ảnh): nói rõ cho Lavi thứ nào là điều đang hỏi,
thứ nào là vườn của họ. Web thật 24/12: gắn vườn cà chua và bệnh vảy táo thì bệnh bị bỏ qua, hoặc bị trộn vào vườn.
"""
from typing import Any, Dict, List, Optional

from app.agent.plan_autoattach import _PLANT_PREFIX_NAMES, _own_plant_in_message, is_other_crop, message_mentions_other_crop


def crop_of(disease_code: Optional[str]) -> str:
    return _PLANT_PREFIX_NAMES.get((disease_code or "").split("___", 1)[0], "")


def is_about_other_crop(care_plan: Optional[Dict[str, Any]], disease_code: Optional[str], message: str) -> bool:
    """Bệnh gắn kèm, ảnh hoặc lời nói là của cây khác cây trong kế hoạch: ngày hái của kế hoạch không dùng cho cây đó."""
    plant = str((care_plan or {}).get("plant_name") or "")
    if not plant or _own_plant_in_message(plant, message):
        return False  # "cà chua bị bệnh này phun gì": vẫn hỏi cho vườn cà chua dù thẻ bệnh là của táo
    return is_other_crop(plant, disease_code) or message_mentions_other_crop(plant, message)


def medicine_crop_mismatch(
    care_plan: Optional[Dict[str, Any]], disease_code: Optional[str], message: str, *, plan_chosen: bool, has_photo: bool,
) -> bool:
    """
    Bệnh gắn kèm là của cây này, câu hỏi (hoặc vườn được gắn) lại là cây khác: không lấy thuốc của bệnh đó.
    Người dùng nói rõ cây của bệnh ("cây táo phun gì"), hoặc gửi ảnh lá của cây đó, thì vẫn tra bình thường.
    """
    crop = crop_of(disease_code)
    if not crop or _own_plant_in_message(crop, message):
        return False
    if message_mentions_other_crop(disease_code, message):
        return True
    plant = str((care_plan or {}).get("plant_name") or "")
    if not plant or not is_other_crop(plant, disease_code):
        return False
    return _own_plant_in_message(plant, message) or (plan_chosen and not has_photo)


def tag_notes(
    *,
    message: str,
    care_plan: Optional[Dict[str, Any]],
    disease_code: Optional[str],
    text_disease: Optional[str] = None,
    image_context: Optional[Dict[str, Any]] = None,
) -> List[str]:
    """`disease_code` là bệnh gắn kèm hoặc bệnh máy nhận từ ảnh ở lượt này."""
    notes: List[str] = []
    plan = care_plan or {}
    plant, title = str(plan.get("plant_name") or ""), str(plan.get("title") or "kế hoạch")
    plan_disease = str(plan.get("disease_code") or "")
    crop = crop_of(disease_code)
    source = "Ảnh" if image_context else "Bệnh gắn kèm"
    if plant and is_other_crop(plant, disease_code):
        notes.append(
            f"- THẺ GẮN KHÁC CÂY: {source} ({disease_code}) là của cây {crop}, còn kế hoạch \"{title}\" trồng {plant}. Nói rõ điều này trong câu đầu, "
            f"rồi trả lời đúng điều họ hỏi. Hỏi có lây sang vườn không: chỉ khẳng định khi tài liệu có nói, không thì nói bệnh này thường gặp ở {crop}. "
            f"KHÔNG lấy thuốc, liều của bệnh này cho vườn {plant}, KHÔNG lấy ngày hái của vườn {plant} tính cho {crop}, KHÔNG tự sửa kế hoạch. "
            "Hỏi thuốc hoặc cách chữa mà không rõ cho cây nào thì hỏi lại một câu ngắn."
        )
    elif plant and message_mentions_other_crop(plant, message):
        notes.append(
            f"- THẺ GẮN KHÁC CÂY: người dùng gắn kế hoạch \"{title}\" (trồng {plant}) nhưng câu hỏi nói về cây khác. Trả lời cho cây trong câu hỏi; "
            f"KHÔNG dùng ngày hái, bệnh, thuốc của vườn {plant} cho cây đó. Cần ngày hái thì hỏi lại."
        )
    elif plant and disease_code and plan_disease and disease_code != plan_disease and not disease_code.endswith("healthy"):
        notes.append(
            f"- {source.upper()} KHÁC BỆNH TRONG KẾ HOẠCH: đang hỏi {disease_code} cho vườn \"{title}\", kế hoạch này theo dõi {plan_disease}. "
            f"Trả lời về {disease_code} trước. Hỏi vườn có bị bệnh này không thì nêu dấu hiệu để phân biệt hai bệnh, không khẳng định khi chưa có ảnh. "
            "Không tự đổi bệnh trong kế hoạch."
        )
    elif not plant and disease_code and not image_context and message_mentions_other_crop(disease_code, message):
        notes.append(
            f"- THẺ GẮN KHÁC CÂY: bệnh gắn kèm ({disease_code}) là của cây {crop}, câu hỏi lại nói về cây khác. Nói rõ điều này trong câu đầu; "
            "KHÔNG lấy thuốc của bệnh này cho cây kia, mời tả dấu hiệu hoặc gửi ảnh lá."
        )
    if text_disease and disease_code and text_disease != disease_code and not image_context:
        notes.append(
            f"- Người dùng gắn bệnh {disease_code} và nhắc thêm {text_disease} trong câu: xét cả hai. Hỏi khác nhau thế nào thì tra sổ tay cả hai rồi so sánh."
        )
    tagged = (image_context or {}).get("tagged_disease_code")
    if tagged and tagged != disease_code:
        notes.append(
            f"- Người dùng gửi ảnh và gắn thêm bệnh {tagged} (cây {crop_of(tagged) or 'chưa rõ'}) để so. \"Bệnh này\" trong câu hỏi là {tagged}, "
            f"KHÔNG phải bệnh trong kế hoạch. BẮT BUỘC trả lời ngay sau câu kết quả ảnh: ảnh giống {disease_code}, không giống {tagged}, "
            "rồi nêu dấu hiệu khác nhau giữa hai bệnh đó (khác cây thì nói rõ hai bệnh ở hai cây). KHÔNG tự chọn bệnh họ gắn."
        )
    return notes
