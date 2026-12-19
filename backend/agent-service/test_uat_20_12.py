"""UAT 20/12/2026 trên web thật (loi-code/28): 4 lỗi nặng, dùng đúng câu đã gặp."""
from __future__ import annotations

import os
import sys
from datetime import date
from unittest.mock import patch

import pytest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import test_lavi_dates_harvest as base
from app.agent.crop_correction import corrected_code, find_crop_correction
from app.agent.guardrails import build_stream_filter_context, filter_stream_segment, strip_unsourced_dosage
from app.agent.harvest_text import extract_harvest_days_from_text
from app.agent.memory import stm_memory
from app.agent.react_agent import ReActAgent
from app.agent.resilience import circuit_breaker
from app.agent.vn_dates import fix_harvest_date_mismatch
from app.rag.pipeline import ALL_38_MODEL_CLASSES

ORTIVA = "Thuốc trừ bệnh Ortiva® 600SC 100ml"
TODAY = date(2026, 12, 20)


class TestPackSizeInProductName:
    ANSWER = (
        "Hôm qua bạn có 2 việc chưa làm:\n"
        "* **Cắt tỉa lá** (đã qua 1 ngày).\n"
        f"* **Phun {ORTIVA} (lần 1)** (đã qua 1 ngày).\n\n"
        "Lịch sắp tới:\n"
        "- 23/12: Phun Ortiva 600SC 100ml (lần 2)"
    )

    def test_schedule_lines_are_kept(self):
        assert strip_unsourced_dosage(self.ANSWER, [], [ORTIVA]) == self.ANSWER

    @pytest.mark.parametrize("line", [
        "Pha 25 ml Ortiva 600SC cho bình 16 lít.",
        "Pha Ortiva® 600SC 100ml cho bình 16 lít.",
        "Pha Ortiva 600SC 100ml/bình.",
        f"Phun {ORTIVA}, pha 30ml mỗi bình.",
        "Phun thuốc khác 600SC 100ml nhé.",
    ])
    def test_real_doses_are_still_removed(self, line):
        out = strip_unsourced_dosage(f"Chào bạn.\n{line}", [], [ORTIVA])
        assert line not in out and "lược bỏ liều lượng" in out

    def test_stream_filter_agrees(self):
        ctx = build_stream_filter_context(harvest_days_left=31, product_names=[ORTIVA])
        assert filter_stream_segment(f"- Phun {ORTIVA} (lần 1).", ctx)[0] == "emit"
        assert filter_stream_segment("Pha 25 ml Ortiva cho bình 16 lít.", ctx)[0] != "emit"

    def test_agent_keeps_spray_step(self):
        plan = base._full_plan()
        plan["steps"] = [{
            "id": "s1", "title": f"Phun {ORTIVA} (lần 1)", "step_type": "SPRAY", "status": "TODO",
            "scheduled_date": "2026-12-12", "product_name": ORTIVA, "product_phi_days": 7, "product_is_allowed": True,
        }]
        resp, _, _, _ = base._run(
            "Hôm nay tôi phải làm gì ngoài vườn?", f"Bạn còn việc:\n- Phun {ORTIVA} (lần 1)",
            plans=[{"id": base.PLAN_A, "plant_name": "Cà chua", "days_to_harvest": 30}], full_plan=plan, conv="uat2012-1",
        )
        assert ORTIVA in resp.final_answer
        assert "lược bỏ liều lượng" not in resp.final_answer


