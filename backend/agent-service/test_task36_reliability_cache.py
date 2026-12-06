"""
Unit tests for TASK-36 & TASK-37 (DAY25 Reliability: Gemini Retry Backoff/Jitter + Budget & PHI-Safe Response Cache).
Follows conftest.py isolation (`TEST_ENV`) with zero network dependencies.
"""

from __future__ import annotations

import os
import sys
from unittest.mock import MagicMock, patch

import pytest

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

TEST_ENV = {
    "GEMINI_MAX_RETRIES": "2",
    "GEMINI_RETRY_BASE_SECONDS": "0.1",
    "GEMINI_RETRY_MAX_SECONDS": "1.0",
    "GEMINI_RETRY_BUDGET_SECONDS": "8.0",
    "AGENT_RESPONSE_CACHE_ENABLED": "true",
    "AGENT_RESPONSE_CACHE_TTL_SECONDS": "900",
    "AGENT_RESPONSE_CACHE_MAX_SIZE": "64",
    "PERSISTENT_MEMORY_ENABLED": "false",
}

from app.agent import banned_registry
from app.agent.gemini_client import (
    GeminiAgentClient,
    compute_backoff_seconds,
    is_transient_gemini_error,
)
from app.agent.react_agent import ReActAgent
from app.agent.resilience import circuit_breaker
from app.agent.response_cache import (
    build_phi_safe_cache_key,
    is_eligible_for_cache,
    response_cache,
)
from app.mcp.schema import MCPCallResponse
from app.rag.reindex_worker import ReindexCoordinator


class _StatusError(Exception):
    def __init__(self, message: str, code: int):
        super().__init__(message)
        self.code = code


class _MockPart:
    def __init__(self, text=None, function_call=None):
        self.text = text
        self.function_call = function_call


class _MockFnCall:
    def __init__(self, name, args):
        self.name = name
        self.args = args


class _MockGeminiResp:
    def __init__(self, parts):
        self.candidates = [type("C", (), {"content": type("Content", (), {"parts": parts})()})()]


class TestGeminiRetryBackoff:
    def test_transient_error_classification(self):
        assert is_transient_gemini_error(_StatusError("503 UNAVAILABLE", 503)) is True
        assert is_transient_gemini_error(_StatusError("429 RESOURCE_EXHAUSTED", 429)) is True
        assert is_transient_gemini_error(ConnectionResetError("connection reset by peer")) is True
        assert is_transient_gemini_error(RuntimeError("HTTP 503 Service Unavailable")) is True
        assert is_transient_gemini_error(RuntimeError("status 429 too many requests")) is True

        # BUG-303: Timeout / DEADLINE_EXCEEDED MUST fail-fast (never retry)
        assert is_transient_gemini_error(TimeoutError("request timed out")) is False
        assert is_transient_gemini_error(RuntimeError("504 DEADLINE_EXCEEDED")) is False
        assert is_transient_gemini_error(_StatusError("DEADLINE_EXCEEDED", 504)) is False
        assert is_transient_gemini_error(RuntimeError("Read timeout waiting for Gemini")) is False

        # Client errors fail-fast
        assert is_transient_gemini_error(_StatusError("400 INVALID_ARGUMENT", 400)) is False
        assert is_transient_gemini_error(_StatusError("401 Unauthorized", 401)) is False
        assert is_transient_gemini_error(_StatusError("403 Forbidden", 403)) is False
        assert is_transient_gemini_error(_StatusError("422 Validation error", 422)) is False

    def test_bare_number_500_in_error_message_is_not_classified_transient(self):
        assert is_transient_gemini_error(ValueError("Payload exceeds 500 characters")) is False
        assert is_transient_gemini_error(RuntimeError("Processed 503 items before schema mismatch")) is False
        assert is_transient_gemini_error(RuntimeError("Limit 429 rows exceeded")) is False

    def test_backoff_grows_exponentially_within_bounds(self):
        d0 = compute_backoff_seconds(0, base=0.5, max_delay=4.0)
        d1 = compute_backoff_seconds(1, base=0.5, max_delay=4.0)
        assert 0.5 <= d0 <= 0.625
        assert 1.0 <= d1 <= 1.125
        d_cap = compute_backoff_seconds(10, base=0.5, max_delay=2.0)
        assert d_cap <= 2.0

    def test_retries_transient_503_and_recovers_on_third_attempt(self):
        sleeps = []
        client = GeminiAgentClient(api_key="dummy-key-for-unit-test", sleep_fn=sleeps.append)
        fake_models = MagicMock()
        fake_models.generate_content.side_effect = [
            _StatusError("503 UNAVAILABLE", 503),
            _StatusError("429 RESOURCE_EXHAUSTED", 429),
            "OK_RESPONSE",
        ]
        client._client = MagicMock(models=fake_models)

        res = client.call_react_turn(contents=[{"role": "user", "parts": [{"text": "hi"}]}])
        assert res == "OK_RESPONSE"
        assert fake_models.generate_content.call_count == 3
        assert len(sleeps) == 2
        assert client.last_retry_count == 2

    def test_client_400_error_fails_fast_without_retry(self):
        sleeps = []
        client = GeminiAgentClient(api_key="dummy-key-for-unit-test", sleep_fn=sleeps.append)
        fake_models = MagicMock()
        fake_models.generate_content.side_effect = _StatusError("400 INVALID_ARGUMENT", 400)
        client._client = MagicMock(models=fake_models)

        with pytest.raises(_StatusError):
            client.call_react_turn(contents=[{"role": "user", "parts": [{"text": "bad"}]}])
        assert fake_models.generate_content.call_count == 1
        assert sleeps == []

    def test_timeout_fails_fast_without_retry(self):
        sleeps = []
        client = GeminiAgentClient(api_key="dummy-key-for-unit-test", sleep_fn=sleeps.append)
        fake_models = MagicMock()
        fake_models.generate_content.side_effect = TimeoutError("Gemini read timed out after 30s")
        client._client = MagicMock(models=fake_models)

        with pytest.raises(TimeoutError):
            client.call_react_turn(contents=[{"role": "user", "parts": [{"text": "slow"}]}])
        assert fake_models.generate_content.call_count == 1
        assert sleeps == []
        assert client.last_retry_count == 0

    def test_retry_budget_stops_retries_before_exceeding_limit(self, monkeypatch):
        monkeypatch.setenv("GEMINI_MAX_RETRIES", "4")
        monkeypatch.setenv("GEMINI_RETRY_BASE_SECONDS", "1.0")
        monkeypatch.setenv("GEMINI_RETRY_MAX_SECONDS", "4.0")
        monkeypatch.setenv("GEMINI_RETRY_BUDGET_SECONDS", "5.0")

        now = {"t": 100.0}
        sleeps = []

        def fake_clock():
            return now["t"]

        def fake_sleep(seconds):
            sleeps.append(seconds)
            now["t"] += seconds

        def slow_503(*args, **kwargs):
            # Mỗi request 503 tốn 2.6s -> sau lần 1 (elapsed 2.6s + delay ~1.0s <= 5.0s) retry 1 lần;
            # sau lần 2 (elapsed ~6.2s > 5.0s) PHẢI dừng ngay không retry tiếp!
            now["t"] += 2.6
            raise _StatusError("503 UNAVAILABLE", 503)

        client = GeminiAgentClient(
            api_key="dummy-key-for-unit-test",
            sleep_fn=fake_sleep,
            clock_fn=fake_clock,
        )
        fake_models = MagicMock()
        fake_models.generate_content.side_effect = slow_503
        client._client = MagicMock(models=fake_models)

        with pytest.raises(_StatusError):
            client.call_react_turn(contents=[{"role": "user", "parts": [{"text": "busy"}]}])

        assert fake_models.generate_content.call_count == 2
        assert len(sleeps) == 1
        assert client.last_retry_count == 1


