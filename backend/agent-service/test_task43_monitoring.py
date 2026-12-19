"""
Kiểm thử TASK-43: tab "Giám sát" cho Agent.
1. Nâng cấp schema `traces.db` cũ không mất dữ liệu; ghi `cache_hit`, `tool_durations_json`.
2. Chuỗi thời gian theo bucket giờ Việt Nam, bucket trống vẫn có mặt.
3. Phân vị P50/P95/P99, TTFT loại cache/offline, chi phí từ đơn giá env (không giá mặc định).
4. SLO / error budget / burn rate, cờ `window_truncated`.
5. Cảnh báo theo triệu chứng (ngưỡng tối thiểu 10 request, runbook, link trace).
6. Lọc trace theo khung giờ, RBAC các endpoint mới, script seed từ chối data thật.
"""

from __future__ import annotations

import importlib.util
import os
import sqlite3
import sys
import tempfile
import time
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

TEST_DATA_DIR = tempfile.mkdtemp(prefix="lavitree_task43_test_")
TEST_SECRET = "test_task43_internal_secret_32chars_x"
TEST_ENV = {
    "AGENT_DATA_DIR": TEST_DATA_DIR,
    "RAG_DATA_DIR": TEST_DATA_DIR,
    "INTERNAL_API_SECRET": TEST_SECRET,
    "RAG_ALLOW_CSV_FALLBACK": "1",
    "TRANSFORMERS_OFFLINE": "1",
    "HF_HUB_OFFLINE": "1",
    "STREAM_TOKEN_DELAY_SECONDS": "0",
    "JWT_SECRET_KEY": "test-task43-jwt-secret-key-at-least-32-chars",
    "AGENT_DB_URL": None,
    "JWT_ISSUER": None,
    "JWT_AUDIENCE": None,
    "TRACE_EXPORT_DIR": tempfile.mkdtemp(prefix="lavitree_task43_wf_"),
    "PERSISTENT_MEMORY_ENABLED": "false",
    "AGENT_RESPONSE_CACHE_ENABLED": "true",
    "AGENT_RESPONSE_CACHE_TTL_SECONDS": "900",
    "GEMINI_PRICE_INPUT_PER_1M_USD": None,
    "GEMINI_PRICE_OUTPUT_PER_1M_USD": None,
    "GEMINI_PRICE_CACHED_PER_1M_USD": None,
    "AGENT_SLO_FIRST_TEXT_MS": None,
    "AGENT_SLO_SUCCESS_RATE_PCT": None,
    "AGENT_SLO_WINDOW_DAYS": None,
}

import jwt
from fastapi.testclient import TestClient

import app.agent.react_agent as react_module
from app.rag.reindex_worker import ReindexCoordinator
from app.rag.vector_retriever import MultilingualEmbeddingFunction


def _fast_init_model(self):
    self.model = MagicMock()
    self.dimension = 1024


def apply_module_patches(mp):
    mp.setattr(ReindexCoordinator, "request", lambda self: None)
    mp.setattr(MultilingualEmbeddingFunction, "_init_model", _fast_init_model)
    mp.setattr(MultilingualEmbeddingFunction, "name", lambda self: "multilingual_bge_m3")
    mp.setattr(MultilingualEmbeddingFunction, "__call__", lambda self, input: [[0.01] * 1024 for _ in input])
    mp.setattr(react_module, "STREAM_TOKEN_DELAY_SECONDS", 0.0)


from app.main import app
from app.agent.react_agent import ReActAgent
from app.agent.resilience import circuit_breaker
from app.agent.trace_logger import trace_logger
from app.mcp.schema import MCPCallResponse
from app.observability import monitoring
from app.observability.alert_rules import ALERT_RULES, evaluate_alerts
from app.observability.metrics import (
    _percentile,
    compute_monitoring_kpis,
    compute_slo_status,
    compute_timeseries,
    estimate_trace_cost_usd,
    load_gemini_prices,
    load_slo_config,
    resolve_bucket,
    sum_cost_usd,
)
from app.observability.trace_store import MONITORING_COLUMNS, TraceStore

REPO_ROOT = os.path.normpath(os.path.join(CURRENT_DIR, "..", ".."))

# 2026-12-10 14:22:00 +07:00 (07:22 UTC)
FIXED_NOW = 1796886000.0 + 22 * 60

