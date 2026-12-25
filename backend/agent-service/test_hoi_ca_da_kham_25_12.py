"""Web thật 25/12: mở ca nho chuyên gia đã sửa, hỏi "chuyên gia kết luận gì, lúc đầu đoán gì" mà Lavi mở đầu bằng vườn cà chua và không trả lời."""
from unittest.mock import patch

import pytest

import test_care_question as care
import test_knowledge_prefetch as prefetch
from app.agent.react_agent import _asks_past_exam
from test_anh_chua_chac_24_12 import _fresh  # noqa: F401
from test_task41_real_streaming import MockChunk, MockPart

TEST_ENV = prefetch.TEST_ENV
GRAPE = "Grape___Black_rot"
ASK = "Chuyên gia kết luận ca nho này là bệnh gì, lúc đầu Lavi đoán gì, và giờ tôi dùng thuốc nào?"
HISTORY = {"is_authenticated": True, "total_diagnoses": 1, "records": [{
    "diagnosis_id": "d1", "class_code": GRAPE, "disease_name": "Bệnh thối đen trên nho", "plant_name": "Nho",
    "expert_confirmed": True, "first_guess": "Bệnh đốm vòng khoai tây", "expert_notes": "Bác cắt lá bệnh nhé",
}]}


def _turn(message, code=GRAPE, owner=f"user:{care.base.USER}"):
    tools = {**prefetch._both({"total": 0, "disease_code": GRAPE, "is_fallback": False, "items": []}),
             "lookup_farmer_history": prefetch._ok("lookup_farmer_history", HISTORY)}
    with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick", return_value=[]):
        _, prompts, calls = prefetch._run(
            [[MockChunk([MockPart(text="Chuyên gia kết luận là thối đen.")])]], tools,
            message=message, disease_code=code, conversation_id="ca-da-kham", owner_id=owner,
        )
    return prompts[0][-1]["parts"][0]["text"], calls


def test_history_is_read_before_answering():
    prompt, calls = _turn(ASK)
    assert sorted(calls) == ["lookup_disease_knowledge", "lookup_farmer_history", "query_pesticide_store"]
    assert "Bệnh đốm vòng khoai tây" in prompt and "Bác cắt lá bệnh nhé" in prompt and "CÁC LẦN KHÁM LÁ" in prompt


def test_history_without_a_known_disease():
    prompt, calls = _turn("chuyên gia kết luận gì vậy", code=None)
    assert calls == ["lookup_farmer_history"] and "Bệnh đốm vòng khoai tây" in prompt


def test_typed_disease_outside_the_handbook_is_still_reported():
    prompt, calls = _turn("chuyên gia kết luận ca bưởi của tôi là bệnh gì, phun thuốc gì", code=None)
    assert calls == ["lookup_farmer_history"] and "KHÔNG tự nêu cách chữa hay tên thuốc" in prompt


def test_guest_or_plain_question_does_not_read_history():
    assert "lookup_farmer_history" not in _turn(ASK, owner="guest:abc")[1]
    assert "lookup_farmer_history" not in _turn("Bệnh này có lây không?")[1]


@pytest.mark.parametrize("message,expected", [
    (ASK, True), ("chuyen gia ket luan gi vay", True), ("ca bệnh này xử lý sao", True), ("ban đầu máy đoán bệnh gì", True),
    ("lần khám gần nhất của tôi là bệnh gì", True), ("ca chua nay bi benh gi", False), ("cà chua này bị gì", False),
    ("cà phê này bị gì", False), ("lúc đầu mùa mưa phun gì", False), ("có cần hỏi chuyên gia không", False),
])
def test_when_it_is_about_a_past_exam(message, expected):
    assert _asks_past_exam(message) is expected


def test_only_plan_of_another_crop_is_not_attached():
    for message in ("ca nho này giờ làm gì", "nho bị vậy thì xử lý sao"):
        assert "KẾ HOẠCH CHĂM VƯỜN ĐANG CHỌN" not in care._prompt(message, f"ca-nho-{len(message)}", disease_code=GRAPE)
    kept = care._prompt("vườn cà chua của tôi có bị lây không", "ca-nho-kept", disease_code=GRAPE)
    assert "KẾ HOẠCH CHĂM VƯỜN ĐANG CHỌN" in kept