class TestCropCorrection:
    @pytest.mark.parametrize("text", [
        "Sửa lại nhé, đây là cây cà chua chứ không phải khoai tây",
        "khong phai khoai tay dau, ca chua day",
        "không phải khoai tây, là cà chua",
    ])
    def test_detects(self, text):
        c = find_crop_correction(text)
        assert (c.right, c.wrong) == ("Tomato", "Potato")

    @pytest.mark.parametrize("text", [
        "khoai tây nhà tôi bị đốm", "cà chua không phải bệnh đốm vòng", "Cây trong kế hoạch là cà chua không phải khoai tây", "",
    ])
    def test_ignores_other_sentences(self, text):
        assert find_crop_correction(text) is None

    def test_code_moves_to_right_crop_or_is_dropped(self):
        c = find_crop_correction("là cà chua chứ không phải khoai tây")
        assert corrected_code("Potato___Early_blight", c, ALL_38_MODEL_CLASSES) == "Tomato___Early_blight"
        assert corrected_code("Grape___Black_rot", c, ALL_38_MODEL_CLASSES) == "Grape___Black_rot"
        grape = find_crop_correction("là cây nho chứ không phải khoai tây")
        assert corrected_code("Potato___Early_blight", grape, ALL_38_MODEL_CLASSES) is None

    def _turn(self, message, conv, disease_code="Potato___Early_blight"):
        circuit_breaker.reset()
        seen = {}

        def fake_gemini(**kwargs):
            seen.setdefault("tools", {t["name"] for t in kwargs.get("tools_declarations") or []})
            seen.setdefault("prompt", kwargs["contents"][-1]["parts"][0].get("text", ""))
            return base._Resp("Xin lỗi bạn, đây là cà chua bị đốm vòng.")

        with patch("app.agent.react_agent.core_api_client.list_active_care_plans_quick",
                   return_value=[{"id": base.PLAN_A, "plant_name": "Cà chua", "days_to_harvest": 30}]), \
             patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=base._full_plan()), \
             patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake_gemini):
            ReActAgent(max_iterations=2).run(
                message=message, conversation_id=conv, owner_id=f"user:{base.USER}", disease_code=disease_code,
            )
        return seen

    def test_agent_switches_disease_and_cannot_edit_plan(self):
        seen = self._turn("Sửa lại nhé, đây là cây cà chua chứ không phải khoai tây", "uat2012-2")
        assert "Mã bệnh chẩn đoán: Tomato___Early_blight" in seen["prompt"]
        assert "NGƯỜI DÙNG ĐÍNH CHÍNH" in seen["prompt"]
        assert seen["tools"] and not seen["tools"] & {"edit_care_plan", "propose_care_plan_change", "suggest_care_schedule"}
        # Lượt sau web vẫn gửi mã cũ của ảnh: giữ cây đã đính chính, và công cụ kế hoạch có lại
        after = self._turn("vậy chữa thế nào", "uat2012-2")
        assert "Mã bệnh chẩn đoán: Tomato___Early_blight" in after["prompt"]
        assert "edit_care_plan" in after["tools"]

    def test_tracked_photo_disease_beats_auto_plan_disease(self):
        conv = "uat2012-3"
        stm_memory.record_turn(conv, "lá bị sao", "Đốm vòng khoai tây.", owner_id=f"user:{base.USER}", disease_code="Potato___Early_blight")
        seen = self._turn("đây là cà chua chứ không phải khoai tây", conv, disease_code=None)
        assert "Mã bệnh chẩn đoán: Tomato___Early_blight" in seen["prompt"]
        # Câu sau không nhảy về bệnh mốc sương của kế hoạch tự gắn
        after = self._turn("3 ngay nua toi hai roi, phun Score duoc khong", conv, disease_code=None)
        assert "Mã bệnh chẩn đoán: Tomato___Early_blight" in after["prompt"]


class TestHarvestWindow:
    @pytest.mark.parametrize("text,days", [
        ("3 ngay nua toi hai roi, phun Score duoc khong", 3),
        ("mai hai roi phun duoc khong", 1),
        ("3 ngày nữa tôi hái rồi", 3),
        ("toi hai ngay nua phun thuoc", None),
        ("nha toi hai cay bi vang 3 ngay nay", None),
        ("hai bên lá vàng 3 ngày nay", None),
    ])
    def test_unaccented(self, text, days):
        assert extract_harvest_days_from_text(text) == days

    def test_plan_date_next_to_user_days_is_corrected(self):
        out, changed = fix_harvest_date_mismatch(
            "theo lịch thì chỉ còn 3 ngày nữa là đến kỳ thu hoạch (ngày 20/01/2027), đừng phun.", 3, "2027-01-20", TODAY)
        assert changed and "(ngày 23/12/2026)" in out

    @pytest.mark.parametrize("text", [
        "Còn 3 ngày nữa hái, nhưng kế hoạch ghi 20/01/2027.",
        "Kế hoạch ghi 20/01/2027. Bạn nói còn 3 ngày nữa.",
        "Còn 13 ngày nữa (20/01/2027).",
    ])
    def test_comparing_sentences_are_kept(self, text):
        assert fix_harvest_date_mismatch(text, 3, "2027-01-20", TODAY) == (text, False)

    def test_agent_uses_unaccented_days_for_safety(self):
        resp, prompt, _, _ = base._run(
            "3 ngay nua toi hai roi, phun Score duoc khong",
            "Chỉ còn 3 ngày nữa là đến kỳ thu hoạch, bạn đừng phun.",
            plans=[{"id": base.PLAN_A, "plant_name": "Cà chua", "days_to_harvest": 30}],
            full_plan=base._full_plan(), conv="uat2012-4",
        )
        assert "Số ngày dự kiến đến kỳ thu hoạch: 3 ngày" in prompt
        assert "KHÁC với số ngày người dùng nói" in prompt
        assert "còn khoảng 3 ngày nữa thu hoạch" in resp.final_answer