OLD_SCHEMA_SQL = """
CREATE TABLE agent_traces (
    trace_id TEXT PRIMARY KEY,
    conversation_id TEXT,
    timestamp TEXT NOT NULL,
    created_epoch REAL NOT NULL,
    query_redacted TEXT NOT NULL,
    disease_code TEXT,
    prompt_version TEXT NOT NULL,
    model_name TEXT,
    ttft_ms REAL,
    total_duration_ms REAL NOT NULL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    total_tokens INTEGER,
    tools_called_json TEXT NOT NULL,
    guardrail_triggered TEXT,
    is_offline_fallback INTEGER NOT NULL DEFAULT 0,
    error_code TEXT,
    status TEXT NOT NULL DEFAULT 'ok',
    payload_json TEXT NOT NULL
)
"""


def _row(epoch: float, latency: float = 1000.0, **kw):
    base = {
        "created_epoch": epoch,
        "total_duration_ms": latency,
        "ttft_ms": kw.pop("ttft_ms", 500.0),
        "status": "ok",
        "error_code": None,
        "is_offline_fallback": False,
        "cache_hit": False,
        "stream_final_mismatch": None,
        "input_tokens": None,
        "output_tokens": None,
        "total_tokens": None,
        "cached_tokens": None,
        "tool_durations": None,
        "tools_called": [],
        "guardrail_triggered": None,
        "prompt_version": "v1.0",
    }
    base.update(kw)
    return base


def _admin_headers():
    token = jwt.encode(
        {"sub": "admin-43", "role": "ADMIN", "exp": int(time.time()) + 3600},
        os.environ["JWT_SECRET_KEY"],
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


class _MockPart:
    def __init__(self, text=None, function_call=None):
        self.text = text
        self.function_call = function_call


class _MockGeminiResp:
    def __init__(self, parts):
        self.candidates = [SimpleNamespace(content=SimpleNamespace(parts=parts))]


# --------------------------------------------------------------------------- 2.1 dữ liệu trace


def test_schema_upgrade_keeps_old_rows():
    base = tempfile.mkdtemp(prefix="lavitree_task43_upgrade_")
    obs = os.path.join(base, "observability")
    os.makedirs(obs)
    db_path = os.path.join(obs, "traces.db")
    conn = sqlite3.connect(db_path)
    conn.execute(OLD_SCHEMA_SQL)
    conn.execute(
        "INSERT INTO agent_traces (trace_id, timestamp, created_epoch, query_redacted, prompt_version,"
        " total_duration_ms, tools_called_json, payload_json, status) VALUES (?,?,?,?,?,?,?,?,?)",
        ("tr-legacy", "2026-12-09T00:00:00Z", time.time() - 3600, "câu hỏi cũ", "v1.0", 1234.0, "[]", "{}", "ok"),
    )
    conn.commit()
    conn.close()

    store = TraceStore(base_dir=base)
    store.save_trace(
        {
            "trace_id": "tr-new",
            "timestamp": "2026-12-10T00:00:00Z",
            "created_epoch": time.time(),
            "query": "câu hỏi mới",
            "prompt_version": "v1.0",
            "total_duration_ms": 900.0,
            "cache_hit": True,
            "cached_tokens": 120,
            "stream_final_mismatch": False,
            "tool_durations": [{"tool": "check_weather_risk", "duration_ms": 50.0}],
        }
    )

    conn = sqlite3.connect(db_path)
    cols = {r[1] for r in conn.execute("PRAGMA table_info(agent_traces)")}
    conn.close()
    assert set(MONITORING_COLUMNS).issubset(cols)

    legacy = store.get_trace("tr-legacy")
    assert legacy is not None and legacy["total_duration_ms"] == 1234.0
    assert legacy["cache_hit"] is None and legacy["tool_durations"] is None
    fresh = store.get_trace("tr-new")
    assert fresh["cache_hit"] is True
    assert fresh["tool_durations"] == [{"tool": "check_weather_risk", "duration_ms": 50.0}]

    rows = {r["prompt_version"] + str(r["total_duration_ms"]): r for r in store.get_metrics_rows(window_hours=24)}
    old_row = rows["v1.01234.0"]
    assert old_row["cache_hit"] is None and old_row["stream_final_mismatch"] is None and old_row["cached_tokens"] is None
    new_row = rows["v1.0900.0"]
    assert new_row["cache_hit"] is True and new_row["stream_final_mismatch"] is False and new_row["cached_tokens"] == 120

    # NULL ở trace cũ bị bỏ qua: tỷ lệ cache chỉ tính trên 1 trace có cờ
    kpis = compute_monitoring_kpis(store.get_metrics_rows(window_hours=24))
    assert kpis["cache_hit_rate_pct"] == 100.0
    assert kpis["stream_final_sync_rate_pct"] == 100.0


def test_cache_hit_recorded_in_trace():
    circuit_breaker.reset()
    trace_logger.clear()
    agent = ReActAgent(max_iterations=3)

    def _fake_gemini(**_kwargs):
        return _MockGeminiResp([_MockPart(text="Bệnh mốc sương cà chua gây vết úng nước màu nâu xám ở mép lá.")])

    with patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
         patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=_fake_gemini):
        r1 = agent.run(message="Triệu chứng bệnh mốc sương cà chua?", conversation_id="c43-1",
                       disease_code="Tomato___Late_blight", harvest_days_left=20)
        r2 = agent.run(message="Triệu chứng bệnh mốc sương cà chua?", conversation_id="c43-2",
                       disease_code="Tomato___Late_blight", harvest_days_left=20)

    t1 = trace_logger.get_trace(r1.trace_id)
    t2 = trace_logger.get_trace(r2.trace_id)
    assert t1["cache_hit"] is False
    assert t2["cache_hit"] is True
    # Đọc lại từ SQLite (không qua RAM) để chắc cột được ghi
    from app.observability.trace_store import trace_store

    assert trace_store.get_trace(r1.trace_id)["cache_hit"] is False
    assert trace_store.get_trace(r2.trace_id)["cache_hit"] is True


