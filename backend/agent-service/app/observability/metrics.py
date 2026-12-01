"""
SLO & KPI Metrics calculation for Lavitree Agent Observability (TASK-11, adapted from DAY13).
Pure functions operating on persisted trace rows; returns None for latency percentiles
when no data exists rather than fabricating numbers.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from typing import Any, Dict, List, Optional

DEFAULT_SLO_LATENCY_MS = 4500.0
DEFAULT_SLO_SUCCESS_RATE_PCT = 98.0


def _percentile(sorted_values: List[float], pct: float) -> Optional[float]:
    if not sorted_values:
        return None
    if len(sorted_values) == 1:
        return round(sorted_values[0], 2)
    rank = (pct / 100.0) * (len(sorted_values) - 1)
    lower = math.floor(rank)
    upper = math.ceil(rank)
    if lower == upper:
        return round(sorted_values[lower], 2)
    weight = rank - lower
    val = sorted_values[lower] * (1.0 - weight) + sorted_values[upper] * weight
    return round(val, 2)


def compute_observability_summary(
    rows: List[Dict[str, Any]],
    window_hours: int,
    active_prompt_version: str,
    active_model: str,
    target_latency_ms: float = DEFAULT_SLO_LATENCY_MS,
    target_success_rate_pct: float = DEFAULT_SLO_SUCCESS_RATE_PCT,
) -> Dict[str, Any]:
    """Compute SLO status, latency percentiles, safety/offline rates, and per-version breakdown."""
    total = len(rows)
    latencies = sorted(float(r.get("total_duration_ms") or 0.0) for r in rows)
    ttfts = [float(r["ttft_ms"]) for r in rows if r.get("ttft_ms") is not None]

    phi_blocks = sum(1 for r in rows if r.get("guardrail_triggered"))
    offline_count = sum(1 for r in rows if r.get("is_offline_fallback"))
    error_count = sum(1 for r in rows if r.get("status") == "error" or r.get("error_code"))
    with_tools = sum(1 for r in rows if r.get("tools_called"))

    good_events = sum(
        1
        for r in rows
        if r.get("status") != "error"
        and not r.get("error_code")
        and float(r.get("total_duration_ms") or 0.0) <= target_latency_ms
    )

    current_success_rate = round((good_events / total) * 100.0, 2) if total > 0 else None
    within_slo = True if current_success_rate is None else current_success_rate >= target_success_rate_pct

    total_input_tokens = sum(int(r["input_tokens"]) for r in rows if isinstance(r.get("input_tokens"), int))
    total_output_tokens = sum(int(r["output_tokens"]) for r in rows if isinstance(r.get("output_tokens"), int))
    total_tokens = sum(int(r["total_tokens"]) for r in rows if isinstance(r.get("total_tokens"), int))

    # Breakdown by prompt_version
    by_version_groups: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    tool_counter: Counter[str] = Counter()
    for r in rows:
        pv = str(r.get("prompt_version") or "unknown")
        by_version_groups[pv].append(r)
        for tool_name in r.get("tools_called") or []:
            tool_counter[str(tool_name)] += 1

    by_prompt_version: List[Dict[str, Any]] = []
    for pv, group in sorted(by_version_groups.items()):
        g_lat = sorted(float(x.get("total_duration_ms") or 0.0) for x in group)
        g_offline = sum(1 for x in group if x.get("is_offline_fallback"))
        g_phi = sum(1 for x in group if x.get("guardrail_triggered"))
        by_prompt_version.append(
            {
                "prompt_version": pv,
                "requests": len(group),
                "p50_latency_ms": _percentile(g_lat, 50),
                "p95_latency_ms": _percentile(g_lat, 95),
                "offline_rate_pct": round((g_offline / len(group)) * 100.0, 2),
                "phi_block_count": g_phi,
            }
        )

    top_tools = [{"tool_name": name, "count": count} for name, count in tool_counter.most_common(10)]

    return {
        "window_hours": window_hours,
        "active_prompt_version": active_prompt_version,
        "active_model": active_model,
        "slo": {
            "target_latency_ms": target_latency_ms,
            "target_success_rate_pct": target_success_rate_pct,
            "current_success_rate_pct": current_success_rate,
            "within_slo": within_slo,
        },
        "kpis": {
            "total_requests": total,
            "p50_latency_ms": _percentile(latencies, 50),
            "p95_latency_ms": _percentile(latencies, 95),
            "avg_ttft_ms": round(sum(ttfts) / len(ttfts), 2) if ttfts else None,
            "tool_call_rate_pct": round((with_tools / total) * 100.0, 2) if total > 0 else 0.0,
            "phi_block_count": phi_blocks,
            "offline_fallback_count": offline_count,
            "error_count": error_count,
            "total_input_tokens": total_input_tokens,
            "total_output_tokens": total_output_tokens,
            "total_tokens": total_tokens,
        },
        "by_prompt_version": by_prompt_version,
        "top_tools": top_tools,
    }
