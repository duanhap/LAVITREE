"""
SLO & KPI Metrics calculation for Lavitree Agent Observability (TASK-11, adapted from DAY13).
Pure functions operating on persisted trace rows; returns None for latency percentiles
when no data exists rather than fabricating numbers.
"""

from __future__ import annotations

import math
import os
import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

# Mục tiêu tính theo lúc nông dân thấy chữ đầu tiên, không phải lúc trả lời xong
DEFAULT_SLO_LATENCY_MS = 3000.0
DEFAULT_SLO_SUCCESS_RATE_PCT = 98.0
DEFAULT_SLO_WINDOW_DAYS = 7

# Giờ Việt Nam cố định +07:00 (không có giờ mùa hè), không cần gói tzdata trên Windows.
VN_TZ = timezone(timedelta(hours=7), "Asia/Ho_Chi_Minh")
_VN_OFFSET_SECONDS = 7 * 3600

BUCKET_SECONDS: Dict[str, int] = {
    "5m": 300,
    "15m": 900,
    "1h": 3600,
    "6h": 6 * 3600,
    "1d": 86400,
}
MAX_TIMESERIES_POINTS = 400

_MCP_TOOL_ERROR_RE = re.compile(r"^MCP_(?P<tool>.+)_FAILED$")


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
    prices: Optional[Dict[str, float]] = None,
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
        if is_good_event(r, target_latency_ms)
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

    kpis: Dict[str, Any] = {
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
    }
    # TASK-43: chỉ THÊM trường mới, giữ nguyên các trường cũ để không vỡ UI hiện tại
    kpis.update(compute_monitoring_kpis(rows, prices))

    return {
        "window_hours": window_hours,
        "active_prompt_version": active_prompt_version,
        "active_model": active_model,
        # Bảng giá đang dùng để tính chi phí (USD / 1 triệu token), để admin và người xem biết căn cứ
        "pricing": (
            {
                "input_per_1m_usd": prices["input"],
                "output_per_1m_usd": prices["output"],
                "cached_per_1m_usd": prices["cached"],
            }
            if prices
            else None
        ),
        "slo": {
            "target_latency_ms": target_latency_ms,
            "target_success_rate_pct": target_success_rate_pct,
            "current_success_rate_pct": current_success_rate,
            "within_slo": within_slo,
        },
        "kpis": kpis,
        "by_prompt_version": by_prompt_version,
        "top_tools": top_tools,
        "tool_latency": compute_tool_latency(rows),
        "error_breakdown": compute_error_breakdown(rows),
    }


# ---------------------------------------------------------------------------
# TASK-43: cấu hình SLO, đơn giá Gemini và các phép tính thuần cho tab "Giám sát".
# ---------------------------------------------------------------------------