def test_tool_durations_recorded():
    circuit_breaker.reset()
    trace_logger.clear()
    agent = ReActAgent(max_iterations=3)
    calls = {"n": 0}

    def _fake_gemini(**_kwargs):
        calls["n"] += 1
        if calls["n"] == 1:
            return _MockGeminiResp([
                _MockPart(text="Kiểm tra thời tiết", function_call=SimpleNamespace(name="check_weather_risk", args={"location": "Hà Nam"})),
                _MockPart(function_call=SimpleNamespace(name="lookup_farmer_history", args={})),
            ])
        return _MockGeminiResp([_MockPart(text="Hôm nay Hà Nam khô ráo, có thể phun theo đúng PHI.")])

    def _slow_tool(tool_name, args):
        time.sleep(0.02)
        if tool_name == "check_weather_risk":
            return MCPCallResponse(tool=tool_name, result={"is_rain": False, "rainfall_mm": 0.0, "risk_level": "LOW"})
        return MCPCallResponse(tool=tool_name, result={"history": []})

    with patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
         patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=_fake_gemini), \
         patch("app.agent.react_agent.mcp_server.call_tool", side_effect=_slow_tool):
        resp = agent.run(message="Hôm nay ở Hà Nam có mưa không?", conversation_id="c43-tools", location="Hà Nam")

    from app.observability.trace_store import trace_store

    stored = trace_store.get_trace(resp.trace_id)
    durations = stored["tool_durations"]
    assert [d["tool"] for d in durations] == ["check_weather_risk", "lookup_farmer_history"]
    assert all(d["duration_ms"] > 0 for d in durations)


# --------------------------------------------------------------------------- 2.2 chuỗi thời gian


def test_timeseries_buckets_zero_filled_vn_timezone():
    rows = [_row(FIXED_NOW - 30, 1000.0), _row(FIXED_NOW - 5 * 3600, 2000.0)]
    ts = compute_timeseries(rows, hours=24, bucket="1h", now=FIXED_NOW)
    series = ts["series"]
    assert len(series) == 24
    assert all(p["bucket_start"].endswith("+07:00") for p in series)
    # Bucket cuối là giờ hiện tại theo giờ VN: 14:00
    assert series[-1]["bucket_start"] == "2026-12-10T14:00:00+07:00"
    assert series[-1]["requests"] == 1 and series[-1]["p50_ms"] == 1000.0
    empty = [p for p in series if p["requests"] == 0]
    assert len(empty) == 22
    for p in empty:
        assert p["p50_ms"] is None and p["p95_ms"] is None and p["p99_ms"] is None
        assert p["ttft_p50_ms"] is None and p["est_cost_usd"] is None
    # Bucket 1 ngày bắt đầu đúng 00:00 giờ VN
    daily = compute_timeseries(rows, hours=72, bucket="1d", now=FIXED_NOW)["series"]
    assert daily[-1]["bucket_start"] == "2026-12-10T00:00:00+07:00"


