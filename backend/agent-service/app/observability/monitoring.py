"""
Điều phối dữ liệu cho tab "Giám sát" (TASK-43): đọc hàng từ `TraceStore` rồi gọi hàm tính thuần
trong `metrics.py` / `alert_rules.py`. Mọi thứ tính khi đọc, không có tác vụ nền.
"""

from __future__ import annotations

import os
import time
from typing import Any, Dict, Optional

from app.observability.alert_rules import evaluate_alerts
from app.observability.metrics import (
    compute_slo_status,
    compute_timeseries,
    load_gemini_prices,
    load_slo_config,
    timeseries_range,
)
from app.observability.trace_store import TraceStore, trace_store


def real_streaming_enabled() -> bool:
    # Cùng quy tắc với react_agent._is_real_streaming_enabled (không import để tránh vòng phụ thuộc)
    return os.getenv("AGENT_REAL_STREAMING", "false").strip().lower() in ("1", "true", "yes", "on")


def get_timeseries(hours: int, bucket: str = "auto", store: Optional[TraceStore] = None, now: Optional[float] = None) -> Dict[str, Any]:
    store = store or trace_store
    now = time.time() if now is None else now
    _, _, start, _ = timeseries_range(hours, bucket, now)  # ValueError nếu quá 400 điểm
    rows = store.get_metrics_rows(from_epoch=start)
    slo = load_slo_config()
    return compute_timeseries(
        rows,
        hours=hours,
        bucket=bucket,
        now=now,
        prices=load_gemini_prices(),
        target_latency_ms=slo["target_latency_ms"],
    )


def get_slo(store: Optional[TraceStore] = None, now: Optional[float] = None) -> Dict[str, Any]:
    store = store or trace_store
    now = time.time() if now is None else now
    slo = load_slo_config()
    window_start = now - slo["window_days"] * 86400
    rows = store.get_metrics_rows(from_epoch=window_start)
    rows_6h = [r for r in rows if r["created_epoch"] >= now - 6 * 3600]
    rows_1h = [r for r in rows_6h if r["created_epoch"] >= now - 3600]
    return compute_slo_status(
        window_rows=rows,
        rows_1h=rows_1h,
        rows_6h=rows_6h,
        target_success_rate_pct=slo["target_success_rate_pct"],
        target_latency_ms=slo["target_latency_ms"],
        window_days=slo["window_days"],
        window_start_epoch=window_start,
        oldest_epoch=store.oldest_epoch(),
        max_traces=store.max_traces,
        retention_days=store.retention_days,
    )


def get_alerts(store: Optional[TraceStore] = None, now: Optional[float] = None) -> Dict[str, Any]:
    store = store or trace_store
    now = time.time() if now is None else now
    slo = load_slo_config()
    rows_6h = store.get_metrics_rows(from_epoch=now - 6 * 3600)
    alerts = evaluate_alerts(rows_6h, now=now, slo=slo, real_streaming_enabled=real_streaming_enabled())
    return {
        "evaluated_at_epoch": now,
        "alerts": alerts,
    }
