"""
Unit tests for TASK-39: CarePlan Agent Read/Write MCP tools, Group A vs Group B boundary,
IDOR prevention (zero user_id in tool schemas), banned-substance pre-Core guardrail,
Response Cache exclusion, SSE plan_update / plan_proposal emission, step_id context,
and deterministic idempotency keys.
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

from app.agent.react_agent import ReActAgent
from app.agent.resilience import circuit_breaker
from app.agent.response_cache import NON_CACHEABLE_TOOLS, is_eligible_for_cache
from app.main import ChatRequest
from app.mcp.server import mcp_server
from app.mcp.tools import (
    edit_care_plan,
    get_care_plan,
    list_my_care_plans,
    propose_care_plan_change,
    reset_agent_turn_context,
    reset_authenticated_user_id,
    set_agent_turn_context,
    set_authenticated_user_id,
)

VALID_PLAN_UUID = "11111111-2222-3333-4444-555555555555"
VALID_STEP_UUID = "22222222-3333-4444-5555-666666666666"
VALID_USER_UUID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
OTHER_USER_UUID = "99999999-8888-7777-6666-555555555555"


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


def _sample_care_plan():
    return {
        "id": VALID_PLAN_UUID,
        "title": "Cà chua lô A",
        "plant_id": 1,
        "plant_name": "Cà chua",
        "disease_code": "Tomato___Late_blight",
        "disease_name_vi": "Bệnh mốc sương cà chua",
        "location": "Đức Trọng, Lâm Đồng",
        "harvest_date": "2026-12-20",
        "status": "ACTIVE",
        "days_to_harvest": 12,
        "max_phi_days": 7,
        "last_safe_spray_date": "2026-12-13",
        "missing_fields": [],
        "phi_warnings": [],
        "steps": [
            {
                "id": VALID_STEP_UUID,
                "step_order": 1,
                "step_type": "SPRAY",
                "title": "Phun Ridomil Gold đợt 1",
                "scheduled_date": "2026-12-10",
                "product_id": 1,
                "product_name": "Ridomil Gold 68WG",
                "product_phi_days": 7,
                "product_is_allowed": True,
                "dosage_text": "25g/16L",
                "notes": "Phun chiều mát",
                "status": "TODO",
            },
            {
                "id": "33333333-4444-5555-6666-777777777777",
                "step_order": 2,
                "step_type": "CULTURAL",
                "title": "Tỉa lá già sát gốc",
                "scheduled_date": "2026-12-11",
                "status": "TODO",
            },
        ],
    }


class TestTask39CarePlanAgentWrite:
    # ------------------------------------------------------------------
    # 1. IDOR prevention: zero user_id in tool schemas & LLM args rejected
    # ------------------------------------------------------------------
    def test_care_plan_tools_never_expose_or_accept_user_id(self):
        care_plan_tools = {
            "list_my_care_plans",
            "get_care_plan",
            "edit_care_plan",
            "propose_care_plan_change",
        }
        schemas = {t.name: t for t in mcp_server.list_tools()}
        for name in care_plan_tools:
            assert name in schemas
            props = schemas[name].inputSchema.properties
            assert "user_id" not in props
            assert "farmer_id" not in props

        # LLM trying to pass user_id via call_tool must fail with INVALID_INPUT (rejected)
        tok = set_authenticated_user_id(VALID_USER_UUID)
        try:
            with patch("app.mcp.tools.CoreApiClient.list_farmer_care_plans") as mock_list:
                res = mcp_server.call_tool(
                    "list_my_care_plans",
                    {"status": "ACTIVE", "user_id": OTHER_USER_UUID},
                )
                assert res.is_error is True
                assert res.error_code == "INVALID_INPUT"
                mock_list.assert_not_called()
        finally:
            reset_authenticated_user_id(tok)

    def test_care_plan_tools_always_use_authenticated_contextvar_user_id(self):
        tok = set_authenticated_user_id(VALID_USER_UUID)
        try:
            with patch(
                "app.mcp.tools.CoreApiClient.list_farmer_care_plans",
                return_value={"items": [{"id": VALID_PLAN_UUID, "title": "Lô A"}]},
            ) as mock_list:
                out = list_my_care_plans(status="ACTIVE")
                assert out["is_authenticated"] is True
                assert out["total"] == 1
                mock_list.assert_called_once_with(user_id=VALID_USER_UUID, status="ACTIVE")

            with patch(
                "app.mcp.tools.CoreApiClient.fetch_farmer_care_plan",
                return_value=_sample_care_plan(),
            ) as mock_get:
                out2 = get_care_plan(plan_id=VALID_PLAN_UUID)
                assert out2["found"] is True
                mock_get.assert_called_once_with(user_id=VALID_USER_UUID, plan_id=VALID_PLAN_UUID)
        finally:
            reset_authenticated_user_id(tok)

    # ------------------------------------------------------------------
    # 2. Group B sent to edit_care_plan -> 403 PROPOSAL_REQUIRED observation
    # ------------------------------------------------------------------
    def test_edit_care_plan_surfaces_proposal_required_on_403(self):
        tok_u = set_authenticated_user_id(VALID_USER_UUID)
        tok_t = set_agent_turn_context(
            trace_id="tr-test-403", conversation_id="conv-1", tool_call_index=1
        )
        try:
            with patch(
                "app.mcp.tools.CoreApiClient.apply_agent_care_plan_edits",
                return_value=(
                    403,
                    {
                        "error_code": "PROPOSAL_REQUIRED",
                        "detail": "Đổi ngày thu hoạch cần tạo thẻ đề xuất để nông dân xác nhận.",
                    },
                ),
            ) as mock_edit:
                res = edit_care_plan(
                    plan_id=VALID_PLAN_UUID,
                    operations=[{"op": "update_plan", "harvest_date": "2026-12-25"}],
                )
                assert res["status"] == "PROPOSAL_REQUIRED"
                assert "propose_care_plan_change" in res["instruction"]
                mock_edit.assert_called_once()
                assert mock_edit.call_args.kwargs["idempotency_key"] == "edit:tr-test-403:1"
        finally:
            reset_agent_turn_context(tok_t)
            reset_authenticated_user_id(tok_u)

    # ------------------------------------------------------------------
    # 3. Per-turn limits & deterministic idempotency key
    # ------------------------------------------------------------------
    def test_edit_and_proposal_limit_exceeded_returns_validation_error(self):
        tok_u = set_authenticated_user_id(VALID_USER_UUID)
        tok_t = set_agent_turn_context(
            trace_id="tr-limit-1", conversation_id="conv-2", tool_call_index=6
        )
        try:
            with patch(
                "app.mcp.tools.CoreApiClient.apply_agent_care_plan_edits",
                return_value=(
                    422,
                    {
                        "error_code": "AGENT_EDIT_LIMIT_EXCEEDED",
                        "detail": "Vượt quá giới hạn 5 lần chỉnh sửa tự động trong một lượt hội thoại.",
                    },
                ),
            ):
                res = edit_care_plan(
                    plan_id=VALID_PLAN_UUID,
                    operations=[{"op": "update_plan", "notes": "Ghi chú mới"}],
                )
                assert res["status"] == "VALIDATION_ERROR"
                assert res["error_code"] == "AGENT_EDIT_LIMIT_EXCEEDED"

            with patch(
                "app.mcp.tools.CoreApiClient.create_care_plan_proposal",
                return_value=(
                    422,
                    {
                        "error_code": "PROPOSAL_LIMIT_EXCEEDED",
                        "detail": "Vượt quá giới hạn 3 đề xuất trong một lượt hội thoại.",
                    },
                ),
            ) as mock_prop:
                res2 = propose_care_plan_change(
                    care_plan_id=VALID_PLAN_UUID,
                    summary="Đề xuất thứ 4",
                    operations=[{"op": "update_plan", "harvest_date": "2026-12-25"}],
                )
                assert res2["status"] == "VALIDATION_ERROR"
                assert res2["error_code"] == "PROPOSAL_LIMIT_EXCEEDED"
                assert mock_prop.call_args.kwargs["idempotency_key"] == "proposal:tr-limit-1:6"
        finally:
            reset_agent_turn_context(tok_t)
            reset_authenticated_user_id(tok_u)

    # ------------------------------------------------------------------
    # 4. Response Cache NEVER caches turns calling care-plan tools
    # ------------------------------------------------------------------
    def test_response_cache_excludes_all_care_plan_tools(self):
        for tool_name in (
            "list_my_care_plans",
            "get_care_plan",
            "edit_care_plan",
            "propose_care_plan_change",
        ):
            assert tool_name in NON_CACHEABLE_TOOLS
            assert (
                is_eligible_for_cache([], None, [tool_name], False, plan_id=None)
                is False
            )

    # ------------------------------------------------------------------
    # 5. Pre-Core banned-substance guardrail blocks before Core call
    # ------------------------------------------------------------------
    def test_propose_care_plan_change_blocks_banned_substance_before_core(self):
        tok_u = set_authenticated_user_id(VALID_USER_UUID)
        tok_t = set_agent_turn_context(
            trace_id="tr-banned-1", conversation_id="conv-3", tool_call_index=1
        )
        try:
            with patch("app.mcp.tools.CoreApiClient.create_care_plan_proposal") as mock_prop:
                res = propose_care_plan_change(
                    care_plan_id=VALID_PLAN_UUID,
                    summary="Thêm bước phun thuốc cấm",
                    operations=[
                        {
                            "op": "add_step",
                            "step_type": "SPRAY",
                            "title": "Phun Chlorpyrifos diệt sâu",
                            "scheduled_date": "2026-12-10",
                            "dosage_text": "20ml/16L",
                        }
                    ],
                )
                assert res["status"] == "BLOCKED_GUARDRAIL"
                assert "CẤM" in res["detail"]
                mock_prop.assert_not_called()
        finally:
            reset_agent_turn_context(tok_t)
            reset_authenticated_user_id(tok_u)

    # ------------------------------------------------------------------
    # 6. ChatRequest validates step_id as UUID
    # ------------------------------------------------------------------
    def test_chat_request_validates_step_id_as_uuid(self):
        req_ok = ChatRequest(
            message="Bước này phun lúc mấy giờ?",
            plan_id=VALID_PLAN_UUID,
            step_id=VALID_STEP_UUID,
        )
        assert req_ok.step_id == VALID_STEP_UUID

        with pytest.raises(ValidationError):
            ChatRequest(message="Test", plan_id=VALID_PLAN_UUID, step_id="not-a-uuid")

    # ------------------------------------------------------------------
    # 7. SSE stream emits plan_update & plan_proposal and injects step_id
    # ------------------------------------------------------------------
    def test_run_stream_emits_plan_update_and_proposal_and_injects_step_id(self):
        circuit_breaker.reset()
        agent = ReActAgent(max_iterations=4)
        captured_prompts: List[str] = []
        recorded_meta: List[Dict[str, Any]] = []
        turn_idx = {"n": 0}

        def fake_gemini(**kwargs):
            turn_idx["n"] += 1
            contents = kwargs.get("contents") or []
            if turn_idx["n"] == 1 and contents:
                parts = contents[-1].get("parts") if isinstance(contents[-1], dict) else []
                if parts:
                    captured_prompts.append(parts[0].get("text", ""))
                return _MockGeminiResp(
                    [
                        _MockPart(
                            function_call=_MockFunctionCall(
                                "edit_care_plan",
                                {
                                    "plan_id": VALID_PLAN_UUID,
                                    "operations": [
                                        {
                                            "op": "update_plan",
                                            "notes": "Lô A gần giếng nước",
                                        }
                                    ],
                                },
                            )
                        ),
                        _MockPart(
                            function_call=_MockFunctionCall(
                                "propose_care_plan_change",
                                {
                                    "care_plan_id": VALID_PLAN_UUID,
                                    "summary": "Đổi ngày thu hoạch sang 2026-12-25",
                                    "operations": [
                                        {
                                            "op": "update_plan",
                                            "harvest_date": "2026-12-25",
                                        }
                                    ],
                                },
                            )
                        ),
                    ]
                )
            return _MockGeminiResp(
                [
                    _MockPart(
                        text=(
                            "Mình đã ghi chú 'Lô A gần giếng nước' vào kế hoạch và tạo thẻ đề xuất "
                            "đổi ngày thu hoạch sang 2026-12-25 để bạn bấm Áp dụng."
                        )
                    )
                ]
            )

        orig_record = __import__("app.agent.react_agent", fromlist=["stm_memory"]).stm_memory.record_turn

        def spy_record(*args, **kwargs):
            recorded_meta.append(kwargs.get("assistant_metadata") or {})
            return orig_record(*args, **kwargs)

        async def _collect_events():
            events = []
            async for ev_type, payload in agent.run_stream(
                message="Ghi chú lô A gần giếng nước và đổi ngày thu hoạch sang 25/12/2026 giúp mình",
                conversation_id="conv-task39-stream",
                owner_id=f"user:{VALID_USER_UUID}",
                plan_id=VALID_PLAN_UUID,
                step_id=VALID_STEP_UUID,
            ):
                events.append((ev_type, payload))
            return events

        with patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=_sample_care_plan()), \
             patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake_gemini), \
             patch(
                 "app.mcp.tools.CoreApiClient.apply_agent_care_plan_edits",
                 return_value=(
                     200,
                     {
                         "plan_id": VALID_PLAN_UUID,
                         "plan_title": "Cà chua lô A",
                         "revision_ids": ["rev-001"],
                         "summary": "Cập nhật ghi chú kế hoạch",
                         "idempotent_replay": False,
                         "plan": _sample_care_plan(),
                     },
                 ),
             ) as mock_edit, \
             patch(
                 "app.mcp.tools.CoreApiClient.create_care_plan_proposal",
                 return_value=(
                     201,
                     {
                         "id": "prop-001",
                         "care_plan_id": VALID_PLAN_UUID,
                         "care_plan_title": "Cà chua lô A",
                         "summary": "Đổi ngày thu hoạch sang 2026-12-25",
                         "operations": [{"op": "update_plan", "harvest_date": "2026-12-25"}],
                         "expires_at": "2026-12-09T23:59:59Z",
                         "preview_last_safe_spray_date": "2026-12-18",
                         "idempotent_replay": False,
                     },
                 ),
             ) as mock_prop, \
             patch("app.agent.react_agent.stm_memory.record_turn", side_effect=spy_record), \
             patch.dict(os.environ, {"AGENT_REAL_STREAMING": "false", "PERSISTENT_MEMORY_ENABLED": "false"}):
            events = asyncio.run(_collect_events())

        # Verify step_id was injected into prompt context
        assert captured_prompts
        assert "[BƯỚC ĐANG ĐƯỢC HỎI CỤ THỂ]" in captured_prompts[0]
        assert "Phun Ridomil Gold đợt 1" in captured_prompts[0]
        assert VALID_STEP_UUID in captured_prompts[0]

        # Verify both SSE events were emitted
        event_types = [ev[0] for ev in events]
        assert "plan_update" in event_types
        assert "plan_proposal" in event_types
        assert "final_answer" in event_types

        update_payload = next(p for t, p in events if t == "plan_update")
        assert update_payload["plan_id"] == VALID_PLAN_UUID
        assert update_payload["revision_ids"] == ["rev-001"]

        proposal_payload = next(p for t, p in events if t == "plan_proposal")
        assert proposal_payload["proposal_id"] == "prop-001"
        assert proposal_payload["preview_last_safe_spray_date"] == "2026-12-18"

        final_payload = next(p for t, p in events if t == "final_answer")
        assert len(final_payload["plan_updates"]) == 1
        assert len(final_payload["plan_proposals"]) == 1

        # Verify idempotency keys passed deterministically (different call_seq for the 2 tool calls)
        edit_idem = mock_edit.call_args.kwargs["idempotency_key"]
        prop_idem = mock_prop.call_args.kwargs["idempotency_key"]
        assert edit_idem and edit_idem.startswith("edit:")
        assert prop_idem and prop_idem.startswith("proposal:")
        assert edit_idem.split(":")[-1] != prop_idem.split(":")[-1]

        # Verify assistant_metadata persisted plan_updates & plan_proposals
        assert recorded_meta
        assert recorded_meta[-1].get("plan_id") == VALID_PLAN_UUID
        assert len(recorded_meta[-1].get("plan_updates") or []) == 1
        assert len(recorded_meta[-1].get("plan_proposals") or []) == 1