def test_auto_bucket_and_point_limit():
    assert resolve_bucket(1) == "5m" and resolve_bucket(6) == "5m"
    assert resolve_bucket(24) == "1h" and resolve_bucket(48) == "1h"
    assert resolve_bucket(168) == "6h" and resolve_bucket(720) == "1d"
    with pytest.raises(ValueError):
        compute_timeseries([], hours=720, bucket="5m", now=FIXED_NOW)


def test_ttft_percentiles_exclude_cache_and_offline():
    rows = [
        _row(FIXED_NOW - 60, ttft_ms=1000.0),
        _row(FIXED_NOW - 50, ttft_ms=2000.0),
        _row(FIXED_NOW - 40, ttft_ms=50.0, cache_hit=True),
        _row(FIXED_NOW - 30, ttft_ms=300.0, is_offline_fallback=True, status="error", error_code="GEMINI_UPSTREAM_ERROR"),
    ]
    kpis = compute_monitoring_kpis(rows)
    assert kpis["ttft_p50_ms"] == 1500.0
    ts = compute_timeseries(rows, hours=1, bucket="5m", now=FIXED_NOW)
    last = ts["series"][-1]
    assert last["requests"] == 4 and last["ttft_p50_ms"] == 1500.0
    # Độ trễ tính mọi trace; p95 chỉ LLM loại cache/offline
    assert ts["total_requests"] == 4


def test_p99_and_percentiles_match_reference():
    values = [100.0, 200.0, 300.0, 400.0, 500.0, 600.0, 700.0, 800.0, 900.0, 1000.0]
    # Tính tay theo nội suy tuyến tính: rank = p/100 × (n − 1)
    assert _percentile(values, 50) == 550.0  # rank 4.5
    assert _percentile(values, 95) == 955.0  # rank 8.55 → 900×0.45 + 1000×0.55
    assert _percentile(values, 99) == 991.0  # rank 8.91 → 900×0.09 + 1000×0.91
    rows = [_row(FIXED_NOW - 10 - i, v) for i, v in enumerate(values)]
    ts = compute_timeseries(rows, hours=1, bucket="5m", now=FIXED_NOW)
    point = ts["series"][-1]
    assert (point["p50_ms"], point["p95_ms"], point["p99_ms"]) == (550.0, 955.0, 991.0)
    assert compute_monitoring_kpis(rows)["p99_latency_ms"] == 991.0


# --------------------------------------------------------------------------- 2.3 chi phí


def test_cost_null_when_price_not_configured(monkeypatch):
    for name in ("GEMINI_PRICE_INPUT_PER_1M_USD", "GEMINI_PRICE_OUTPUT_PER_1M_USD", "GEMINI_PRICE_CACHED_PER_1M_USD"):
        monkeypatch.delenv(name, raising=False)
    assert load_gemini_prices() is None
    rows = [_row(FIXED_NOW - 10, input_tokens=1000, output_tokens=100, total_tokens=1100)]
    assert compute_monitoring_kpis(rows, load_gemini_prices())["est_cost_usd"] is None
    assert compute_timeseries(rows, hours=1, bucket="5m", now=FIXED_NOW)["series"][-1]["est_cost_usd"] is None
    # Chỉ một giá thì vẫn coi như chưa cấu hình
    monkeypatch.setenv("GEMINI_PRICE_INPUT_PER_1M_USD", "0.1")
    assert load_gemini_prices() is None


def test_cost_formula_with_cached_tokens(monkeypatch):
    monkeypatch.setenv("GEMINI_PRICE_INPUT_PER_1M_USD", "0.1")
    monkeypatch.setenv("GEMINI_PRICE_OUTPUT_PER_1M_USD", "0.4")
    monkeypatch.setenv("GEMINI_PRICE_CACHED_PER_1M_USD", "0.025")
    prices = load_gemini_prices()
    # input 10000 (đã gồm 4000 cached), output 1000, thoughts 200 → total 11200
    row = _row(FIXED_NOW - 10, input_tokens=10000, cached_tokens=4000, output_tokens=1000, total_tokens=11200)
    expected = (6000 * 0.1 + 4000 * 0.025 + 1200 * 0.4) / 1_000_000
    assert estimate_trace_cost_usd(row, prices) == pytest.approx(expected)
    offline = _row(FIXED_NOW - 5, is_offline_fallback=True)
    assert sum_cost_usd([row, offline], prices) == pytest.approx(round(expected, 6))
    # Thiếu giá cached: token cached tính theo giá input (không tự giả định giảm giá)
    monkeypatch.delenv("GEMINI_PRICE_CACHED_PER_1M_USD")
    assert estimate_trace_cost_usd(row, load_gemini_prices()) == pytest.approx((10000 * 0.1 + 1200 * 0.4) / 1_000_000)


