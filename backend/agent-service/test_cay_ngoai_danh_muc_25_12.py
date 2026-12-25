"""Web thật 25/12: vườn đang có kế hoạch cà chua, hỏi ca bưởi thì Lavi lấy ngày hái của cà chua cho bưởi."""
from unittest.mock import patch

import pytest

import test_lavi_dates_harvest as base
from app.agent.plan_autoattach import message_mentions_other_crop, names_any_plant
from app.agent.resilience import circuit_breaker

PLANS = [{"id": base.PLAN_A, "plant_name": "Cà chua", "title": "Cà chua lô A", "days_to_harvest": 30}]
ASK_PLAN = "Lập kế hoạch chữa bệnh ghẻ sẹo trên cây bưởi theo lời chuyên gia dặn giúp tôi."


@pytest.fixture(autouse=True)
def _reset():
    circuit_breaker.reset()
    with patch("app.agent.react_agent._is_real_streaming_enabled", return_value=False):
        yield


@pytest.mark.parametrize("message", [
    "Chuyên gia kết luận ca bưởi của tôi là bệnh gì, phun thuốc nào?", "quýt bị vàng lá", "chuối bị đốm lá", "dưa lưới bị phấn trắng",
    "cây nhãn bị sâu", "cay buoi bi benh gi", "vuon quyt bi vang la", "khoai lang bị sùng",
])
def test_unlisted_plant_is_another_crop(message):
    assert message_mentions_other_crop("Cà chua", message) is True
    assert names_any_plant(message) is True


@pytest.mark.parametrize("message", [
    "vỏ chuối ủ phân tưới được không", "bánh dầu đậu phộng bón lúc nào", "cà chua trồng cạnh cây bưởi bị mốc", "vuon toi bi vang la",
    "cay vai la bi dom", "vuon buoi sang tuoi duoc khong", "cây này điều trị sao", "nhãn thuốc ghi gì", "sáng nay buổi nào phun được",
    "cay oi heo qua", "cây tôi bị héo",
])
def test_other_words_do_not_drop_the_plan(message):
    assert message_mentions_other_crop("Cà chua", message) is False


def test_citrus_plan_covers_pomelo():
    assert message_mentions_other_crop("Cam / Cây có múi", "cây bưởi hôm nay làm gì") is False
    assert message_mentions_other_crop("Cam / Cây có múi", "chuối bị đốm lá") is True


@pytest.mark.parametrize("first", [
    "Chuyên gia kết luận ca bưởi của tôi là bệnh gì, phun thuốc nào?",
    "hôm nay tôi cần làm gì",
])
def test_plan_for_pomelo_asks_its_own_harvest(first):
    conv = f"conv-buoi-{len(first)}"
    full = {**base._full_plan(), "disease_code": None}
    base._run(first, "Đây là câu trả lời.", plans=PLANS, full_plan=full, conv=conv)
    resp, *_ = base._run(ASK_PLAN, "xong", plans=PLANS, full_plan=full, conv=conv)
    assert "bao lâu nữa bạn hái" in resp.final_answer


@pytest.mark.parametrize("message, asked", [
    (ASK_PLAN, True),
    ("Lập kế hoạch trồng khoai tây giúp tôi", True),
    ("Lập kế hoạch trồng cà chua giúp tôi", False),
    ("Lập kế hoạch cho cây bưởi, 2 tháng nữa hái", False),
])
def test_web_carries_the_tomato_harvest_into_a_new_chat(message, asked):
    """Web gửi harvest_days_left=30 lấy từ đoạn chat trước, trùng ngày hái của vườn cà chua."""
    resp, *_ = base._run(message, "xong", plans=PLANS, conv=f"conv-moi-{len(message)}", harvest_days_left=30)
    assert ("bao lâu nữa bạn hái" in resp.final_answer) is asked


def test_harvest_chosen_on_the_page_is_kept():
    resp, *_ = base._run(ASK_PLAN, "xong", plans=PLANS, conv="conv-tu-chon", harvest_days_left=45)
    assert "bao lâu nữa bạn hái" not in resp.final_answer


@pytest.mark.parametrize("notes, step_types, added", [
    ("Tỉa cành bị ghẻ rồi đem đốt. Sau mưa kiểm tra lại lá non.", ["SPRAY", "RECHECK"], "Tỉa cành bị ghẻ rồi đem đốt."),
    ("Tỉa cành bị ghẻ rồi đem đốt.", ["CULTURAL", "RECHECK"], None),
    ("Đừng tỉa cành lúc này. Chờ khô ráo.", ["SPRAY"], None),
    ("Sau mưa kiểm tra lại.", ["RECHECK"], None),
])
def test_care_the_expert_asked_for_is_not_lost(notes, step_types, added):
    from types import SimpleNamespace

    from app.mcp.tools import _add_missing_expert_care

    records = [
        {"expert_confirmed": True, "disease_name": "Bệnh mốc sương", "expert_notes": "Nhổ bỏ cây bệnh."},
        {"expert_confirmed": True, "disease_name": "Bệnh ghẻ sẹo", "expert_notes": notes},
    ]
    ops = [{"op": "create_plan", "steps": [{"step_type": t, "scheduled_date": "2026-12-26", "step_order": 1} for t in step_types]}]
    _add_missing_expert_care(ops, ASK_PLAN, "u1", SimpleNamespace(fetch_farmer_diagnosis_history=lambda **_: records))
    first = ops[0]["steps"][0]
    assert (first["notes"] == added and first["step_type"] == "CULTURAL" and "step_order" not in ops[0]["steps"][1]) if added else (
        len(ops[0]["steps"]) == len(step_types))


def test_harvest_the_farmer_said_is_kept():
    conv = "conv-buoi-noi-ngay"
    base._run("cây bưởi nhà tôi 2 tháng nữa hái, tưới sao", "Tưới gốc.", plans=[], conv=conv)
    resp, *_ = base._run(ASK_PLAN, "xong", plans=[], conv=conv)
    assert "bao lâu nữa bạn hái" not in resp.final_answer


@pytest.mark.parametrize("message, expected", [
    ("5 ngày nữa hái", True), ("à 5 ngày nữa là thu hoạch rồi", True), ("2 tháng nữa hái", False),
    ("5 ngày nữa hái thì phun được không?", False), ("5 ngày nữa hái phun thuốc gì", False), ("mai có mưa không", False),
])
def test_new_harvest_day_changes_the_card(message, expected):
    from datetime import timedelta

    from app.agent.plan_card import corrects_card_harvest
    from app.agent.vn_dates import today_vn

    card = {"harvest_date": (today_vn() + timedelta(days=60)).isoformat()}
    assert corrects_card_harvest(card, message, today_vn()) is expected


def test_card_from_the_expert_is_redone_from_the_expert():
    from app.agent.plan_card import card_request

    card = {"title": "Chữa bệnh ghẻ sẹo trên cây bưởi", "plant_name": "Cam / Cây có múi",
            "steps": [{"title": "Phun Antracol", "dosage_text": "Theo nhãn, hỏi lại chuyên gia"}]}
    text = card_request(card, "5 ngày nữa hái")
    assert "ghẻ sẹo" in text and "theo lời chuyên gia dặn" in text and text.endswith("5 ngày nữa hái")
    assert "chuyên gia" not in card_request({**card, "steps": []}, "5 ngày nữa hái")
