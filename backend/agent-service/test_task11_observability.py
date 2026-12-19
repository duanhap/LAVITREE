"""
Bộ kiểm thử nghiệm thu toàn diện cho TASK-11 (Agent Observability & LLMOps):
1. Che lọc PII (SĐT Việt Nam, email, JWT, API key) mà không làm hỏng số liệu liều dùng nông nghiệp.
2. Lưu vết bền vững vào SQLite WAL (`traces.db`) & Structured JSONL (`agent_events.jsonl`), sống sót qua restart.
3. Tự động dọn dẹp theo thời hạn (`TRACE_RETENTION_DAYS`) và giới hạn bản ghi (`MAX_STORED_TRACES`).
4. Quản lý phiên bản Prompt (`PromptRegistry`) & Rollback an toàn.
5. Tính toán chỉ số SLO, p50/p95 latency, avg TTFT, token và phân tách theo `prompt_version` (không bịa số khi rỗng).
6. Bảo mật RBAC cho các endpoint Observability (`401` khách, `403` Farmer, `200` Admin JWT / Internal Key, không trừ lượt khách).
7. Toàn trình Chat ReAct -> Persisted Trace kèm token thật, `rag_diagnostics` (không chứa `full_text`) và lọc sự cố.
"""

import json
import os
import sys
import tempfile
import time
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

current_dir = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, current_dir)

TEST_DATA_DIR = tempfile.mkdtemp(prefix="lavitree_task11_test_")
TEST_SECRET = "test_task11_internal_secret_32chars"
# conftest.py chỉ áp TEST_ENV và apply_module_patches trong lúc các test của file này chạy
# rồi khôi phục, để không ghi đè file test khác khi chạy chung.
TEST_ENV = {
    "AGENT_DATA_DIR": TEST_DATA_DIR,
    "RAG_DATA_DIR": TEST_DATA_DIR,
    "INTERNAL_API_SECRET": TEST_SECRET,
    "RAG_ALLOW_CSV_FALLBACK": "1",
    "TRANSFORMERS_OFFLINE": "1",
    "HF_HUB_OFFLINE": "1",
    "STREAM_TOKEN_DELAY_SECONDS": "0",
    "JWT_SECRET_KEY": "test-task11-jwt-secret-key-at-least-32-chars",
    "AGENT_DB_URL": None,
    "JWT_ISSUER": None,
    "JWT_AUDIENCE": None,
    "TRACE_EXPORT_DIR": tempfile.mkdtemp(prefix="lavitree_task11_wf_"),
    "PERSISTENT_MEMORY_ENABLED": "false",
}

import jwt
from fastapi.testclient import TestClient

from app.rag.reindex_worker import ReindexCoordinator
from app.rag.vector_retriever import MultilingualEmbeddingFunction
import app.agent.react_agent as react_module


def _fast_init_model(self):
    self.model = MagicMock()
    self.dimension = 1024


def apply_module_patches(mp):
    """Vô hiệu hoá reindex nền và nạp model embedding nặng, chỉ trong phạm vi file này."""
    mp.setattr(ReindexCoordinator, "request", lambda self: None)
    mp.setattr(MultilingualEmbeddingFunction, "_init_model", _fast_init_model)
    mp.setattr(MultilingualEmbeddingFunction, "name", lambda self: "multilingual_bge_m3")
    mp.setattr(MultilingualEmbeddingFunction, "__call__", lambda self, input: [[0.01] * 1024 for _ in input])
    mp.setattr(react_module, "STREAM_TOKEN_DELAY_SECONDS", 0.0)


from app.main import app
from app.agent.auth import guest_limiter
from app.agent.gemini_client import gemini_client
from app.agent.resilience import circuit_breaker
from app.agent.trace_logger import trace_logger
from app.mcp.schema import MCPCallResponse
from app.observability.metrics import compute_observability_summary
from app.observability.pii import redact_payload, redact_pii
from app.observability.prompt_registry import DEFAULT_PROMPT_VERSION, PromptRegistry, PromptVersion
from app.observability.trace_store import TraceStore, observability_dir