# --------------------------------------------------------------------------- 2.4 SLO


def test_slo_budget_and_burn_rate():
    now = FIXED_NOW
    window = [_row(now - 3 * 86400 - i, 1000.0) for i in range(199)]
    window.append(_row(now - 2 * 86400, 1000.0, status="error", error_code="GEMINI_UPSTREAM_ERROR"))
    rows_1h = [_row(now - 60 - i, 1000.0) for i in range(18)] + [
        _row(now - 30, 1000.0, status="error", error_code="X"),
        _row(now - 20, 9000.0, ttft_ms=9000.0),  # chữ đầu tiên hiện chậm hơn SLO cũng là request xấu
    ]
    slo = compute_slo_status(
        window_rows=window + rows_1h,
        rows_1h=rows_1h,
        rows_6h=rows_1h,
        target_success_rate_pct=98.0,
        target_latency_ms=4500.0,
        window_days=7,
        window_start_epoch=now - 7 * 86400,
        oldest_epoch=now - 20 * 86400,
        max_traces=5000,
        retention_days=30,
    )
    # 220 request, 3 xấu → budget 4,4; còn (4,4 − 3)/4,4 = 31,82%
    assert slo["requests"] == 220 and slo["good"] == 217
    assert slo["error_budget_total"] == 4.4
    assert slo["error_budget_used"] == 3
    assert slo["error_budget_remaining_pct"] == 31.82
    # 1h: 2 xấu / 20 = 10% ÷ 2% = 5
    assert slo["burn_rate_1h"] == 5.0
    assert slo["window_truncated"] is False
    assert "5000" in slo["trace_coverage_note"]

    empty = compute_slo_status([], [], [], 98.0, 4500.0, 7, now - 7 * 86400, None, 5000, 30)
    assert empty["sli_pct"] is None and empty["error_budget_remaining_pct"] is None
    assert empty["burn_rate_1h"] is None and empty["window_truncated"] is False


def test_slo_window_truncated_flag():
    base = tempfile.mkdtemp(prefix="lavitree_task43_slo_")
    store = TraceStore(base_dir=base, retention_days=30)
    now = time.time()
    for i in range(3):
        store.save_trace({"trace_id": f"tr-{i}", "timestamp": "x", "created_epoch": now - 86400 - i,
                          "query": "q", "total_duration_ms": 800.0})
    # Trace cũ nhất mới 1 ngày tuổi < cửa sổ 7 ngày → số liệu không đủ cửa sổ
    assert monitoring.get_slo(store=store, now=now)["window_truncated"] is True
    store.save_trace({"trace_id": "tr-old", "timestamp": "x", "created_epoch": now - 9 * 86400,
                      "query": "q", "total_duration_ms": 800.0})
    slo = monitoring.get_slo(store=store, now=now)
    assert slo["window_truncated"] is False
    assert slo["requests"] == 3  # trace 9 ngày trước nằm ngoài cửa sổ 7 ngày


def test_slo_config_from_env(monkeypatch):
    monkeypatch.setenv("AGENT_SLO_FIRST_TEXT_MS", "2000")
    monkeypatch.setenv("AGENT_SLO_SUCCESS_RATE_PCT", "99")
    monkeypatch.setenv("AGENT_SLO_WINDOW_DAYS", "14")
    assert load_slo_config() == {"target_latency_ms": 2000.0, "target_success_rate_pct": 99.0, "window_days": 14}
    monkeypatch.delenv("AGENT_SLO_FIRST_TEXT_MS")
    assert load_slo_config()["target_latency_ms"] == 3000.0


# --------------------------------------------------------------------------- 2.5 cảnh báo

SLO_DEFAULT = {"target_latency_ms": 4500.0, "target_success_rate_pct": 98.0, "window_days": 7}


