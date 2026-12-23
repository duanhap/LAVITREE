"""
Unit tests for TASK-38: CarePlan context injection in Agent, PHI priority chain,
JWT-scoped server lookup, metadata recording, and strict Response Cache exclusion.
"""

from __future__ import annotations

import os
import sys
from unittest.mock import MagicMock, patch

import pytest
from pydantic import ValidationError

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

TEST_ENV = {
    "AGENT_RESPONSE_CACHE_ENABLED": "true",
    "AGENT_RESPONSE_CACHE_TTL_SECONDS": "900",
    "AGENT_RESPONSE_CACHE_MAX_SIZE": "64",
    "PERSISTENT_MEMORY_ENABLED": "false",
    "INTERNAL_API_SECRET": "task38-test-secret",
}

from app.agent.react_agent import ReActAgent
from app.agent.resilience import circuit_breaker
from app.agent.response_cache import is_eligible_for_cache, response_cache
from app.main import ChatRequest


VALID_PLAN_UUID = "11111111-2222-3333-4444-555555555555"
VALID_USER_UUID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"


class _MockPart:
    def __init__(self, text=None, function_call=None):
        self.text = text
        self.function_call = function_call


class _MockGeminiResp:
    def __init__(self, text: str):
        self.candidates = [type("C", (), {"content": type("Content", (), {"parts": [_MockPart(text=text)]})()})()]


def _sample_care_plan(
    *,
    days_to_harvest=6,
    harvest_date="2026-12-12",
    last_safe_spray_date="2026-12-05",
    max_phi_days=7,
    location="Đà Lạt, Lâm Đồng",
    disease_code="Tomato___Late_blight",
    missing_fields=None,
    phi_warnings=None,
    steps=None,
):
    return {
        "id": VALID_PLAN_UUID,
        "title": "Cà chua lô A",
        "plant_id": 1,
        "plant_name": "Cà chua",
        "disease_code": disease_code,
        "disease_name_vi": "Bệnh mốc sương cà chua",
        "location": location,
        "harvest_date": harvest_date,
        "status": "ACTIVE",
        "days_to_harvest": days_to_harvest,
        "max_phi_days": max_phi_days,
        "last_safe_spray_date": last_safe_spray_date,
        "missing_fields": missing_fields if missing_fields is not None else [],
        "phi_warnings": phi_warnings if phi_warnings is not None else [],
        "steps": steps if steps is not None else [
            {
                "id": "step-1",
                "step_order": 1,
                "step_type": "SPRAY",
                "title": "Phun phòng nấm mốc sương",
                "scheduled_date": "2026-12-05",
                "product_id": 1,
                "product_name": "Ridomil Gold 68WG",
                "product_phi_days": 7,
                "product_is_allowed": True,
                "status": "TODO",
            },
            {
                "id": "step-2",
                "step_order": 2,
                "step_type": "CULTURAL",
                "title": "Cắt tỉa lá già sát gốc",
                "scheduled_date": "2026-12-04",
                "status": "DONE",
            },
        ],
    }