class MockPart:
    def __init__(self, function_call=None, text=None):
        self.function_call = function_call
        self.text = text


class MockFunctionCall:
    def __init__(self, name, args):
        self.name = name
        self.args = args


class MockGenAIResponse:
    def __init__(
        self,
        parts,
        prompt_tokens=None,
        cand_tokens=None,
        total_tokens=None,
        thoughts_tokens=None,
        cached_tokens=None,
    ):
        self.candidates = [SimpleNamespace(content=SimpleNamespace(parts=parts))]
        if total_tokens is not None or prompt_tokens is not None:
            self.usage_metadata = SimpleNamespace(
                prompt_token_count=prompt_tokens,
                candidates_token_count=cand_tokens,
                thoughts_token_count=thoughts_tokens,
                cached_content_token_count=cached_tokens,
                total_token_count=total_tokens,
            )


class Task11ObservabilityUnitTests(unittest.TestCase):
    def test_pii_redaction_preserves_agronomic_numbers(self):
        raw = (
            "Gọi 0912345678 hoặc +84 987 654 321, email nongdan@example.com, "
            "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF123456 "
            "Pha 25ml/16L nước, cách ly 7 ngày, hàm lượng 2000ppm."
        )
        masked = redact_pii(raw)
        self.assertNotIn("0912345678", masked)
        self.assertNotIn("987 654 321", masked)
        self.assertNotIn("nongdan@example.com", masked)
        self.assertNotIn("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", masked)
        self.assertIn("[REDACTED_PHONE]", masked)
        self.assertIn("[REDACTED_EMAIL]", masked)
        self.assertIn("[REDACTED_TOKEN]", masked)
        # Agronomic numbers stay intact
        self.assertIn("25ml/16L", masked)
        self.assertIn("7 ngày", masked)
        self.assertIn("2000ppm", masked)

        nested = redact_payload({"q": "Liên hệ 0901234567", "items": ["test@domain.vn"]})
        self.assertEqual(nested["q"], "Liên hệ [REDACTED_PHONE]")
        self.assertEqual(nested["items"][0], "[REDACTED_EMAIL]")

    def test_prompt_registry_versioning_and_rollback(self):
        reg = PromptRegistry()
        self.assertEqual(reg.active_version_id(), DEFAULT_PROMPT_VERSION)
        reg.register(
            PromptVersion(
                version="v1.9-test",
                name="Test Candidate",
                description="Prompt thử nghiệm",
                created_at="2026-12-01",
                content="Test prompt v1.9-test",
                temperature_default=0.3,
            )
        )
        reg.set_active("v1.9-test")
        self.assertEqual(reg.get_active().version, "v1.9-test")
        # Rollback
        reg.set_active("v1.0")
        self.assertEqual(reg.get_active().version, "v1.0")

        # Unknown env version falls back safely to DEFAULT_PROMPT_VERSION
        reg.reset_override()
        with patch.dict(os.environ, {"ACTIVE_PROMPT_VERSION": "v999-missing"}):
            self.assertEqual(reg.active_version_id(), DEFAULT_PROMPT_VERSION)

    def test_trace_store_persistence_and_pruning(self):
        tmp_dir = tempfile.mkdtemp(prefix="lavitree_store_test_")
        store = TraceStore(base_dir=tmp_dir, max_traces=3, retention_days=7)

        # Save an expired trace + 4 fresh traces
        now = time.time()
        store.save_trace(
            {
                "trace_id": "tr-old",
                "timestamp": "2026-01-01T00:00:00Z",
                "created_epoch": now - (10 * 86400),
                "query": "Old query",
                "prompt_version": "v1.0",
                "total_duration_ms": 500.0,
                "steps": [],
            }
        )
        for i in range(4):
            store.save_trace(
                {
                    "trace_id": f"tr-fresh-{i}",
                    "timestamp": f"2026-12-01T00:00:0{i}Z",
                    "created_epoch": now + i,
                    "query": f"Câu hỏi {i} của 0912345678",
                    "prompt_version": "v1.0",
                    "total_duration_ms": 1000.0 + i * 100,
                    "steps": [],
                }
            )
        store.prune_now()

        # Re-open a brand new TraceStore instance against same SQLite DB (simulating restart)
        restarted = TraceStore(base_dir=tmp_dir, max_traces=3, retention_days=7)
        self.assertIsNone(restarted.get_trace("tr-old"))
        self.assertIsNone(restarted.get_trace("tr-fresh-0"))  # capped to 3 newest
        kept = restarted.get_trace("tr-fresh-3")
        self.assertIsNotNone(kept)
        self.assertNotIn("0912345678", kept["query"])
        self.assertIn("[REDACTED_PHONE]", kept["query"])

        events_file = os.path.join(observability_dir(tmp_dir), "agent_events.jsonl")
        self.assertTrue(os.path.exists(events_file))
        with open(events_file, "r", encoding="utf-8") as f:
            lines = [json.loads(line) for line in f if line.strip()]
        self.assertTrue(len(lines) >= 4)
        self.assertEqual(lines[-1]["trace_id"], "tr-fresh-3")

    def test_metrics_summary_empty_and_populated(self):
        empty = compute_observability_summary([], 24, "v1.0", "gemini-3.5-flash-lite")
        self.assertEqual(empty["kpis"]["total_requests"], 0)
        self.assertIsNone(empty["kpis"]["p50_latency_ms"])
        self.assertIsNone(empty["kpis"]["p95_latency_ms"])
        self.assertIsNone(empty["slo"]["current_success_rate_pct"])
        self.assertTrue(empty["slo"]["within_slo"])

        rows = [
            {
                "prompt_version": "v1.0",
                "ttft_ms": 800.0,
                "total_duration_ms": 1200.0,
                "input_tokens": 500,
                "output_tokens": 120,
                "total_tokens": 620,
                "tools_called": ["lookup_disease_knowledge"],
                "guardrail_triggered": None,
                "is_offline_fallback": False,
                "status": "ok",
            },
            {
                "prompt_version": "v1.0",
                "ttft_ms": 3400.0,  # exceeds SLO 3000ms
                "total_duration_ms": 5200.0,
                "input_tokens": 700,
                "output_tokens": 180,
                "total_tokens": 880,
                "tools_called": ["lookup_disease_knowledge", "query_pesticide_store"],
                "guardrail_triggered": "HARVEST_BEFORE_PHI_VIOLATION",
                "is_offline_fallback": False,
                "status": "phi_blocked",
            },
            {
                "prompt_version": "v1.1",
                "ttft_ms": 200.0,
                "total_duration_ms": 250.0,
                "input_tokens": None,
                "output_tokens": None,
                "total_tokens": None,
                "tools_called": [],
                "guardrail_triggered": None,
                "is_offline_fallback": True,
                "status": "offline",
            },
        ]
        summary = compute_observability_summary(rows, 24, "v1.0", "gemini-3.5-flash-lite")
        self.assertEqual(summary["kpis"]["total_requests"], 3)
        self.assertEqual(summary["kpis"]["phi_block_count"], 1)
        self.assertEqual(summary["kpis"]["offline_fallback_count"], 1)
        self.assertEqual(summary["kpis"]["total_input_tokens"], 1200)
        self.assertEqual(summary["kpis"]["total_output_tokens"], 300)
        self.assertEqual(summary["kpis"]["total_tokens"], 1500)
        self.assertEqual(summary["kpis"]["p50_latency_ms"], 1200.0)
        # 2 of 3 rows show first text <= 3000ms and non-error -> 66.67% < 98% -> within_slo False
        self.assertFalse(summary["slo"]["within_slo"])
        self.assertEqual(len(summary["by_prompt_version"]), 2)