@pytest.mark.parametrize("message,expected", [
    ("thuốc chuyên gia gợi ý mua ở đâu", True), ("chuyên gia khuyên dùng thuốc gì", True), ("chuyên gia kê thuốc nào", True),
    ("có chuyên gia nào không", False),
])
def test_asking_about_the_expert_medicine(message, expected):
    assert _asks_past_exam(message) is expected


def test_long_notes_keep_the_attached_medicines():
    from app.mcp.tools import _expert_notes_for_model

    line = "Thuốc tham khảo: Ridomil Gold (dạng bột), cách ly 7 ngày"
    kept = _expert_notes_for_model("a" * 900 + f"\n\n{line} (https://lavitree.io.vn/store/12)")
    assert kept == "a" * 600 + "\n" + line + " [product_id 12]"
    assert _expert_notes_for_model("  Bác cắt lá  ") == "Bác cắt lá" and _expert_notes_for_model(None) is None


def test_plan_from_the_expert_reads_the_exam_first():
    prompt, calls = _turn(
        "Lập kế hoạch chữa bệnh ghẻ sẹo trên cây bưởi theo lời chuyên gia dặn giúp tôi, 2 tháng nữa hái, không phun thuốc.", code=None)
    assert "lookup_farmer_history" in calls
    assert "KẾ HOẠCH THEO LỜI CHUYÊN GIA" in prompt and "Bác cắt lá bệnh nhé" in prompt


def test_plain_plan_does_not_read_the_exam():
    prompt, calls = _turn("Lập kế hoạch chữa bệnh thối đen trên nho, 2 tháng nữa hái, không phun thuốc.")
    assert "lookup_farmer_history" not in calls and "KẾ HOẠCH THEO LỜI CHUYÊN GIA" not in prompt


def test_product_tag_never_reaches_the_card():
    from app.mcp.tools import _drop_product_tags

    ops = [{"op": "create_plan", "title": "Chữa ghẻ sẹo", "notes": "Antracol, cách ly 7 ngày [product_id 2]",
            "steps": [{"title": "Phun Antracol (tuần 2)", "notes": "Dùng product_id: 2 nhé", "product_id": 2}]}]
    _drop_product_tags(ops)
    assert ops[0]["notes"] == "Antracol, cách ly 7 ngày" and ops[0]["steps"][0] == {
        "title": "Phun Antracol (tuần 2)", "notes": "Dùng nhé", "product_id": 2}


@pytest.mark.parametrize("dose,said,code,kept", [
    ("Pha 40-50g cho bình 16L nước", "Phun khi trời mát", None, False),
    ("Pha 40-50g cho bình 16L nước", "Pha 40 đến 50 g cho bình 16 lít", None, True),
    ("Pha 60g cho bình 16L", "Pha 40 g cho bình 16 lít", None, False),
    ("Pha 40-50g cho bình 16L nước", "Phun khi trời mát", GRAPE, True),  # có Sổ tay thì theo luật liều cũ
    ("Theo lời chuyên gia", "Phun khi trời mát", None, True),
])
def test_dose_must_come_from_the_expert(dose, said, code, kept):
    from types import SimpleNamespace

    from app.mcp.tools import DOSE_NOT_GIVEN, _keep_expert_doses_only

    note = f"{said}\n\nThuốc tham khảo: Antracol 70WP, cách ly 7 ngày (https://lavitree.io.vn/store/2)"
    client = SimpleNamespace(fetch_farmer_diagnosis_history=lambda **_: [{"expert_confirmed": True, "expert_notes": note}])
    ops = [{"op": "create_plan", "disease_code": code, "steps": [{"step_type": "SPRAY", "product_id": 2, "dosage_text": dose}]}]
    _keep_expert_doses_only(ops, "Lập kế hoạch theo lời chuyên gia dặn giúp tôi", "u1", client)
    assert ops[0]["steps"][0]["dosage_text"] == (dose if kept else DOSE_NOT_GIVEN)
