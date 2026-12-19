"""
Cảnh báo theo triệu chứng cho Agent (TASK-43, theo Day 13 "alert on symptoms" và Day 25 burn rate).

- Tính khi đọc (`GET /observability/alerts`), KHÔNG chạy nền, không gửi ra kênh ngoài.
- Chỉ cảnh báo theo điều người dùng cảm nhận được (chậm, lỗi, rơi về offline, đốt ngân sách lỗi),
  không cảnh báo theo CPU hay RAM.
- Cửa sổ ngắn có ngưỡng tối thiểu `min_requests` để tránh báo động giả khi lưu lượng thấp.

Bảng `ALERT_RULES` bên dưới là nơi duy nhất cần sửa khi đổi ngưỡng.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional

from app.observability.metrics import (
    _align_vn,
    _iso_vn,
    user_wait_ms,
    _percentile,
    burn_rate,
    is_error_row,
)

DEFAULT_RUNBOOK_BASE_URL = "https://github.com/duanhap/LAVITREE/blob/main/docs/runbooks/"
SINCE_STEP_SECONDS = 300  # "since" = bucket 5 phút đầu tiên vượt ngưỡng trong cửa sổ


@dataclass(frozen=True)
class AlertRule:
    name: str
    severity: str  # critical | warning | info
    metric: str  # p95_latency | error_rate | offline_rate | fast_burn | stream_final_mismatch_rate
    window_minutes: int
    min_requests: int
    threshold: Optional[float]  # None = lấy từ SLO (AGENT_SLO_FIRST_TEXT_MS)
    runbook: str
    traces_filter: str  # bộ lọc gợi ý cho trang danh sách trace
    description: str


ALERT_RULES: List[AlertRule] = [
    AlertRule(
        name="AgentHighLatencyP95",
        severity="warning",
        metric="p95_latency",
        window_minutes=15,
        min_requests=10,
        threshold=None,
        runbook="agent-high-latency.md",
        traces_filter="slow",
        description="P95 thời gian chờ chữ đầu tiên 15 phút > ngưỡng SLO (AGENT_SLO_FIRST_TEXT_MS)",
    ),
    AlertRule(
        name="AgentHighErrorRate",
        severity="critical",
        metric="error_rate",
        window_minutes=15,
        min_requests=10,
        threshold=2.0,
        runbook="agent-high-error-rate.md",
        traces_filter="error",
        description="Tỷ lệ status=error trong 15 phút > 2%",
    ),
    AlertRule(
        name="AgentHighOfflineFallback",
        severity="critical",
        metric="offline_rate",
        window_minutes=15,
        min_requests=10,
        threshold=20.0,
        runbook="agent-offline-fallback.md",
        traces_filter="offline",
        description="Tỷ lệ trả lời bằng chế độ dự phòng offline trong 15 phút > 20% (hết quota Gemini / 429, circuit mở)",
    ),
    AlertRule(
        name="AgentErrorBudgetFastBurn",
        severity="critical",
        metric="fast_burn",
        window_minutes=60,
        min_requests=10,
        threshold=14.4,  # kèm điều kiện burn_rate_6h > FAST_BURN_6H_THRESHOLD
        runbook="agent-error-budget-burn.md",
        traces_filter="all",
        description="burn_rate_1h > 14.4 VÀ burn_rate_6h > 6 (đốt ngân sách lỗi nhanh, Day 25)",
    ),
    AlertRule(
        name="AgentStreamFinalSyncHigh",
        severity="info",
        metric="stream_final_mismatch_rate",
        window_minutes=60,
        min_requests=10,
        threshold=50.0,
        runbook="agent-stream-final-sync.md",
        traces_filter="all",
        description="Tỷ lệ stream_final_mismatch = 1 trong 1 giờ > 50% (chỉ xét khi AGENT_REAL_STREAMING bật)",
    ),
]

FAST_BURN_6H_THRESHOLD = 6.0
_SEVERITY_ORDER = {"critical": 0, "warning": 1, "info": 2}


def _vn_num(value: float, digits: int = 1) -> str:
    return f"{value:.{digits}f}".replace(".", ",")


def _rate(rows: List[Dict[str, Any]], predicate: Callable[[Dict[str, Any]], bool]) -> Optional[float]:
    if not rows:
        return None
    return round(sum(1 for r in rows if predicate(r)) / len(rows) * 100.0, 2)


def _stream_known(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [r for r in rows if r.get("stream_final_mismatch") is not None]


def _metric_value(rule: AlertRule, rows: List[Dict[str, Any]], slo: Dict[str, float]) -> Optional[float]:
    if rule.metric == "p95_latency":
        return _percentile(sorted(user_wait_ms(r) for r in rows), 95)
    if rule.metric == "error_rate":
        return _rate(rows, is_error_row)
    if rule.metric == "offline_rate":
        return _rate(rows, lambda r: bool(r.get("is_offline_fallback")))
    if rule.metric == "fast_burn":
        return burn_rate(rows, slo["target_success_rate_pct"], slo["target_latency_ms"])
    if rule.metric == "stream_final_mismatch_rate":
        return _rate(_stream_known(rows), lambda r: r.get("stream_final_mismatch") is True)
    raise ValueError(f"metric không hỗ trợ: {rule.metric}")


def _summary(rule: AlertRule, rows: List[Dict[str, Any]], value: float, slo: Dict[str, float], extra: Dict[str, Any]) -> str:
    """Câu mô tả TRIỆU CHỨNG người dùng gặp, tiếng Việt."""
    if rule.metric == "p95_latency":
        target = slo["target_latency_ms"]
        slow_pct = _rate(rows, lambda r: user_wait_ms(r) > target) or 0.0
        return (
            f"{_vn_num(slow_pct, 0)}% nông dân chờ quá {_vn_num(target / 1000.0)} s mới thấy chữ đầu tiên "
            f"trong 15 phút qua (P95 {_vn_num(value / 1000.0)} s)"
        )
    if rule.metric == "error_rate":
        return f"{_vn_num(value)}% câu hỏi của nông dân bị lỗi trong 15 phút qua"
    if rule.metric == "offline_rate":
        return (
            f"{_vn_num(value, 0)}% câu trả lời là phác đồ dự phòng ngoại tuyến, không qua Gemini "
            f"(15 phút qua)"
        )
    if rule.metric == "fast_burn":
        return (
            f"Ngân sách lỗi {int(slo['window_days'])} ngày đang cạn nhanh gấp {_vn_num(value)} lần mức cho phép "
            f"(6 giờ: {_vn_num(extra.get('burn_rate_6h') or 0.0)} lần)"
        )
    return (
        f"{_vn_num(value, 0)}% câu trả lời stream bị thay bằng bản cuối khác, "
        f"người dùng thấy nội dung đổi sau khi đã đọc (1 giờ qua)"
    )


def _since(rule: AlertRule, rows: List[Dict[str, Any]], window_start: float, now: float, threshold: float, slo: Dict[str, float]) -> str:
    """Mốc 5 phút (giờ VN) của bucket đầu tiên trong cửa sổ có giá trị vượt ngưỡng; không có thì mốc đầu cửa sổ.

    Luôn trả mốc đã căn 5 phút (không trả `window_start` thô) để giá trị ổn định giữa các lần làm mới 60 giây.
    """
    step = SINCE_STEP_SECONDS
    first = _align_vn(window_start, step)
    cursor = first
    while cursor < now:
        sub = [r for r in rows if cursor <= float(r.get("created_epoch") or 0.0) < cursor + step]
        if sub:
            value = _metric_value(rule, sub, slo)
            if value is not None and value > threshold:
                return _iso_vn(cursor)
        cursor += step
    return _iso_vn(first)


def runbook_base_url() -> str:
    base = (os.getenv("AGENT_RUNBOOK_BASE_URL") or DEFAULT_RUNBOOK_BASE_URL).strip()
    return base if base.endswith("/") else base + "/"


def evaluate_alerts(
    rows_6h: List[Dict[str, Any]],
    now: float,
    slo: Dict[str, float],
    real_streaming_enabled: bool,
    rules: Optional[List[AlertRule]] = None,
) -> List[Dict[str, Any]]:
    """
    Trả danh sách cảnh báo ĐANG KÍCH HOẠT, sắp theo mức độ.
    `rows_6h` là trace 6 giờ gần nhất (đủ cho cửa sổ 15 phút, 1 giờ và burn rate 6 giờ).
    """
    active: List[Dict[str, Any]] = []
    base = runbook_base_url()
    burn_6h = burn_rate(rows_6h, slo["target_success_rate_pct"], slo["target_latency_ms"])

    for rule in rules or ALERT_RULES:
        if rule.metric == "stream_final_mismatch_rate" and not real_streaming_enabled:
            continue
        window_start = now - rule.window_minutes * 60
        rows = [r for r in rows_6h if float(r.get("created_epoch") or 0.0) >= window_start]
        counted = _stream_known(rows) if rule.metric == "stream_final_mismatch_rate" else rows
        if len(counted) < rule.min_requests:
            continue  # lưu lượng thấp: không đủ mẫu để kết luận, tránh báo động giả

        threshold = rule.threshold if rule.threshold is not None else slo["target_latency_ms"]
        value = _metric_value(rule, rows, slo)
        if value is None or value <= threshold:
            continue
        extra: Dict[str, Any] = {}
        if rule.metric == "fast_burn":
            if burn_6h is None or burn_6h <= FAST_BURN_6H_THRESHOLD:
                continue
            extra["burn_rate_6h"] = burn_6h

        traces_link = (
            f"/admin/traces?tab=traces&from_epoch={int(window_start)}&to_epoch={int(now) + 1}"
            f"&filter={rule.traces_filter}"
        )
        alert = {
            "name": rule.name,
            "severity": rule.severity,
            "summary": _summary(rule, rows, value, slo, extra),
            "description": rule.description,
            "value": value,
            "threshold": threshold,
            "window_minutes": rule.window_minutes,
            "requests": len(counted),
            "since": _since(rule, rows, window_start, now, threshold, slo),
            "runbook_url": base + rule.runbook,
            "traces_link": traces_link,
        }
        alert.update(extra)
        active.append(alert)

    active.sort(key=lambda a: (_SEVERITY_ORDER.get(a["severity"], 9), a["name"]))
    return active
