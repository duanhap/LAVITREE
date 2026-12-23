"""
Unit tests for TASK-49: suggest_care_schedule MCP tool.
- Tool schema không có user_id; LLM truyền user_id bị từ chối.
- user_id luôn lấy từ ContextVar đã xác thực JWT; khách vãng lai bị từ chối.
- Ánh xạ kết quả Core: 201 PROPOSED, 200 NO_STEPS (giải thích cảnh báo), 404, 422.
- Tool bị loại khỏi Response Cache; tên tool nằm trong danh sách chống lộ prompt.
- Prompt v1.8 là bản mặc định; v1.4 có Quy tắc 14.
- Lavi sửa ngày vi phạm quy tắc lịch → Core 422 SCHEDULE_RULE_VIOLATION được chuyển nguyên mã cho LLM.
- run_stream phát sự kiện plan_proposal cho thẻ đề xuất lịch.
"""

from __future__ import annotations

import asyncio
import os
import sys
from typing import Any, Dict, List
from unittest.mock import patch

import pytest
from pydantic import ValidationError

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

from app.agent.guardrails import SYSTEM_PROMPT_LEAK_MARKERS
from app.agent.react_agent import ReActAgent
from app.agent.resilience import circuit_breaker
from app.agent.response_cache import NON_CACHEABLE_TOOLS, is_eligible_for_cache
from app.mcp.schema import SuggestCareScheduleInput
from app.mcp.server import mcp_server
from app.mcp.tools import (
    propose_care_plan_change,
    reset_agent_turn_context,
    reset_authenticated_user_id,
    set_agent_turn_context,
    set_authenticated_user_id,
    suggest_care_schedule,
)
from app.observability.prompt_registry import DEFAULT_PROMPT_VERSION, PromptRegistry

VALID_PLAN_UUID = "11111111-2222-3333-4444-555555555555"
VALID_USER_UUID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
OTHER_USER_UUID = "99999999-8888-7777-6666-555555555555"


def _preview(steps: List[Dict[str, Any]], warnings: List[Dict[str, Any]] | None = None) -> Dict[str, Any]:
    return {
        "plan_id": VALID_PLAN_UUID,
        "start_date": "2026-12-14",
        "harvest_date": "2027-01-13",
        "steps": steps,
        "warnings": warnings or [],
        "last_safe_spray_date": "2027-01-06",
        "weather": {"available": True, "is_simulated": False, "missing_location": False},
        "fingerprint": "abc123",
        "row_version": 42,
    }


_SPRAY_STEP = {
    "step_type": "SPRAY",
    "scheduled_date": "2026-12-15",
    "time_of_day": "SANG_SOM",
    "product_id": 1,
    "product_name": "Ridomil Gold",
    "dosage_text": "50 g / bình 16 lít",
    "title": "Phun Ridomil Gold (lần 1)",
    "reasons": ["MOVED_RAIN:2026-12-14→2026-12-15"],
    "forecast_available": True,
}


def _proposal_body() -> Dict[str, Any]:
    return {
        "proposal": {
            "id": "prop-sched-001",
            "care_plan_id": VALID_PLAN_UUID,
            "care_plan_title": "Cà chua lô A",
            "summary": "Lịch gợi ý cho \"Cà chua lô A\": 1 lần phun, từ 15/12 đến 15/12.",
            "operations": [
                {
                    "op": "add_step",
                    "step_type": "SPRAY",
                    "title": "Phun Ridomil Gold (lần 1)",
                    "scheduled_date": "2026-12-15",
                    "time_of_day": "SANG_SOM",
                    "product_id": 1,
                    "dosage_text": "50 g / bình 16 lít",
                }
            ],
            "expires_at": "2026-12-21T00:00:00Z",
            "preview_last_safe_spray_date": "2027-01-06",
            "idempotent_replay": False,
        },
        "preview": _preview([_SPRAY_STEP]),
    }


class _MockFunctionCall:
    def __init__(self, name: str, args: Dict[str, Any]):
        self.name = name
        self.args = args


class _MockPart:
    def __init__(self, text=None, function_call=None):
        self.text = text
        self.function_call = function_call


class _MockGeminiResp:
    def __init__(self, parts: List[_MockPart]):
        self.candidates = [
            type("C", (), {"content": type("Content", (), {"parts": parts})()})()
        ]