class TestTask38CarePlanContext:
    def test_chat_request_validates_plan_id_as_uuid(self):
        req_ok = ChatRequest(message="Tuần sau phun được không?", plan_id=VALID_PLAN_UUID)
        assert req_ok.plan_id == VALID_PLAN_UUID

        with pytest.raises(ValidationError):
            ChatRequest(message="Test", plan_id="../etc/passwd")

        with pytest.raises(ValidationError):
            ChatRequest(message="Test", plan_id="not-a-uuid")

    def test_cache_eligibility_always_excludes_plan_id(self):
        assert is_eligible_for_cache([], None, ["lookup_disease_knowledge"], False, plan_id=None) is True
        assert is_eligible_for_cache([], None, ["lookup_disease_knowledge"], False, plan_id=VALID_PLAN_UUID) is False

    def test_plan_context_overrides_request_and_session_and_injects_prompt(self):
        circuit_breaker.reset()
        agent = ReActAgent(max_iterations=3)
        captured_prompts = []
        recorded_meta = []

        def fake_gemini(**kwargs):
            contents = kwargs.get("contents") or []
            if contents:
                parts = contents[-1].get("parts") if isinstance(contents[-1], dict) else []
                if parts:
                    captured_prompts.append(parts[0].get("text", ""))
            return _MockGeminiResp("Căn cứ ngày cuối được phun 2026-12-05, bạn không nên phun thuốc hóa học sau ngày này.")

        plan = _sample_care_plan(
            days_to_harvest=6,
            location="Đức Trọng, Lâm Đồng",
            disease_code="Tomato___Late_blight",
        )

        orig_record = __import__("app.agent.react_agent", fromlist=["stm_memory"]).stm_memory.record_turn

        def spy_record(*args, **kwargs):
            recorded_meta.append(kwargs.get("assistant_metadata"))
            return orig_record(*args, **kwargs)

        with patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=plan) as mock_fetch, \
             patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake_gemini), \
             patch("app.agent.react_agent.stm_memory.record_turn", side_effect=spy_record):
            resp = agent.run(
                message="Tuần sau phun được không?",
                conversation_id="conv-plan-1",
                disease_code=None,                      # Lấy bệnh của kế hoạch (gắn kèm bệnh khác: xem test_o_do_24_12)
                location="Hà Nội",                      # Must be overridden by plan's location
                harvest_days_left=25,                   # Must be overridden by plan's days_to_harvest=6
                owner_id=f"user:{VALID_USER_UUID}",
                plan_id=VALID_PLAN_UUID,
            )

        mock_fetch.assert_called_once_with(VALID_USER_UUID, VALID_PLAN_UUID)
        assert len(captured_prompts) == 1
        prompt = captured_prompts[0]
        assert "[KẾ HOẠCH CHĂM VƯỜN ĐANG CHỌN]" in prompt
        assert "Cà chua lô A" in prompt
        assert "Đức Trọng, Lâm Đồng" in prompt
        assert "Tomato___Late_blight" in prompt
        assert "6 ngày" in prompt
        assert "2026-12-05" in prompt
        assert "Phun phòng nấm mốc sương" in prompt
        assert "Cắt tỉa lá già sát gốc" not in prompt  # DONE steps omitted from pending list
        assert recorded_meta and recorded_meta[-1].get("plan_id") == VALID_PLAN_UUID
        assert resp.is_offline_fallback is False

    def test_missing_fields_and_disallowed_product_warning_injected_into_prompt(self):
        circuit_breaker.reset()
        agent = ReActAgent(max_iterations=3)
        captured_prompts = []

        def fake_gemini(**kwargs):
            contents = kwargs.get("contents") or []
            if contents:
                captured_prompts.append(contents[-1]["parts"][0]["text"])
            return _MockGeminiResp("Bạn cho mình biết dự kiến ngày thu hoạch nhé, bạn có thể điền trong khung Kế hoạch.")

        plan = _sample_care_plan(
            days_to_harvest=None,
            harvest_date=None,
            last_safe_spray_date=None,
            location=None,
            missing_fields=["harvest_date", "location"],
            phi_warnings=[
                {"code": "MISSING_HARVEST_DATE", "message": "Chưa có ngày thu hoạch — không kiểm tra được PHI."},
                {"code": "PRODUCT_NOT_ALLOWED", "message": 'Thuốc không còn được phép: "Thuốc Cũ X" ở bước "Phun cũ".'},
            ],
            steps=[
                {
                    "id": "step-bad",
                    "step_order": 1,
                    "step_type": "SPRAY",
                    "title": "Phun cũ",
                    "scheduled_date": "2026-12-08",
                    "product_name": "Thuốc Cũ X",
                    "product_phi_days": 7,
                    "product_is_allowed": False,
                    "status": "TODO",
                }
            ],
        )

        with patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=plan), \
             patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake_gemini):
            agent.run(
                message="Phun thuốc nào cho lô này?",
                conversation_id="conv-plan-missing",
                owner_id=f"user:{VALID_USER_UUID}",
                plan_id=VALID_PLAN_UUID,
            )

        prompt = captured_prompts[0]
        assert "ngày thu hoạch" in prompt
        assert "địa điểm canh tác" in prompt
        assert "edit_care_plan" in prompt and "propose_care_plan_change" in prompt
        assert "KHÔNG CÒN ĐƯỢC PHÉP" in prompt
        assert "Thuốc Cũ X" in prompt

    def test_selected_plan_without_harvest_or_location_does_not_fall_back_to_global_context(self):
        """Kế hoạch đang chọn thiếu ngày thu hoạch/địa điểm: không lấy số ngày/địa điểm của thanh ngữ cảnh chung."""
        circuit_breaker.reset()
        agent = ReActAgent(max_iterations=3)
        captured_prompts = []

        def fake_gemini(**kwargs):
            contents = kwargs.get("contents") or []
            if contents:
                captured_prompts.append(contents[-1]["parts"][0]["text"])
            return _MockGeminiResp("Bạn cho mình biết ngày thu hoạch và địa điểm của lô này nhé.")

        plan = _sample_care_plan(
            days_to_harvest=None,
            harvest_date=None,
            last_safe_spray_date=None,
            location=None,
            missing_fields=["harvest_date", "location"],
        )

        with patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=plan), \
             patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake_gemini):
            agent.run(
                message="Lô này phun thuốc được không?",
                conversation_id="conv-plan-no-harvest",
                location="Hà Nội",            # thanh ngữ cảnh chung: KHÔNG được dùng khi đang chọn kế hoạch
                harvest_days_left=30,         # thanh ngữ cảnh chung: KHÔNG được dùng khi đang chọn kế hoạch
                owner_id=f"user:{VALID_USER_UUID}",
                plan_id=VALID_PLAN_UUID,
            )

        prompt = captured_prompts[0]
        assert "30 ngày" not in prompt
        assert "Hà Nội" not in prompt
        assert "Số ngày thu hoạch: Không rõ" in prompt

    def test_text_stated_shorter_harvest_still_wins_over_plan(self):
        """Nguyên tắc bảo thủ: câu chat nêu số ngày ngắn hơn kế hoạch thì dùng số ngắn hơn."""
        circuit_breaker.reset()
        agent = ReActAgent(max_iterations=3)
        captured_prompts = []

        def fake_gemini(**kwargs):
            contents = kwargs.get("contents") or []
            if contents:
                captured_prompts.append(contents[-1]["parts"][0]["text"])
            return _MockGeminiResp("Còn 2 ngày thu hoạch thì không phun thuốc hóa học.")

        plan = _sample_care_plan(days_to_harvest=20)

        with patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=plan), \
             patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake_gemini):
            agent.run(
                message="Còn 2 ngày nữa là thu hoạch, phun được không?",
                conversation_id="conv-plan-text-shorter",
                owner_id=f"user:{VALID_USER_UUID}",
                plan_id=VALID_PLAN_UUID,
            )

        assert "Số ngày dự kiến đến kỳ thu hoạch: 2 ngày" in captured_prompts[0]

    def test_plan_id_turn_never_hits_or_populates_response_cache(self):
        circuit_breaker.reset()
        response_cache.invalidate(reason="test_task38")
        agent = ReActAgent(max_iterations=3)
        calls = {"n": 0}

        def fake_gemini(**kwargs):
            calls["n"] += 1
            return _MockGeminiResp("Theo kế hoạch của bạn, hạn cuối phun là 2026-12-05.")

        plan = _sample_care_plan()
        with patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=plan), \
             patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake_gemini):
            r1 = agent.run(
                message="Tuần sau phun được không?",
                conversation_id="conv-p-nc-1",
                owner_id=f"user:{VALID_USER_UUID}",
                plan_id=VALID_PLAN_UUID,
            )
            r2 = agent.run(
                message="Tuần sau phun được không?",
                conversation_id="conv-p-nc-2",
                owner_id=f"user:{VALID_USER_UUID}",
                plan_id=VALID_PLAN_UUID,
            )

        assert calls["n"] == 2
        assert not any(s.status == "CACHE_HIT" for s in r1.steps)
        assert not any(s.status == "CACHE_HIT" for s in r2.steps)

    def test_guest_plan_id_is_ignored_and_404_plan_does_not_fail_chat(self):
        circuit_breaker.reset()
        agent = ReActAgent(max_iterations=3)

        with patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=None) as mock_fetch, \
             patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", return_value=_MockGeminiResp("Chào bạn!")):
            # Guest sending plan_id -> must NOT call internal Core endpoint
            agent.run(
                message="Xin chào",
                conversation_id="conv-guest-plan",
                owner_id="guest:1.2.3.4",
                plan_id=VALID_PLAN_UUID,
            )
            assert mock_fetch.call_count == 0

            # Authenticated user with deleted/nonexistent plan -> calls fetch, gets None, still answers normally
            r_miss = agent.run(
                message="Xin chào",
                conversation_id="conv-404-plan",
                owner_id=f"user:{VALID_USER_UUID}",
                plan_id=VALID_PLAN_UUID,
            )
            assert mock_fetch.call_count == 1
            assert r_miss.is_offline_fallback is False