class Task11ObservabilityApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def setUp(self):
        guest_limiter.reset_for_test()
        circuit_breaker.reset()
        trace_logger.clear()
        self.secret = os.environ["JWT_SECRET_KEY"]
        self.internal_secret = os.environ["INTERNAL_API_SECRET"]
        self.farmer_token = self._make_token("farmer-1", "FARMER")
        self.admin_token = self._make_token("admin-1", "ADMIN")

    def _make_token(self, user_id: str, role: str) -> str:
        return jwt.encode(
            {"sub": user_id, "role": role, "exp": int(time.time()) + 3600},
            self.secret,
            algorithm="HS256",
        )

    def test_observability_endpoints_rbac_and_guest_quota(self):
        endpoints = [
            "/api/v1/agent/traces",
            "/api/v1/agent/trace/tr-unknown",
            "/api/v1/agent/observability/summary",
            "/api/v1/agent/observability/prompts",
        ]
        for ep in endpoints:
            # 1. No auth -> 401
            self.assertEqual(self.client.get(ep).status_code, 401, f"{ep} must reject anonymous with 401")
            # 2. Forged X-User-Role without X-Internal-Key -> 401
            self.assertEqual(
                self.client.get(ep, headers={"X-User-Id": "hacker", "X-User-Role": "ADMIN"}).status_code,
                401,
                f"{ep} must reject forged X-User-Role",
            )
            # 3. Farmer JWT -> 403
            self.assertEqual(
                self.client.get(ep, headers={"Authorization": f"Bearer {self.farmer_token}"}).status_code,
                403,
                f"{ep} must reject FARMER with 403",
            )

        # 4. Admin JWT & Internal Key -> 200 on list/summary/prompts
        for hdr in (
            {"Authorization": f"Bearer {self.admin_token}"},
            {"X-Internal-Key": self.internal_secret},
        ):
            self.assertEqual(self.client.get("/api/v1/agent/traces", headers=hdr).status_code, 200)
            self.assertEqual(self.client.get("/api/v1/agent/observability/summary", headers=hdr).status_code, 200)
            self.assertEqual(self.client.get("/api/v1/agent/observability/prompts", headers=hdr).status_code, 200)

    @patch.dict(os.environ, {"AGENT_PREFETCH_KNOWLEDGE": "false"})  # test này kiểm đúng thứ tự tool do mô hình gọi
    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "call_react_turn")
    @patch("app.agent.react_agent.mcp_server.call_tool")
    def test_chat_persists_trace_with_rag_diagnostics_and_survives_memory_clear(
        self, mock_tool, mock_react, _mock_avail
    ):
        mock_tool.return_value = MCPCallResponse(
            tool="lookup_disease_knowledge",
            result={
                "disease_code": "Tomato___Early_blight",
                "disease_name": "Bệnh Đốm vòng cà chua",
                "total_found": 1,
                "citations": [
                    {
                        "source_id": "src-001",
                        "source_title": "Hướng dẫn phòng trị đốm vòng",
                        "organization": "Trung tâm Khuyến nông",
                        "source_url": "https://example.org/dom-vong",
                        "excerpt": "Đốm nâu vòng đồng tâm trên lá già.",
                        "full_text": "SECRET_FULL_TEXT_SHOULD_NOT_APPEAR_IN_TRACE_API",
                        "unit_type": "SYMPTOMS",
                        "is_verbatim": True,
                        "rrf_score": 0.0325,
                    }
                ],
                "reference_images": [],
            },
        )
        mock_react.side_effect = [
            MockGenAIResponse(
                [
                    MockPart(
                        text="Tra cứu kiến thức đốm vòng cà chua",
                        function_call=MockFunctionCall(
                            "lookup_disease_knowledge",
                            {"disease_code": "Tomato___Early_blight", "query_focus": "triệu chứng"},
                        ),
                    )
                ],
                prompt_tokens=400,
                cand_tokens=50,
                total_tokens=450,
            ),
            MockGenAIResponse(
                [MockPart(text="Cà chua có dấu hiệu bệnh đốm vòng, bạn nên tỉa bỏ lá già bị bệnh.")],
                prompt_tokens=600,
                cand_tokens=90,
                total_tokens=690,
            ),
        ]

        chat_resp = self.client.post(
            "/api/v1/agent/chat",
            json={
                "message": "Cà chua nhà tôi bị đốm vòng, SĐT 0912345678 cần tư vấn",
                "current_disease_code": "Tomato___Early_blight",
                "harvest_days_left": 10,
            },
            headers={"Authorization": f"Bearer {self.farmer_token}"},
        )
        self.assertEqual(chat_resp.status_code, 200)

        # Simulate container restart: wipe in-memory cache of trace_logger
        with trace_logger._lock:
            trace_logger._traces.clear()

        admin_hdr = {"Authorization": f"Bearer {self.admin_token}"}
        list_resp = self.client.get("/api/v1/agent/traces?page=1&page_size=10", headers=admin_hdr)
        self.assertEqual(list_resp.status_code, 200)
        list_data = list_resp.json()
        self.assertEqual(list_data["total"], 1)
        item = list_data["items"][0]
        self.assertNotIn("0912345678", item["query_preview"])
        self.assertIn("[REDACTED_PHONE]", item["query_preview"])
        self.assertEqual(item["prompt_version"], DEFAULT_PROMPT_VERSION)
        self.assertEqual(item["input_tokens"], 1000)
        self.assertEqual(item["output_tokens"], 140)
        self.assertEqual(item["total_tokens"], 1140)
        self.assertIn("lookup_disease_knowledge", item["tools_called"])

        # Fetch detail from persisted SQLite after RAM wipe
        detail_resp = self.client.get(f"/api/v1/agent/trace/{item['trace_id']}", headers=admin_hdr)
        self.assertEqual(detail_resp.status_code, 200)
        detail = detail_resp.json()
        self.assertNotIn("SECRET_FULL_TEXT_SHOULD_NOT_APPEAR_IN_TRACE_API", detail_resp.text)
        self.assertEqual(len(detail["rag_diagnostics"]), 1)
        self.assertEqual(detail["rag_diagnostics"][0]["unit_type"], "SYMPTOMS")
        self.assertAlmostEqual(detail["rag_diagnostics"][0]["rrf_score"], 0.0325, places=4)
        self.assertTrue(len(detail["waterfall_steps"]) >= 3)

        # Summary KPI endpoint reflects the recorded trace
        sum_resp = self.client.get("/api/v1/agent/observability/summary?hours=24", headers=admin_hdr)
        self.assertEqual(sum_resp.status_code, 200)
        sum_data = sum_resp.json()
        self.assertEqual(sum_data["kpis"]["total_requests"], 1)
        self.assertEqual(sum_data["kpis"]["total_tokens"], 1140)
        self.assertEqual(sum_data["active_prompt_version"], DEFAULT_PROMPT_VERSION)

        # Waterfall spans: Thought_1 -> Tool_* -> Final_Answer (no duplicated tool duration on Observe_*)
        wf_phases = [w["phase"] for w in detail["waterfall_steps"]]
        self.assertEqual(wf_phases, ["Thought_1", "Tool_lookup_disease_knowledge", "Final_Answer"])
        obs_steps = [s for s in detail["steps"] if s["type"] == "observation"]
        self.assertEqual(len(obs_steps), 1)
        self.assertEqual(obs_steps[0]["duration_ms"], 0.0)

        # Per-turn LLM breakdown
        self.assertEqual(len(detail["llm_turns"]), 2)
        self.assertEqual(detail["llm_turns"][0]["kind"], "tool_call")
        self.assertEqual(detail["llm_turns"][0]["input_tokens"], 400)
        self.assertEqual(detail["llm_turns"][0]["output_tokens"], 50)
        self.assertEqual(detail["llm_turns"][0]["tools"], ["lookup_disease_knowledge"])
        self.assertEqual(detail["llm_turns"][1]["kind"], "final_answer")
        self.assertEqual(detail["llm_turns"][1]["input_tokens"], 600)
        self.assertEqual(detail["llm_turns"][1]["output_tokens"], 90)

    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "call_react_turn")
    @patch("app.agent.react_agent.mcp_server.call_tool")
    def test_waterfall_action_uses_tool_duration_not_llm_duration(
        self, mock_tool, mock_react, _mock_avail
    ):
        """Tool_* phase phải đo thời gian chạy tool thật, không lặp lại call_duration của Thought_1."""
        def slow_tool(tool_name, args):
            time.sleep(0.035)
            return MCPCallResponse(
                tool=tool_name,
                result={"is_rain": False, "rainfall_mm": 0.0, "risk_level": "LOW"},
            )

        call_idx = {"n": 0}

        def paced_llm(**_kwargs):
            call_idx["n"] += 1
            if call_idx["n"] == 1:
                time.sleep(0.07)
                return MockGenAIResponse(
                    [MockPart(text="Kiểm tra thời tiết", function_call=MockFunctionCall("check_weather_risk", {"location": "Hà Nam"}))],
                    prompt_tokens=1850,
                    cand_tokens=25,
                    thoughts_tokens=15,
                    cached_tokens=800,
                    total_tokens=1890,
                )
            time.sleep(0.05)
            return MockGenAIResponse(
                [MockPart(text="Hôm nay Hà Nam khô ráo, bạn có thể phun thuốc nếu tuân thủ PHI.")],
                prompt_tokens=2160,
                cand_tokens=251,
                thoughts_tokens=20,
                cached_tokens=1200,
                total_tokens=2431,
            )

        mock_tool.side_effect = slow_tool
        mock_react.side_effect = paced_llm

        resp = self.client.post(
            "/api/v1/agent/chat",
            json={"message": "Hôm nay ở Hà Nam có mưa không?", "location": "Hà Nam"},
            headers={"Authorization": f"Bearer {self.farmer_token}"},
        )
        self.assertEqual(resp.status_code, 200)

        admin_hdr = {"Authorization": f"Bearer {self.admin_token}"}
        traces = self.client.get("/api/v1/agent/traces", headers=admin_hdr).json()["items"]
        detail = self.client.get(f"/api/v1/agent/trace/{traces[0]['trace_id']}", headers=admin_hdr).json()

        wf_by_phase = {w["phase"]: w["duration_ms"] for w in detail["waterfall_steps"]}
        self.assertEqual(list(wf_by_phase.keys()), ["Thought_1", "Tool_check_weather_risk", "Final_Answer"])
        # Thought_1 (~70ms) và Tool (~35ms) phải khác nhau rõ ràng, không copy duration
        self.assertGreaterEqual(wf_by_phase["Thought_1"], 55.0)
        self.assertGreaterEqual(wf_by_phase["Tool_check_weather_risk"], 25.0)
        self.assertLess(wf_by_phase["Tool_check_weather_risk"], wf_by_phase["Thought_1"])
        self.assertGreaterEqual(wf_by_phase["Final_Answer"], 35.0)
        self.assertEqual(detail["thoughts_tokens"], 35)
        self.assertEqual(detail["cached_tokens"], 2000)
        self.assertEqual(detail["total_tokens"], 4321)


if __name__ == "__main__":
    import pytest
    from conftest import apply_module_test_env

    with pytest.MonkeyPatch.context() as _mp:
        apply_module_test_env(sys.modules[__name__], _mp)
        unittest.main()