class TestTask49SuggestCareSchedule:
    def test_tool_registered_without_user_id_and_rejects_llm_user_id(self):
        schemas = {t.name: t for t in mcp_server.list_tools()}
        assert "suggest_care_schedule" in schemas
        props = schemas["suggest_care_schedule"].inputSchema.properties
        assert "user_id" not in props and "farmer_id" not in props
        assert set(schemas["suggest_care_schedule"].inputSchema.required) == {"plan_id", "product_ids"}

        tok = set_authenticated_user_id(VALID_USER_UUID)
        try:
            with patch("app.mcp.tools.CoreApiClient.create_schedule_proposal") as mock_call:
                res = mcp_server.call_tool(
                    "suggest_care_schedule",
                    {"plan_id": VALID_PLAN_UUID, "product_ids": [1], "user_id": OTHER_USER_UUID},
                )
                assert res.is_error is True
                assert res.error_code == "INVALID_INPUT"
                mock_call.assert_not_called()
        finally:
            reset_authenticated_user_id(tok)

    def test_guest_is_rejected_without_calling_core(self):
        with patch("app.mcp.tools.CoreApiClient.create_schedule_proposal") as mock_call:
            out = suggest_care_schedule(plan_id=VALID_PLAN_UUID, product_ids=[1])
        assert out["status"] == "UNAUTHENTICATED"
        mock_call.assert_not_called()

    def test_input_validation(self):
        with pytest.raises(ValidationError):
            SuggestCareScheduleInput(plan_id=VALID_PLAN_UUID, product_ids=[])
        with pytest.raises(ValidationError):
            SuggestCareScheduleInput(plan_id=VALID_PLAN_UUID, product_ids=list(range(1, 12)))
        with pytest.raises(ValidationError):
            SuggestCareScheduleInput(plan_id=VALID_PLAN_UUID, product_ids=[1], start_date="14/12/2026")
        with pytest.raises(ValidationError):
            SuggestCareScheduleInput(plan_id=VALID_PLAN_UUID, product_ids=[1], extra_busy_dates=["mai"])
        ok = SuggestCareScheduleInput(plan_id=VALID_PLAN_UUID, product_ids=[2, 2, 1], extra_busy_dates=["2026-12-20"])
        assert ok.product_ids == [2, 1]

    def test_proposed_uses_contextvar_user_and_turn_context(self):
        tok_u = set_authenticated_user_id(VALID_USER_UUID)
        tok_t = set_agent_turn_context(trace_id="tr-49", conversation_id="conv-49")
        try:
            with patch(
                "app.mcp.tools.CoreApiClient.create_schedule_proposal",
                return_value=(201, _proposal_body()),
            ) as mock_call:
                out = suggest_care_schedule(
                    plan_id=VALID_PLAN_UUID,
                    product_ids=[1],
                    start_date="2026-12-14",
                    extra_busy_dates=["2026-12-20"],
                )
            kwargs = mock_call.call_args.kwargs
            assert kwargs["user_id"] == VALID_USER_UUID
            assert kwargs["trace_id"] == "tr-49"
            assert kwargs["conversation_id"] == "conv-49"
            assert kwargs["extra_busy_dates"] == ["2026-12-20"]
            assert kwargs["idempotency_key"] and kwargs["idempotency_key"].startswith("schedule")

            assert out["status"] == "PROPOSED"
            assert out["proposal_id"] == "prop-sched-001"
            step = out["preview"]["steps"][0]
            assert step["scheduled_date"] == "2026-12-15"
            assert step["reasons"] == ["MOVED_RAIN:2026-12-14→2026-12-15"]
            # Không lộ fingerprint / row_version cho LLM
            assert "fingerprint" not in out["preview"]
            assert "row_version" not in out["preview"]
        finally:
            reset_agent_turn_context(tok_t)
            reset_authenticated_user_id(tok_u)

    def test_empty_schedule_returns_no_steps_with_warnings(self):
        tok_u = set_authenticated_user_id(VALID_USER_UUID)
        try:
            body = {
                "proposal": None,
                "preview": _preview([], [{"code": "MISSING_RULE", "product_id": 3, "product_name": "Thuốc Y", "detail": None}]),
            }
            with patch("app.mcp.tools.CoreApiClient.create_schedule_proposal", return_value=(200, body)):
                out = suggest_care_schedule(plan_id=VALID_PLAN_UUID, product_ids=[3])
            assert out["status"] == "NO_STEPS"
            assert out["preview"]["warnings"][0]["code"] == "MISSING_RULE"
            assert out["preview"]["warnings"][0]["product_name"] == "Thuốc Y"
        finally:
            reset_authenticated_user_id(tok_u)

    def test_not_found_and_validation_error_mapping(self):
        tok_u = set_authenticated_user_id(VALID_USER_UUID)
        try:
            with patch(
                "app.mcp.tools.CoreApiClient.create_schedule_proposal",
                return_value=(404, {"detail": "Care plan not found for this user."}),
            ):
                assert suggest_care_schedule(plan_id=VALID_PLAN_UUID, product_ids=[1])["status"] == "NOT_FOUND"
            with patch(
                "app.mcp.tools.CoreApiClient.create_schedule_proposal",
                return_value=(422, {"detail": "Chỉ lập lịch cho kế hoạch đang hoạt động (ACTIVE).", "field": "status"}),
            ):
                out = suggest_care_schedule(plan_id=VALID_PLAN_UUID, product_ids=[1])
            assert out["status"] == "VALIDATION_ERROR"
            assert "ACTIVE" in out["detail"]
        finally:
            reset_authenticated_user_id(tok_u)

    def test_lavi_moving_spray_too_early_surfaces_schedule_rule_violation(self):
        tok_u = set_authenticated_user_id(VALID_USER_UUID)
        try:
            core_422 = {
                "detail": "Đề xuất vi phạm quy tắc lịch: \"Phun Ridomil Gold (lần 2)\": sớm hơn khoảng cách tối thiểu 7 ngày theo nhãn (gần lần ngày 2026-12-14).",
                "error_code": "SCHEDULE_RULE_VIOLATION",
                "field": "scheduled_date",
            }
            with patch("app.mcp.tools.CoreApiClient.create_care_plan_proposal", return_value=(422, core_422)):
                out = propose_care_plan_change(
                    care_plan_id=VALID_PLAN_UUID,
                    summary="Dời lần phun 2 sang 16/12",
                    operations=[{"op": "update_step", "step_id": "22222222-3333-4444-5555-666666666666", "scheduled_date": "2026-12-16"}],
                )
            assert out["status"] == "VALIDATION_ERROR"
            assert out["error_code"] == "SCHEDULE_RULE_VIOLATION"
            assert "khoảng cách tối thiểu 7 ngày" in out["detail"]
        finally:
            reset_authenticated_user_id(tok_u)

    def test_fertilize_step_type_and_time_of_day_accepted_in_operations(self):
        tok_u = set_authenticated_user_id(VALID_USER_UUID)
        try:
            with patch(
                "app.mcp.tools.CoreApiClient.create_care_plan_proposal",
                return_value=(201, {"id": "p-2", "care_plan_id": VALID_PLAN_UUID, "operations": []}),
            ) as mock_call:
                out = propose_care_plan_change(
                    care_plan_id=VALID_PLAN_UUID,
                    summary="Bón phân trùn quế",
                    operations=[{
                        "op": "add_step",
                        "step_type": "FERTILIZE",
                        "title": "Bón phân trùn quế",
                        "scheduled_date": "2026-12-20",
                        "time_of_day": "CHIEU_MAT",
                        "product_id": 9,
                    }],
                )
            assert out["status"] == "PROPOSED"
            sent = mock_call.call_args.kwargs["operations"][0]
            assert sent["step_type"] == "FERTILIZE"
            assert sent["time_of_day"] == "CHIEU_MAT"
        finally:
            reset_authenticated_user_id(tok_u)

    def test_cache_exclusion_and_prompt_leak_marker(self):
        assert "suggest_care_schedule" in NON_CACHEABLE_TOOLS
        assert is_eligible_for_cache([], None, ["suggest_care_schedule"], False, plan_id=None) is False
        assert "suggest_care_schedule" in SYSTEM_PROMPT_LEAK_MARKERS

    def test_prompt_v1_4_is_default_and_contains_rule_14(self):
        assert DEFAULT_PROMPT_VERSION == "v1.8"
        content = PromptRegistry().get_active().content
        assert "chưa có thuốc nào chữa khỏi" in content and "thức ăn chăn nuôi" in content  # UAT 23/12
        reg = PromptRegistry()
        content = reg.get("v1.4").content
        assert "suggest_care_schedule" in content
        assert "extra_busy_dates" in content
        assert "MOVED_RAIN" in content and "MISSING_RULE" in content
        # v1.3 vẫn còn để rollback
        assert reg.get("v1.3") is not None

    def test_run_stream_emits_plan_proposal_for_schedule(self):
        circuit_breaker.reset()
        agent = ReActAgent(max_iterations=3)
        turn_idx = {"n": 0}

        def fake_gemini(**kwargs):
            turn_idx["n"] += 1
            if turn_idx["n"] == 1:
                return _MockGeminiResp([
                    _MockPart(function_call=_MockFunctionCall(
                        "suggest_care_schedule",
                        {"plan_id": VALID_PLAN_UUID, "product_ids": [1]},
                    ))
                ])
            return _MockGeminiResp([_MockPart(text="Mình đã lập lịch phun Ridomil Gold, lần 1 dời sang 15/12 vì dự báo mưa. Bạn bấm Áp dụng nhé.")])

        async def _collect():
            events = []
            async for ev_type, payload in agent.run_stream(
                message="Lên lịch phun Ridomil cho lô A giúp mình",
                conversation_id="conv-task49-stream",
                owner_id=f"user:{VALID_USER_UUID}",
                plan_id=None,
            ):
                events.append((ev_type, payload))
            return events

        with patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake_gemini), \
             patch("app.mcp.tools.CoreApiClient.create_schedule_proposal", return_value=(201, _proposal_body())), \
             patch.dict(os.environ, {"AGENT_REAL_STREAMING": "false", "PERSISTENT_MEMORY_ENABLED": "false"}):
            events = asyncio.run(_collect())

        proposals = [p for t, p in events if t == "plan_proposal"]
        assert len(proposals) == 1
        assert proposals[0]["proposal_id"] == "prop-sched-001"
        assert proposals[0]["operations"][0]["time_of_day"] == "SANG_SOM"