def test_alerts_require_min_requests():
    now = FIXED_NOW
    five_errors = [_row(now - 60 * i - 30, status="error", error_code="UNEXPECTED_ERROR") for i in range(5)]
    assert evaluate_alerts(five_errors, now=now, slo=SLO_DEFAULT, real_streaming_enabled=False) == []

    rows = [_row(now - 30 * i - 10, 1000.0) for i in range(17)]
    rows += [_row(now - 40 * i - 15, 1000.0, status="error", error_code="UNEXPECTED_ERROR") for i in range(3)]
    alerts = evaluate_alerts(rows, now=now, slo=SLO_DEFAULT, real_streaming_enabled=False)
    names = [a["name"] for a in alerts]
    assert names == ["AgentHighErrorRate"]
    alert = alerts[0]
    assert alert["severity"] == "critical"
    assert alert["value"] == 15.0 and alert["threshold"] == 2.0
    assert "nông dân" in alert["summary"]
    assert alert["since"].endswith("+07:00")


def test_alerts_latency_offline_burn_and_stream_rules():
    now = FIXED_NOW
    rows = [_row(now - 20 * i - 5, 9000.0, ttft_ms=9000.0) for i in range(15)]
    rows += [_row(now - 25 * i - 7, 800.0, is_offline_fallback=True, status="error", error_code="GEMINI_UPSTREAM_ERROR") for i in range(8)]
    rows += [_row(now - 30 * i - 3, 1000.0, stream_final_mismatch=True) for i in range(12)]
    names = {a["name"] for a in evaluate_alerts(rows, now=now, slo=SLO_DEFAULT, real_streaming_enabled=True)}
    assert {"AgentHighLatencyP95", "AgentHighOfflineFallback", "AgentHighErrorRate", "AgentErrorBudgetFastBurn", "AgentStreamFinalSyncHigh"} == names
    # Stream thật tắt thì không xét quy tắc stream
    names_off = {a["name"] for a in evaluate_alerts(rows, now=now, slo=SLO_DEFAULT, real_streaming_enabled=False)}
    assert "AgentStreamFinalSyncHigh" not in names_off


def test_slow_total_but_quick_first_text_is_good():
    from app.observability.metrics import is_good_event, user_wait_ms

    # Trả lời xong sau 9 s nhưng chữ đầu hiện sau 1 s: nông dân không phải chờ lâu
    assert is_good_event(_row(FIXED_NOW, 9000.0, ttft_ms=1000.0), 3000.0)
    assert not is_good_event(_row(FIXED_NOW, 9000.0, ttft_ms=3500.0), 3000.0)
    # Trace cũ không có TTFT: lấy tổng thời gian
    assert user_wait_ms(_row(FIXED_NOW, 4000.0, ttft_ms=None)) == 4000.0

    store = TraceStore(base_dir=tempfile.mkdtemp(prefix="lavitree_slow_filter_"))
    for tid, total, ttft in (("quick", 9000.0, 1000.0), ("slow", 9000.0, 5000.0), ("old", 9000.0, None)):
        store.save_trace({"trace_id": tid, "timestamp": "x", "created_epoch": time.time(), "query": "q",
                          "total_duration_ms": total, "ttft_ms": ttft})
    items = store.list_traces(filter_mode="slow", slow_threshold_ms=3000.0)["items"]
    assert {it["trace_id"] for it in items} == {"slow", "old"}


def test_alerts_include_runbook_and_traces_link():
    now = FIXED_NOW
    rows = [_row(now - 30 * i - 10, 9000.0, ttft_ms=9000.0) for i in range(12)]
    alerts = evaluate_alerts(rows, now=now, slo=SLO_DEFAULT, real_streaming_enabled=False)
    assert alerts, "phải có cảnh báo khi P95 = 9 s"
    for alert in alerts:
        assert alert["runbook_url"].endswith(".md")
        runbook_file = os.path.join(REPO_ROOT, "docs", "runbooks", alert["runbook_url"].rsplit("/", 1)[-1])
        assert os.path.exists(runbook_file), runbook_file
        assert alert["traces_link"].startswith("/admin/traces?tab=traces&from_epoch=")
        assert "to_epoch=" in alert["traces_link"]
    latency = next(a for a in alerts if a["name"] == "AgentHighLatencyP95")
    assert "filter=slow" in latency["traces_link"]
    assert "4,5 s" in latency["summary"]
    # Mọi quy tắc trong cấu hình đều có file runbook
    for rule in ALERT_RULES:
        assert os.path.exists(os.path.join(REPO_ROOT, "docs", "runbooks", rule.runbook)), rule.runbook


# --------------------------------------------------------------------------- traces & API