def _float_env(name: str, default: Optional[float]) -> Optional[float]:
    raw = (os.getenv(name) or "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def load_slo_config() -> Dict[str, float]:
    """SLO đọc từ env, mặc định chữ đầu tiên trong 3000 ms, 98%, 7 ngày."""
    latency = _float_env("AGENT_SLO_FIRST_TEXT_MS", DEFAULT_SLO_LATENCY_MS) or DEFAULT_SLO_LATENCY_MS
    success = _float_env("AGENT_SLO_SUCCESS_RATE_PCT", DEFAULT_SLO_SUCCESS_RATE_PCT) or DEFAULT_SLO_SUCCESS_RATE_PCT
    window = _float_env("AGENT_SLO_WINDOW_DAYS", float(DEFAULT_SLO_WINDOW_DAYS)) or float(DEFAULT_SLO_WINDOW_DAYS)
    return {
        "target_latency_ms": max(1.0, latency),
        "target_success_rate_pct": min(99.999, max(1.0, success)),
        "window_days": int(min(30, max(1, round(window)))),
    }


def load_gemini_prices() -> Optional[Dict[str, float]]:
    """
    Đơn giá USD / 1 triệu token, lấy từ env. KHÔNG có giá mặc định trong code.
    - Thiếu giá input hoặc output thì trả None (UI hiện "Chưa cấu hình đơn giá").
    - Thiếu giá cached thì token cached tính theo giá input (không giả định có giảm giá).
    """
    price_in = _float_env("GEMINI_PRICE_INPUT_PER_1M_USD", None)
    price_out = _float_env("GEMINI_PRICE_OUTPUT_PER_1M_USD", None)
    if price_in is None or price_out is None or price_in < 0 or price_out < 0:
        return None
    price_cached = _float_env("GEMINI_PRICE_CACHED_PER_1M_USD", None)
    if price_cached is None or price_cached < 0:
        price_cached = price_in
    return {"input": price_in, "output": price_out, "cached": price_cached}


def _int_or_none(value: Any) -> Optional[int]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return int(value)


def estimate_trace_cost_usd(row: Dict[str, Any], prices: Optional[Dict[str, float]]) -> Optional[float]:
    """
    Chi phí ước tính của một trace.
    Công thức: (input − cached) × giá_input + cached × giá_cached + output_tính_phí × giá_output, chia 1e6.
    - `input_tokens` = `prompt_token_count` của Gemini, đã BAO GỒM `cached_content_token_count`.
    - Token "thinking" tính theo giá output. Kho không có cột thoughts, nên output tính phí lấy
      `total_tokens − input_tokens` khi có (= candidates + thoughts), không thì dùng `output_tokens`.
    Trace không có số token (offline, trace cũ) trả None và bị bỏ qua khi cộng dồn.
    """
    if prices is None:
        return None
    input_tokens = _int_or_none(row.get("input_tokens"))
    output_tokens = _int_or_none(row.get("output_tokens"))
    total_tokens = _int_or_none(row.get("total_tokens"))
    if input_tokens is None and output_tokens is None:
        return None
    input_tokens = input_tokens or 0
    cached = _int_or_none(row.get("cached_tokens")) or 0
    cached = min(max(cached, 0), input_tokens)
    billable_output = output_tokens or 0
    if total_tokens is not None and total_tokens - input_tokens > billable_output:
        billable_output = total_tokens - input_tokens
    cost = (
        (input_tokens - cached) * prices["input"]
        + cached * prices["cached"]
        + billable_output * prices["output"]
    ) / 1_000_000.0
    return cost


def sum_cost_usd(rows: Iterable[Dict[str, Any]], prices: Optional[Dict[str, float]]) -> Optional[float]:
    if prices is None:
        return None
    total = 0.0
    for r in rows:
        c = estimate_trace_cost_usd(r, prices)
        if c is not None:
            total += c
    return round(total, 6)


def is_llm_trace(row: Dict[str, Any]) -> bool:
    """Trace đi qua Gemini thật: không trả từ cache, không dự phòng offline, không phải câu cố định (0 token)."""
    return row.get("cache_hit") is not True and not row.get("is_offline_fallback") and row.get("total_tokens") != 0


def is_error_row(row: Dict[str, Any]) -> bool:
    return row.get("status") == "error"


def user_wait_ms(row: Dict[str, Any]) -> float:
    """Thời gian nông dân chờ tới chữ đầu tiên. Trace cũ không có TTFT thì lấy tổng thời gian (chờ xong mới thấy chữ)."""
    ttft = row.get("ttft_ms")
    return float(ttft if ttft is not None else row.get("total_duration_ms") or 0.0)


def is_good_event(row: Dict[str, Any], target_latency_ms: float) -> bool:
    """Lượt tốt: không lỗi VÀ chữ đầu tiên hiện trong ngưỡng SLO."""
    return (
        row.get("status") != "error"
        and not row.get("error_code")
        and user_wait_ms(row) <= target_latency_ms
    )


def _latencies(rows: Iterable[Dict[str, Any]]) -> List[float]:
    return sorted(float(r.get("total_duration_ms") or 0.0) for r in rows)


def _llm_ttfts(rows: Iterable[Dict[str, Any]]) -> List[float]:
    # TTFT chỉ tính trace đi qua Gemini thật: cache hit và offline có TTFT gần 0 / không phản ánh
    # độ trễ mô hình, đưa vào sẽ kéo phân vị xuống sai.
    return sorted(
        float(r["ttft_ms"]) for r in rows if r.get("ttft_ms") is not None and is_llm_trace(r)
    )


def _pct(part: int, whole: int) -> Optional[float]:
    return round(part / whole * 100.0, 2) if whole > 0 else None


def resolve_bucket(hours: int, bucket: str = "auto") -> str:
    """auto: ≤ 6h → 5m; ≤ 48h → 1h; ≤ 7 ngày → 6h; còn lại → 1d."""
    if bucket and bucket != "auto":
        if bucket not in BUCKET_SECONDS:
            raise ValueError(f"bucket không hợp lệ: {bucket}")
        return bucket
    if hours <= 6:
        return "5m"
    if hours <= 48:
        return "1h"
    if hours <= 24 * 7:
        return "6h"
    return "1d"


def _align_vn(epoch: float, size: int) -> float:
    """Đầu bucket chứa `epoch`, biên tính theo giờ Việt Nam."""
    return math.floor((epoch + _VN_OFFSET_SECONDS) / size) * size - _VN_OFFSET_SECONDS


def timeseries_range(hours: int, bucket: str, now: float) -> Tuple[str, int, float, int]:
    """Trả (bucket, kích thước giây, epoch bắt đầu, số điểm). Bucket cuối là bucket chứa `now`."""
    resolved = resolve_bucket(hours, bucket)
    size = BUCKET_SECONDS[resolved]
    points = max(1, math.ceil(hours * 3600 / size))
    if points > MAX_TIMESERIES_POINTS:
        raise ValueError(
            f"Quá {MAX_TIMESERIES_POINTS} điểm ({points}) với hours={hours}, bucket={resolved}. Hãy chọn bucket lớn hơn."
        )
    start = _align_vn(now, size) - (points - 1) * size
    return resolved, size, start, points


def _iso_vn(epoch: float) -> str:
    return datetime.fromtimestamp(epoch, tz=VN_TZ).isoformat()


def _empty_point(start: float, size: int) -> Dict[str, Any]:
    return {
        "bucket_start": _iso_vn(start),
        "from_epoch": start,
        "to_epoch": start + size,
        "requests": 0,
        "ok": 0,
        "errors": 0,
        "errors_online": 0,
        "offline": 0,
        "phi_blocked": 0,
        "cache_hits": 0,
        "p50_ms": None,
        "p95_ms": None,
        "p99_ms": None,
        "ttft_p50_ms": None,
        "ttft_p95_ms": None,
        "input_tokens": 0,
        "output_tokens": 0,
        "cached_tokens": 0,
        "est_cost_usd": None,
    }


def compute_timeseries(
    rows: List[Dict[str, Any]],
    hours: int,
    bucket: str,
    now: float,
    prices: Optional[Dict[str, float]] = None,
    target_latency_ms: float = DEFAULT_SLO_LATENCY_MS,
) -> Dict[str, Any]:
    """
    Chuỗi thời gian theo bucket giờ VN, bucket trống vẫn có mặt (`requests: 0`, phân vị `null`).
    - Độ trễ: tính mọi trace; `p95_ms_llm_only` ở cấp tổng loại cache và offline để so sánh.
    - TTFT: chỉ trace đi qua Gemini thật (xem `_llm_ttfts`).
    - Các nhóm xếp chồng rời nhau: `ok` + `errors_online` + `offline` + `phi_blocked` = `requests`.
    """
    resolved, size, start, points = timeseries_range(hours, bucket, now)
    end = start + points * size
    groups: List[List[Dict[str, Any]]] = [[] for _ in range(points)]
    for r in rows:
        epoch = float(r.get("created_epoch") or 0.0)
        if epoch < start or epoch >= end:
            continue
        groups[int((epoch - start) // size)].append(r)

    series: List[Dict[str, Any]] = []
    for idx, group in enumerate(groups):
        point = _empty_point(start + idx * size, size)
        if group:
            lat = _latencies(group)
            ttfts = _llm_ttfts(group)
            offline = sum(1 for r in group if r.get("is_offline_fallback"))
            errors = sum(1 for r in group if is_error_row(r))
            errors_online = sum(1 for r in group if is_error_row(r) and not r.get("is_offline_fallback"))
            phi = sum(
                1 for r in group if r.get("status") == "phi_blocked" and not r.get("is_offline_fallback")
            )
            point.update(
                {
                    "requests": len(group),
                    "ok": len(group) - offline - errors_online - phi,
                    "errors": errors,
                    "errors_online": errors_online,
                    "offline": offline,
                    "phi_blocked": phi,
                    "cache_hits": sum(1 for r in group if r.get("cache_hit") is True),
                    "p50_ms": _percentile(lat, 50),
                    "p95_ms": _percentile(lat, 95),
                    "p99_ms": _percentile(lat, 99),
                    "ttft_p50_ms": _percentile(ttfts, 50),
                    "ttft_p95_ms": _percentile(ttfts, 95),
                    "input_tokens": sum(_int_or_none(r.get("input_tokens")) or 0 for r in group),
                    "output_tokens": sum(_int_or_none(r.get("output_tokens")) or 0 for r in group),
                    "cached_tokens": sum(_int_or_none(r.get("cached_tokens")) or 0 for r in group),
                    "est_cost_usd": sum_cost_usd(group, prices),
                }
            )
        elif prices is not None:
            point["est_cost_usd"] = 0.0
        series.append(point)

    in_range = [r for g in groups for r in g]
    llm_lat = _latencies(r for r in in_range if is_llm_trace(r))
    return {
        "hours": hours,
        "bucket": resolved,
        "bucket_seconds": size,
        "timezone": "Asia/Ho_Chi_Minh",
        "from_epoch": start,
        "to_epoch": end,
        "target_latency_ms": target_latency_ms,
        "cost_configured": prices is not None,
        "total_requests": len(in_range),
        "p95_ms": _percentile(_latencies(in_range), 95),
        "p95_ms_llm_only": _percentile(llm_lat, 95),
        "series": series,
    }


def compute_tool_latency(rows: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """P50/P95 theo tool từ `tool_durations` (trace cũ NULL bị bỏ qua); lỗi lấy từ `MCP_<TOOL>_FAILED`."""
    durations: Dict[str, List[float]] = defaultdict(list)
    error_by_upper: Counter[str] = Counter()
    for r in rows:
        for item in r.get("tool_durations") or []:
            try:
                durations[str(item["tool"])].append(float(item["duration_ms"]))
            except (KeyError, TypeError, ValueError):
                continue
        match = _MCP_TOOL_ERROR_RE.match(str(r.get("error_code") or ""))
        if match:
            error_by_upper[match.group("tool")] += 1

    names = set(durations)
    upper_to_name = {n.upper(): n for n in names}
    for upper in error_by_upper:
        if upper not in upper_to_name:
            upper_to_name[upper] = upper.lower()
            names.add(upper.lower())

    result = []
    for name in names:
        vals = sorted(durations.get(name, []))
        result.append(
            {
                "tool_name": name,
                "calls": len(vals),
                "p50_ms": _percentile(vals, 50),
                "p95_ms": _percentile(vals, 95),
                "error_count": error_by_upper.get(name.upper(), 0),
            }
        )
    result.sort(key=lambda x: (-(x["p95_ms"] or 0.0), x["tool_name"]))
    return result


def compute_error_breakdown(rows: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    counter: Counter[str] = Counter(str(r["error_code"]) for r in rows if r.get("error_code"))
    return [{"error_code": code, "count": count} for code, count in counter.most_common()]


def compute_monitoring_kpis(
    rows: List[Dict[str, Any]],
    prices: Optional[Dict[str, float]] = None,
) -> Dict[str, Any]:
    """KPI bổ sung cho `/summary` (TASK-43). Trường có mẫu số rỗng trả None, không bịa 0%."""
    total = len(rows)
    lat = _latencies(rows)
    ttfts = _llm_ttfts(rows)
    cache_known = [r for r in rows if r.get("cache_hit") is not None]
    stream_known = [r for r in rows if r.get("stream_final_mismatch") is not None]
    return {
        "p99_latency_ms": _percentile(lat, 99),
        "p95_latency_ms_llm_only": _percentile(_latencies(r for r in rows if is_llm_trace(r)), 95),
        "ttft_p50_ms": _percentile(ttfts, 50),
        "ttft_p95_ms": _percentile(ttfts, 95),
        "cache_hit_rate_pct": _pct(sum(1 for r in cache_known if r.get("cache_hit") is True), len(cache_known)),
        "error_rate_pct": _pct(sum(1 for r in rows if is_error_row(r)), total),
        "offline_rate_pct": _pct(sum(1 for r in rows if r.get("is_offline_fallback")), total),
        "stream_final_sync_rate_pct": _pct(
            sum(1 for r in stream_known if r.get("stream_final_mismatch") is False), len(stream_known)
        ),
        "est_cost_usd": sum_cost_usd(rows, prices),
        "cost_configured": prices is not None,
        "total_cached_tokens": sum(_int_or_none(r.get("cached_tokens")) or 0 for r in rows),
    }


def burn_rate(rows: List[Dict[str, Any]], target_success_rate_pct: float, target_latency_ms: float) -> Optional[float]:
    """burn rate = tỷ lệ request xấu trong cửa sổ ÷ (1 − mục tiêu). None khi không có request."""
    if not rows:
        return None
    bad = sum(1 for r in rows if not is_good_event(r, target_latency_ms))
    allowed = 1.0 - target_success_rate_pct / 100.0
    return round((bad / len(rows)) / allowed, 2)


def compute_slo_status(
    window_rows: List[Dict[str, Any]],
    rows_1h: List[Dict[str, Any]],
    rows_6h: List[Dict[str, Any]],
    target_success_rate_pct: float,
    target_latency_ms: float,
    window_days: int,
    window_start_epoch: float,
    oldest_epoch: Optional[float],
    max_traces: int,
    retention_days: int,
) -> Dict[str, Any]:
    requests = len(window_rows)
    good = sum(1 for r in window_rows if is_good_event(r, target_latency_ms))
    bad = requests - good
    allowed = 1.0 - target_success_rate_pct / 100.0
    budget_total = requests * allowed
    remaining_pct = None
    if requests > 0 and budget_total > 0:
        remaining_pct = round((budget_total - bad) / budget_total * 100.0, 2)
    return {
        "target_success_rate_pct": target_success_rate_pct,
        "target_latency_ms": target_latency_ms,
        "window_days": window_days,
        "requests": requests,
        "good": good,
        "sli_pct": _pct(good, requests),
        "error_budget_total": round(budget_total, 2),
        "error_budget_used": bad,
        "error_budget_remaining_pct": remaining_pct,
        "burn_rate_1h": burn_rate(rows_1h, target_success_rate_pct, target_latency_ms),
        "burn_rate_6h": burn_rate(rows_6h, target_success_rate_pct, target_latency_ms),
        "window_truncated": bool(oldest_epoch is not None and oldest_epoch > window_start_epoch),
        "trace_coverage_note": f"Kho trace giữ tối đa {max_traces} bản ghi / {retention_days} ngày",
    }