class TestPhiSafeResponseCache:
    def test_cache_key_strictly_isolates_phi_harvest_days_and_prompt_version(self):
        k_unknown = build_phi_safe_cache_key("Mốc sương cà chua?", "Tomato___Late_blight", None, "", "v1.2", "gemini")
        k_2days = build_phi_safe_cache_key("Mốc sương cà chua?", "Tomato___Late_blight", 2, "", "v1.2", "gemini")
        k_20days = build_phi_safe_cache_key("Mốc sương cà chua?", "Tomato___Late_blight", 20, "", "v1.2", "gemini")
        k_v11 = build_phi_safe_cache_key("Mốc sương cà chua?", "Tomato___Late_blight", 20, "", "v1.1", "gemini")
        k_norm = build_phi_safe_cache_key("  mốc   sương cà chua?! ", "Tomato___Late_blight", 20, "", "v1.2", "gemini")

        assert len({k_unknown, k_2days, k_20days, k_v11}) == 4
        assert k_20days == k_norm

    def test_cache_eligibility_blocks_dynamic_and_personal_tools(self):
        assert is_eligible_for_cache([], None, ["lookup_disease_knowledge"], False) is True
        assert is_eligible_for_cache([], None, ["check_weather_risk"], False) is False
        assert is_eligible_for_cache([], None, ["query_pesticide_store"], False) is False
        assert is_eligible_for_cache([], None, ["lookup_farmer_history"], False) is False
        assert is_eligible_for_cache([{"role": "user", "content": "hi"}], None, ["lookup_disease_knowledge"], False) is False
        assert is_eligible_for_cache([], {"class_code": "Tomato___Late_blight"}, ["lookup_disease_knowledge"], False) is False
        assert is_eligible_for_cache([], None, ["lookup_disease_knowledge"], True) is False

    def test_react_agent_hits_cache_on_repeat_knowledge_query_and_isolates_phi(self):
        circuit_breaker.reset()
        agent = ReActAgent(max_iterations=3)

        call_count = {"gemini": 0}

        def _fake_gemini(**kwargs):
            call_count["gemini"] += 1
            return _MockGeminiResp([
                _MockPart(text="Bệnh mốc sương cà chua gây vết úng nước màu nâu xám ở mép lá, nên cắt tỉa lá bệnh.")
            ])

        with patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=_fake_gemini):
            # 1st query (harvest_days=20) -> calls Gemini & populates cache
            r1 = agent.run(
                message="Triệu chứng bệnh mốc sương cà chua là gì?",
                conversation_id="conv-cache-1",
                disease_code="Tomato___Late_blight",
                harvest_days_left=20,
            )
            assert call_count["gemini"] == 1

            # 2nd identical query in a fresh conversation -> CACHE HIT (0 Gemini calls!)
            r2 = agent.run(
                message="  triệu chứng bệnh mốc sương cà chua là gì?! ",
                conversation_id="conv-cache-2",
                disease_code="Tomato___Late_blight",
                harvest_days_left=20,
            )
            assert call_count["gemini"] == 1
            assert r2.final_answer == r1.final_answer
            assert any(s.guardrail_name == "phi_safe_response_cache" and s.status == "CACHE_HIT" for s in r2.steps)

            # 3rd query with DIFFERENT harvest_days_left=2 -> MUST MISS CACHE (strict PHI isolation!)
            r3 = agent.run(
                message="Triệu chứng bệnh mốc sương cà chua là gì?",
                conversation_id="conv-cache-3",
                disease_code="Tomato___Late_blight",
                harvest_days_left=2,
            )
            assert call_count["gemini"] == 2
            assert not any(s.status == "CACHE_HIT" for s in r3.steps)

    def test_weather_tool_response_is_never_cached(self):
        circuit_breaker.reset()
        agent = ReActAgent(max_iterations=3)

        weather_resp = MCPCallResponse(
            tool="check_weather_risk",
            is_error=False,
            result={"location": "Đà Lạt", "is_rain": True, "risk_level": "HIGH", "rainfall_mm": 12.0},
        )
        turn_responses = [
            _MockGeminiResp([_MockPart(function_call=_MockFnCall("check_weather_risk", {"location": "Đà Lạt"}))]),
            _MockGeminiResp([_MockPart(text="Đà Lạt sắp mưa, bạn nên hoãn phun thuốc.")]),
            _MockGeminiResp([_MockPart(function_call=_MockFnCall("check_weather_risk", {"location": "Đà Lạt"}))]),
            _MockGeminiResp([_MockPart(text="Đà Lạt sắp mưa, bạn nên hoãn phun thuốc.")]),
        ]

        with patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=turn_responses) as mock_gem, \
             patch("app.agent.react_agent.mcp_server.call_tool", return_value=weather_resp):
            agent.run(message="Đà Lạt hôm nay có mưa không?", conversation_id="conv-w-1", location="Đà Lạt")
            agent.run(message="Đà Lạt hôm nay có mưa không?", conversation_id="conv-w-2", location="Đà Lạt")
            assert mock_gem.call_count == 4  # Both runs called Gemini freshly (not cached)

    def test_reindex_coordinator_invalidates_response_cache(self):
        key = build_phi_safe_cache_key("Q", "Tomato___Late_blight", 15, "", "v1.2", "gemini")
        response_cache.put(key, "[DRAFT_RECOMMENDATION] Ok", [], [], [], None, [])
        assert response_cache.get(key) is not None

        coord = ReindexCoordinator(run=lambda: 38)
        coord._record_success(38)
        assert response_cache.get(key) is None

    def test_banned_registry_change_invalidates_response_cache(self, monkeypatch):
        """NIT-305: Khi danh mục chất cấm thay đổi từ Core, response_cache phải tự động bị xóa."""
        banned_registry._reset_for_tests(
            terms=[("paraquat", "Paraquat")],
            legal={"Paraquat": "TT 75/2025"},
        )
        key = build_phi_safe_cache_key("Q_banned", "Tomato___Late_blight", 15, "", "v1.2", "gemini")
        response_cache.put(key, "[DRAFT_RECOMMENDATION] Ok", [], [], [], None, [])
        assert response_cache.get(key) is not None

        # Cho phép _refresh_if_stale chạy lại với danh sách giống hệt -> KHÔNG xóa cache
        monkeypatch.setattr(banned_registry, "_last_attempt", 0.0)
        with patch.object(
            banned_registry,
            "_fetch",
            return_value=([("paraquat", "Paraquat")], {"Paraquat": "TT 75/2025"}),
        ):
            banned_registry._refresh_if_stale()
        assert response_cache.get(key) is not None

        # Danh sách mới có thêm hoạt chất bị cấm -> PHẢI xóa cache ngay lập tức
        monkeypatch.setattr(banned_registry, "_last_attempt", 0.0)
        with patch.object(
            banned_registry,
            "_fetch",
            return_value=(
                [("paraquat", "Paraquat"), ("newbanchem", "NewBanChem")],
                {"Paraquat": "TT 75/2025", "NewBanChem": "TT 99/2026"},
            ),
        ):
            banned_registry._refresh_if_stale()
        assert response_cache.get(key) is None
        banned_registry._reset_for_tests()
