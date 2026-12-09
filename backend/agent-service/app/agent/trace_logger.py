"""
Agent Trace Logger facade (TASK-08 + TASK-11 Observability & LLMOps).
- Maintains a fast rotating in-memory cache of the 100 latest traces.
- Persists every trace durably to SQLite WAL (`traces.db`) and structured JSONL
  (`agent_events.jsonl`) via `app.observability.trace_store`, with PII redaction.
- Continues exporting `trace_waterfall.json` for backward compatibility.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from collections import OrderedDict
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.observability.metrics import (
    compute_observability_summary,
    load_gemini_prices,
    load_slo_config,
)
from app.observability.pii import redact_payload, redact_pii
from app.observability.prompt_registry import DEFAULT_PROMPT_VERSION
from app.observability.trace_store import trace_store

logger = logging.getLogger("agent.trace")

MAX_TRACES_IN_MEMORY = 100
DEFAULT_WATERFALL_FILENAME = "trace_waterfall.json"
DEFAULT_EXPORT_DIR = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", ".."))


def clean_payload_for_client(data: Any, max_text_len: int = 300) -> Any:
    """
    Loại bỏ triệt để 'full_text' khỏi citations và kết quả công cụ (SSOT api-contracts.md Mục 4.1).
    Cắt bớt các chuỗi quá dài để tránh phình to payload SSE observation gửi về trình duyệt.
    """
    if isinstance(data, dict):
        cleaned = {}
        for k, v in data.items():
            if k == "full_text":
                continue
            cleaned[k] = clean_payload_for_client(v, max_text_len)
        return cleaned
    if isinstance(data, list):
        return [clean_payload_for_client(item, max_text_len) for item in data]
    if isinstance(data, str) and len(data) > max_text_len:
        return data[:max_text_len] + "..."
    return data


def _extract_tools_called(steps: List[Dict[str, Any]]) -> List[str]:
    seen = set()
    ordered: List[str] = []
    for step in steps:
        if step.get("type") == "action" and step.get("tool_name"):
            name = str(step["tool_name"])
            if name not in seen:
                seen.add(name)
                ordered.append(name)
    return ordered


def _extract_tool_durations(steps: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """TASK-43: thời gian từng lần gọi tool (bước `action` có `tool_name` và `duration_ms > 0`)."""
    durations: List[Dict[str, Any]] = []
    for step in steps:
        if step.get("type") != "action" or not step.get("tool_name"):
            continue
        duration = float(step.get("duration_ms") or 0.0)
        if duration > 0.0:
            durations.append({"tool": str(step["tool_name"]), "duration_ms": round(duration, 2)})
    return durations


class TraceLogger:
    """
    Module ghi nhận vết thực thi ReAct (Observability & XAI).
    - Lưu bền vững vào SQLite WAL + JSONL qua `trace_store` (sống sót sau restart).
    - Giữ bộ đệm nhanh 100 phiên gần nhất trong RAM.
    - Xuất tệp `trace_waterfall.json` phiên gần nhất.
    """

    def __init__(self, max_traces: int = MAX_TRACES_IN_MEMORY) -> None:
        self.max_traces = max_traces
        self._traces: OrderedDict[str, Dict[str, Any]] = OrderedDict()
        self._lock = threading.Lock()

    def log_trace(
        self,
        trace_id: str,
        query: str,
        total_duration_ms: float,
        steps: List[Dict[str, Any]],
        safety_audit: Optional[Dict[str, Any]] = None,
        total_tokens: Optional[int] = None,
        conversation_id: Optional[str] = None,
        prompt_version: str = DEFAULT_PROMPT_VERSION,
        model_name: Optional[str] = None,
        ttft_ms: Optional[float] = None,
        input_tokens: Optional[int] = None,
        output_tokens: Optional[int] = None,
        thoughts_tokens: Optional[int] = None,
        cached_tokens: Optional[int] = None,
        llm_turns: Optional[List[Dict[str, Any]]] = None,
        disease_code: Optional[str] = None,
        rag_diagnostics: Optional[List[Dict[str, Any]]] = None,
        guardrail_triggered: Optional[str] = None,
        is_offline_fallback: bool = False,
        stream_final_mismatch: Optional[bool] = None,
        error_code: Optional[str] = None,
        cache_hit: bool = False,
    ) -> Dict[str, Any]:
        """Ghi nhận một phiên thực thi hoàn chỉnh vào RAM, SQLite/JSONL và file waterfall."""
        now_epoch = time.time()
        now_iso = datetime.now(timezone.utc).isoformat()
        redacted_query = redact_pii(query or "")

        waterfall_steps: List[Dict[str, Any]] = []
        ssot_steps: List[Dict[str, Any]] = []
        thought_counter = 0
        for idx, s in enumerate(steps, start=1):
            s_type = s.get("type", "step")
            s_duration = round(float(s.get("duration_ms", 0.0)), 2)

            ssot_entry: Dict[str, Any] = {
                "step_order": idx,
                "type": s_type,
                "duration_ms": s_duration,
            }
            if s.get("thought"):
                ssot_entry["content"] = redact_pii(str(s["thought"]))
            elif s.get("content"):
                ssot_entry["content"] = redact_pii(str(s["content"]))

            if s.get("tool_name"):
                ssot_entry["tool_name"] = s["tool_name"]
            if s.get("tool_input") is not None:
                ssot_entry["tool_input"] = redact_payload(s["tool_input"])
            if s.get("tool_output") is not None:
                ssot_entry["tool_output"] = redact_payload(clean_payload_for_client(s["tool_output"]))
            if s.get("guardrail_name"):
                ssot_entry["guardrail_name"] = s["guardrail_name"]
            if s.get("status"):
                ssot_entry["status"] = s["status"]
            if s.get("reason"):
                ssot_entry["reason"] = redact_pii(str(s["reason"]))

            ssot_steps.append(ssot_entry)

            # Observation ghi nhận kết quả trả về của tool (duration đã đo ở pha Tool_<name>),
            # nên bỏ khỏi waterfall_steps khi duration_ms <= 0 để tránh thanh 0ms thừa hoặc đếm đúp.
            if s_type == "observation" and s_duration <= 0.0:
                continue

            phase_name = s.get("phase")
            if not phase_name:
                if s_type == "thought":
                    thought_counter += 1
                    phase_name = f"Thought_{thought_counter}"
                elif s_type == "action":
                    phase_name = f"Tool_{s.get('tool_name', 'unknown')}"
                elif s_type == "observation":
                    phase_name = f"Observe_{s.get('tool_name', 'tool')}"
                elif s_type == "guardrail_check":
                    phase_name = f"Guardrail_{s.get('guardrail_name', 'check')}"
                elif s_type == "final_answer":
                    phase_name = "Final_Answer"
                else:
                    phase_name = f"Phase_{idx}_{s_type}"

            waterfall_steps.append(
                {
                    "phase": phase_name,
                    "type": s_type,
                    "duration_ms": s_duration,
                }
            )

        tools_called = _extract_tools_called(ssot_steps)
        tool_durations = _extract_tool_durations(ssot_steps)
        safe_rag = redact_payload(clean_payload_for_client(rag_diagnostics or []))

        if error_code:
            status = "error"
        elif is_offline_fallback:
            status = "offline"
        elif guardrail_triggered:
            status = "phi_blocked"
        else:
            status = "ok"

        record: Dict[str, Any] = {
            "trace_id": trace_id,
            "conversation_id": conversation_id,
            "timestamp": now_iso,
            "created_epoch": now_epoch,
            "query": redacted_query,
            "disease_code": disease_code,
            "prompt_version": prompt_version or DEFAULT_PROMPT_VERSION,
            "model_name": model_name,
            "ttft_ms": round(float(ttft_ms), 2) if ttft_ms is not None else None,
            "total_duration_ms": round(float(total_duration_ms), 2),
            "input_tokens": input_tokens,
            "output_tokens": output_tokens,
            "thoughts_tokens": thoughts_tokens,
            "cached_tokens": cached_tokens,
            "total_tokens": total_tokens,
            "llm_turns": list(llm_turns) if llm_turns else [],
            "tools_called": tools_called,
            "tool_durations": tool_durations,
            "cache_hit": bool(cache_hit),
            "guardrail_triggered": guardrail_triggered,
            "is_offline_fallback": bool(is_offline_fallback),
            "stream_final_mismatch": stream_final_mismatch,
            "error_code": error_code,
            "status": status,
            "steps": ssot_steps,
            "waterfall_steps": waterfall_steps,
            "rag_diagnostics": safe_rag,
            "safety_audit": safety_audit
            or {
                "phi_violation_detected": bool(guardrail_triggered),
                "chemical_pesticides_blocked": [],
                "allowed_bio_medicines": [],
                "draft_recommendation_applied": True,
            },
        }

        with self._lock:
            if len(self._traces) >= self.max_traces:
                self._traces.popitem(last=False)
            self._traces[trace_id] = record

        try:
            trace_store.save_trace(record)
        except Exception as exc:
            logger.warning("[TraceLogger] Failed to persist trace '%s': %s", trace_id, exc)

        self.export_waterfall_json(record)
        return record

    def get_trace(self, trace_id: str) -> Optional[Dict[str, Any]]:
        """Lấy chi tiết vết thực thi (ưu tiên RAM, fallback sang SQLite bền vững)."""
        with self._lock:
            cached = self._traces.get(trace_id)
            if cached is not None:
                return cached
        try:
            return trace_store.get_trace(trace_id)
        except Exception as exc:
            logger.warning("[TraceLogger] Failed to read persisted trace '%s': %s", trace_id, exc)
            return None

    def get_all_traces(self) -> List[Dict[str, Any]]:
        """Lấy danh sách trace gần nhất (tương thích ngược)."""
        with self._lock:
            if self._traces:
                return list(self._traces.values())
        try:
            return trace_store.list_traces(page=1, page_size=self.max_traces).get("items", [])
        except Exception:
            return []

    def list_traces(
        self,
        page: int = 1,
        page_size: int = 20,
        filter_mode: str = "all",
        disease_code: Optional[str] = None,
        prompt_version: Optional[str] = None,
        search: Optional[str] = None,
        from_epoch: Optional[float] = None,
        to_epoch: Optional[float] = None,
        slow_threshold_ms: float = 4500.0,
    ) -> Dict[str, Any]:
        return trace_store.list_traces(
            page=page,
            page_size=page_size,
            filter_mode=filter_mode,
            disease_code=disease_code,
            prompt_version=prompt_version,
            search=search,
            from_epoch=from_epoch,
            to_epoch=to_epoch,
            slow_threshold_ms=slow_threshold_ms,
        )

    def get_summary(
        self,
        window_hours: int,
        active_prompt_version: str,
        active_model: str,
    ) -> Dict[str, Any]:
        rows = trace_store.get_metrics_rows(window_hours=window_hours)
        slo = load_slo_config()
        return compute_observability_summary(
            rows=rows,
            window_hours=window_hours,
            active_prompt_version=active_prompt_version,
            active_model=active_model,
            target_latency_ms=slo["target_latency_ms"],
            target_success_rate_pct=slo["target_success_rate_pct"],
            prices=load_gemini_prices(),
        )

    def export_waterfall_json(self, trace_record: Optional[Dict[str, Any]] = None) -> None:
        record = trace_record
        if not record:
            with self._lock:
                if not self._traces:
                    return
                record = list(self._traces.values())[-1]

        export_data = {
            "trace_id": record["trace_id"],
            "query": record["query"],
            "prompt_version": record.get("prompt_version"),
            "model_name": record.get("model_name"),
            "ttft_ms": record.get("ttft_ms"),
            "total_duration_ms": record["total_duration_ms"],
            "steps": record.get("waterfall_steps", []),
            "safety_audit": record.get("safety_audit", {}),
        }

        path = os.path.join(
            os.getenv("TRACE_EXPORT_DIR") or DEFAULT_EXPORT_DIR, DEFAULT_WATERFALL_FILENAME
        )
        try:
            with open(path, "w", encoding="utf-8") as f:
                json.dump(export_data, f, ensure_ascii=False, indent=2)
        except Exception as exc:
            logger.warning("[TraceLogger] Failed to export waterfall json to %s: %s", path, exc)

    def clear(self) -> None:
        with self._lock:
            self._traces.clear()
        try:
            trace_store.clear()
        except Exception as exc:
            logger.warning("[TraceLogger] Failed to clear persisted traces: %s", exc)


trace_logger = TraceLogger()