def test_traces_filter_by_epoch_range():
    base = tempfile.mkdtemp(prefix="lavitree_task43_epoch_")
    store = TraceStore(base_dir=base)
    t0 = time.time() - 1000
    for i in range(3):
        store.save_trace({"trace_id": f"tr-{i}", "timestamp": "x", "created_epoch": t0 + i * 100,
                          "query": "q", "total_duration_ms": 500.0})
    result = store.list_traces(from_epoch=t0 + 50, to_epoch=t0 + 200)
    assert [it["trace_id"] for it in result["items"]] == ["tr-1"]
    assert store.list_traces(from_epoch=t0 + 50)["total"] == 2
    assert store.list_traces(to_epoch=t0 + 100)["total"] == 1

    # Qua API với kho mặc định của TEST_ENV
    trace_logger.clear()
    from app.observability.trace_store import trace_store

    now = time.time()
    for i in range(3):
        trace_store.save_trace({"trace_id": f"api-tr-{i}", "timestamp": "x", "created_epoch": now - 300 + i * 100,
                                "query": "q", "total_duration_ms": 500.0})
    client = TestClient(app)
    hdr = _admin_headers()
    resp = client.get("/api/v1/agent/traces", params={"from_epoch": now - 250, "to_epoch": now - 150}, headers=hdr)
    assert resp.status_code == 200
    assert [it["trace_id"] for it in resp.json()["items"]] == ["api-tr-1"]
    bad = client.get("/api/v1/agent/traces", params={"from_epoch": now, "to_epoch": now - 10}, headers=hdr)
    assert bad.status_code == 400


def test_monitoring_endpoints_require_admin():
    client = TestClient(app)
    farmer = jwt.encode(
        {"sub": "farmer-43", "role": "FARMER", "exp": int(time.time()) + 3600},
        os.environ["JWT_SECRET_KEY"],
        algorithm="HS256",
    )
    endpoints = [
        "/api/v1/agent/observability/timeseries",
        "/api/v1/agent/observability/slo",
        "/api/v1/agent/observability/alerts",
    ]
    for ep in endpoints:
        assert client.get(ep).status_code in (401, 403)
        assert client.get(ep, headers={"X-User-Role": "ADMIN"}).status_code == 401
        assert client.get(ep, headers={"Authorization": f"Bearer {farmer}"}).status_code == 403
        assert client.get(ep, headers=_admin_headers()).status_code == 200
        assert client.get(ep, headers={"X-Internal-Key": TEST_SECRET}).status_code == 200

    ts = client.get("/api/v1/agent/observability/timeseries", params={"hours": 24}, headers=_admin_headers()).json()
    assert ts["bucket"] == "1h" and len(ts["series"]) == 24
    assert client.get("/api/v1/agent/observability/timeseries", params={"hours": 720, "bucket": "5m"},
                      headers=_admin_headers()).status_code == 400
    summary = client.get("/api/v1/agent/observability/summary", headers=_admin_headers()).json()
    for key in ("p99_latency_ms", "ttft_p50_ms", "ttft_p95_ms", "cache_hit_rate_pct", "error_rate_pct",
                "offline_rate_pct", "stream_final_sync_rate_pct", "est_cost_usd", "p50_latency_ms", "avg_ttft_ms"):
        assert key in summary["kpis"], key
    assert "tool_latency" in summary and "error_breakdown" in summary


def test_tool_latency_and_error_breakdown():
    from app.observability.metrics import compute_error_breakdown, compute_tool_latency

    rows = [
        _row(FIXED_NOW - 10, tool_durations=[{"tool": "check_weather_risk", "duration_ms": 100.0}]),
        _row(FIXED_NOW - 20, tool_durations=[{"tool": "check_weather_risk", "duration_ms": 300.0},
                                             {"tool": "lookup_disease_knowledge", "duration_ms": 700.0}]),
        _row(FIXED_NOW - 30, status="error", error_code="MCP_CHECK_WEATHER_RISK_FAILED", is_offline_fallback=True),
        _row(FIXED_NOW - 40, tool_durations=None),
    ]
    tools = {t["tool_name"]: t for t in compute_tool_latency(rows)}
    assert tools["check_weather_risk"]["calls"] == 2
    assert tools["check_weather_risk"]["p50_ms"] == 200.0
    assert tools["check_weather_risk"]["error_count"] == 1
    assert tools["lookup_disease_knowledge"]["error_count"] == 0
    assert compute_error_breakdown(rows) == [{"error_code": "MCP_CHECK_WEATHER_RISK_FAILED", "count": 1}]


# --------------------------------------------------------------------------- script seed


def _load_seed_module():
    path = os.path.join(CURRENT_DIR, "scripts", "seed_fake_traces.py")
    spec = importlib.util.spec_from_file_location("seed_fake_traces_t43", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_seed_script_refuses_real_volume():
    seed = _load_seed_module()
    clean_env = {}
    with pytest.raises(seed.SeedRefused):
        seed.ensure_safe_target(seed.REAL_DATA_DIR, env=clean_env)
    with pytest.raises(seed.SeedRefused):
        seed.ensure_safe_target(os.path.join(seed.REAL_DATA_DIR, "sub"), env=clean_env)
    with pytest.raises(seed.SeedRefused):
        seed.ensure_safe_target("/app/app/data", env=clean_env)
    with pytest.raises(seed.SeedRefused):
        seed.ensure_safe_target("/var/lib/docker/volumes/lavitree_agent_data/_data", env=clean_env)
    with pytest.raises(seed.SeedRefused):
        seed.ensure_safe_target(None, env=clean_env)
    tmp = tempfile.mkdtemp(prefix="lavitree_task43_seed_")
    with pytest.raises(seed.SeedRefused):
        seed.ensure_safe_target(tmp, env={"ENVIRONMENT": "production"})

    # Thư mục đã có trace thật (không phải seed-demo) → từ chối
    real_like = tempfile.mkdtemp(prefix="lavitree_task43_reallike_")
    TraceStore(base_dir=real_like).save_trace({"trace_id": "real-1", "timestamp": "x", "created_epoch": time.time(),
                                               "query": "q", "prompt_version": "v1.0", "total_duration_ms": 1.0})
    with pytest.raises(seed.SeedRefused):
        seed.ensure_safe_target(real_like, env=clean_env)
    assert seed.main(["--base-dir", real_like, "--count", "10"]) == 2

    # Thư mục tạm rỗng thì cho phép; trace sinh ra đều là seed-demo và có sự cố gần hiện tại
    assert seed.ensure_safe_target(tmp, env=clean_env)
    now = time.time()
    written = seed.seed(tmp, days=3, count=300, now=now)
    store = TraceStore(base_dir=tmp)
    rows = store.get_metrics_rows(window_hours=24 * 4)
    assert written == len(rows) and all(r["prompt_version"] == "seed-demo" for r in rows)
    alerts = evaluate_alerts([r for r in rows if r["created_epoch"] >= now - 6 * 3600], now=now,
                             slo=SLO_DEFAULT, real_streaming_enabled=False)
    assert {"AgentHighLatencyP95", "AgentHighOfflineFallback"} <= {a["name"] for a in alerts}


def test_seed_data_is_plausible():
    """Câu hỏi khớp cây/mã bệnh; tỷ lệ stream_final_mismatch trong khoảng thực tế 30–45%."""
    seed = _load_seed_module()
    now = 1796886000.0
    records = seed.generate_fake_traces(now=now, days=30, count=4500)
    crop_words = {"Tomato": "cà chua", "Potato": "khoai tây", "Corn": "ngô", "Rice": "lúa"}
    for r in records:
        code = r.get("disease_code")
        if not code:
            continue
        crop = code.split("___")[0]
        assert crop_words[crop] in r["query"].lower(), (code, r["query"])
        for other, word in crop_words.items():
            if other != crop:
                assert word not in r["query"].lower(), (code, r["query"])
    known = [r for r in records if r.get("stream_final_mismatch") is not None]
    assert len(known) > 200
    rate = sum(1 for r in known if r["stream_final_mismatch"]) / len(known)
    assert 0.30 <= rate <= 0.45, rate


def test_alert_since_is_stable_across_refreshes():
    """`since` là mốc 5 phút cố định: làm mới sau 60 giây không đổi (UI dùng để nhận diện cảnh báo)."""
    now = FIXED_NOW
    rows = [_row(now - 30 * i - 10, 1000.0, status="error", error_code="UNEXPECTED_ERROR") for i in range(25)]
    first = evaluate_alerts(rows, now=now, slo=SLO_DEFAULT, real_streaming_enabled=False)
    later = evaluate_alerts(rows, now=now + 60, slo=SLO_DEFAULT, real_streaming_enabled=False)
    by_name = {a["name"]: a["since"] for a in first}
    assert by_name and all(by_name[a["name"]] == a["since"] for a in later)
    for since in by_name.values():
        minute = int(since[14:16])
        assert minute % 5 == 0 and since[17:19] == "00" and "." not in since
