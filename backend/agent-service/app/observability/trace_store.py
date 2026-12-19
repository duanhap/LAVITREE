"""
Persistent Trace Store (SQLite WAL + Rotating JSONL Structured Events) for TASK-11.
Stores traces under `<AGENT_DATA_DIR|RAG_DATA_DIR|app/data>/observability/` so Docker
volume `agent_data:/app/app/data` preserves traces across container restarts while
keeping observability isolated from ChromaDB / BM25 indexes and keeping agent DB user read-only.
"""

from __future__ import annotations

import json
import logging
import os
import sqlite3
import threading
import time
from logging.handlers import RotatingFileHandler
from typing import Any, Dict, List, Optional

from app.observability.pii import redact_payload, redact_pii

logger = logging.getLogger("agent.observability.store")

DEFAULT_MAX_STORED_TRACES = 5000
DEFAULT_TRACE_RETENTION_DAYS = 30
JSONL_MAX_BYTES = 10 * 1024 * 1024  # 10 MB per log file
JSONL_BACKUP_COUNT = 3
_PRUNE_EVERY_N_WRITES = 50

# TASK-43: cột bổ sung cho dashboard giám sát. DB cũ trong volume `agent_data` đã có bảng
# nên `CREATE TABLE IF NOT EXISTS` không tự thêm cột: `_upgrade_schema_locked` đọc
# `PRAGMA table_info` rồi `ALTER TABLE ... ADD COLUMN` cho cột còn thiếu. Trace cũ giữ NULL
# ở các cột này và mọi phép tính bỏ qua NULL (không coi là 0 hay false).
MONITORING_COLUMNS: Dict[str, str] = {
    "cache_hit": "INTEGER",
    "stream_final_mismatch": "INTEGER",
    "cached_tokens": "INTEGER",
    "tool_durations_json": "TEXT",
}


def observability_dir(base_dir: Optional[str] = None) -> str:
    """Resolve the persistent directory for traces.db and agent_events.jsonl."""
    root = (
        base_dir
        or os.getenv("AGENT_DATA_DIR")
        or os.getenv("RAG_DATA_DIR")
        or os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "data"))
    )
    return os.path.join(root, "observability")


def _int_env(name: str, default: int, minimum: int = 1) -> int:
    raw = os.getenv(name)
    if not raw:
        return default
    try:
        return max(minimum, int(raw))
    except ValueError:
        return default


def _optional_flag(value: Any) -> Optional[int]:
    if value is None:
        return None
    return 1 if bool(value) else 0


def _row_flag(row: sqlite3.Row, column: str) -> Optional[bool]:
    value = row[column]
    return None if value is None else bool(value)


def _row_json(row: sqlite3.Row, column: str) -> Optional[Any]:
    raw = row[column]
    if raw is None:
        return None
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return None


class TraceStore:
    """
    Thread-safe persistent store for Agent traces and structured JSONL observability events.
    - SQLite in WAL mode for concurrent reads from Admin Dashboard during active SSE chats.
    - Automatic retention pruning by age (`TRACE_RETENTION_DAYS`) and row cap (`MAX_STORED_TRACES`).
    - All stored text passes through PII redaction; never stores raw user_id or full_text.
    """

    def __init__(
        self,
        base_dir: Optional[str] = None,
        max_traces: Optional[int] = None,
        retention_days: Optional[int] = None,
    ) -> None:
        self._explicit_base_dir = base_dir
        self._explicit_max_traces = max_traces
        self._explicit_retention_days = retention_days
        self._lock = threading.Lock()
        self._initialized_path: Optional[str] = None
        self._write_count = 0
        self._jsonl_handler: Optional[RotatingFileHandler] = None
        self._jsonl_path: Optional[str] = None

    @property
    def max_traces(self) -> int:
        if self._explicit_max_traces is not None:
            return self._explicit_max_traces
        return _int_env("MAX_STORED_TRACES", DEFAULT_MAX_STORED_TRACES, minimum=10)

    @property
    def retention_days(self) -> int:
        if self._explicit_retention_days is not None:
            return self._explicit_retention_days
        return _int_env("TRACE_RETENTION_DAYS", DEFAULT_TRACE_RETENTION_DAYS, minimum=1)

    def _db_path(self) -> str:
        return os.path.join(observability_dir(self._explicit_base_dir), "traces.db")

    def _events_path(self) -> str:
        return os.path.join(observability_dir(self._explicit_base_dir), "agent_events.jsonl")

    def _connect(self, db_path: str) -> sqlite3.Connection:
        conn = sqlite3.connect(db_path, timeout=5.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA busy_timeout=5000;")
        return conn

    def _ensure_initialized_locked(self) -> str:
        db_path = self._db_path()
        if self._initialized_path == db_path and os.path.exists(db_path):
            return db_path

        os.makedirs(os.path.dirname(db_path), exist_ok=True)
        with self._connect(db_path) as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS agent_traces (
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
                    payload_json TEXT NOT NULL,
                    cache_hit INTEGER,
                    stream_final_mismatch INTEGER,
                    cached_tokens INTEGER,
                    tool_durations_json TEXT
                )
                """
            )
            self._upgrade_schema_locked(conn)
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_traces_epoch ON agent_traces(created_epoch DESC)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_traces_status ON agent_traces(status)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_traces_prompt ON agent_traces(prompt_version)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_traces_disease ON agent_traces(disease_code)"
            )
            self._prune_locked(conn)
            conn.commit()

        self._initialized_path = db_path
        return db_path

    @staticmethod
    def _upgrade_schema_locked(conn: sqlite3.Connection) -> List[str]:
        """Thêm cột TASK-43 còn thiếu vào bảng cũ, không đụng dữ liệu đang có."""
        existing = {row["name"] for row in conn.execute("PRAGMA table_info(agent_traces)").fetchall()}
        added: List[str] = []
        for column, sql_type in MONITORING_COLUMNS.items():
            if column not in existing:
                conn.execute(f"ALTER TABLE agent_traces ADD COLUMN {column} {sql_type}")
                added.append(column)
        if added:
            logger.info("[TraceStore] Upgraded agent_traces schema, added columns: %s", ", ".join(added))
        return added

    def _ensure_jsonl_handler_locked(self) -> RotatingFileHandler:
        events_path = self._events_path()
        if self._jsonl_handler is not None and self._jsonl_path == events_path:
            return self._jsonl_handler

        if self._jsonl_handler is not None:
            try:
                self._jsonl_handler.close()
            except Exception:
                pass

        os.makedirs(os.path.dirname(events_path), exist_ok=True)
        handler = RotatingFileHandler(
            events_path,
            maxBytes=JSONL_MAX_BYTES,
            backupCount=JSONL_BACKUP_COUNT,
            encoding="utf-8",
        )
        handler.setFormatter(logging.Formatter("%(message)s"))
        self._jsonl_handler = handler
        self._jsonl_path = events_path
        return handler

    def _prune_locked(self, conn: sqlite3.Connection) -> None:
        cutoff = time.time() - (self.retention_days * 86400)
        conn.execute("DELETE FROM agent_traces WHERE created_epoch < ?", (cutoff,))
        conn.execute(
            """
            DELETE FROM agent_traces
            WHERE trace_id NOT IN (
                SELECT trace_id FROM agent_traces
                ORDER BY created_epoch DESC
                LIMIT ?
            )
            """,
            (self.max_traces,),
        )

    def save_trace(self, record: Dict[str, Any]) -> None:
        """Persist a single trace record to SQLite and append a structured JSONL event."""
        created_epoch = float(record.get("created_epoch") or time.time())
        redacted_query = redact_pii(str(record.get("query") or ""))
        tools_called = list(record.get("tools_called") or [])
        is_offline = 1 if record.get("is_offline_fallback") else 0
        guardrail_triggered = record.get("guardrail_triggered")
        error_code = record.get("error_code")
        cache_hit = _optional_flag(record.get("cache_hit"))
        stream_final_mismatch = _optional_flag(record.get("stream_final_mismatch"))
        cached_tokens = record.get("cached_tokens")
        if not isinstance(cached_tokens, int) or isinstance(cached_tokens, bool):
            cached_tokens = None
        tool_durations = record.get("tool_durations")
        tool_durations_json = (
            json.dumps(list(tool_durations), ensure_ascii=False) if tool_durations is not None else None
        )

        status = record.get("status")
        if not status:
            if error_code:
                status = "error"
            elif is_offline:
                status = "offline"
            elif guardrail_triggered:
                status = "phi_blocked"
            else:
                status = "ok"

        detail_payload = redact_payload(
            {
                "steps": record.get("steps") or [],
                "waterfall_steps": record.get("waterfall_steps") or [],
                "rag_diagnostics": record.get("rag_diagnostics") or [],
                "safety_audit": record.get("safety_audit") or {},
                "thoughts_tokens": record.get("thoughts_tokens"),
                "cached_tokens": record.get("cached_tokens"),
                "llm_turns": record.get("llm_turns") or [],
                "stream_final_mismatch": record.get("stream_final_mismatch"),
            }
        )

        with self._lock:
            db_path = self._ensure_initialized_locked()
            with self._connect(db_path) as conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO agent_traces (
                        trace_id, conversation_id, timestamp, created_epoch,
                        query_redacted, disease_code, prompt_version, model_name,
                        ttft_ms, total_duration_ms, input_tokens, output_tokens, total_tokens,
                        tools_called_json, guardrail_triggered, is_offline_fallback,
                        error_code, status, payload_json,
                        cache_hit, stream_final_mismatch, cached_tokens, tool_durations_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(record["trace_id"]),
                        record.get("conversation_id"),
                        str(record["timestamp"]),
                        created_epoch,
                        redacted_query,
                        record.get("disease_code"),
                        str(record.get("prompt_version") or "v1.0"),
                        record.get("model_name"),
                        record.get("ttft_ms"),
                        float(record.get("total_duration_ms") or 0.0),
                        record.get("input_tokens"),
                        record.get("output_tokens"),
                        record.get("total_tokens"),
                        json.dumps(tools_called, ensure_ascii=False),
                        guardrail_triggered,
                        is_offline,
                        error_code,
                        status,
                        json.dumps(detail_payload, ensure_ascii=False),
                        cache_hit,
                        stream_final_mismatch,
                        cached_tokens,
                        tool_durations_json,
                    ),
                )
                self._write_count += 1
                if self._write_count % _PRUNE_EVERY_N_WRITES == 0:
                    self._prune_locked(conn)
                conn.commit()

            # Structured JSONL log line (compact, schema-consistent, PII-redacted)
            event_line = {
                "event": "agent_trace_recorded",
                "timestamp": str(record["timestamp"]),
                "trace_id": str(record["trace_id"]),
                "conversation_id": record.get("conversation_id"),
                "query_preview": redacted_query[:160],
                "disease_code": record.get("disease_code"),
                "prompt_version": str(record.get("prompt_version") or "v1.0"),
                "model_name": record.get("model_name"),
                "ttft_ms": record.get("ttft_ms"),
                "total_duration_ms": round(float(record.get("total_duration_ms") or 0.0), 2),
                "input_tokens": record.get("input_tokens"),
                "output_tokens": record.get("output_tokens"),
                "total_tokens": record.get("total_tokens"),
                "tools_called": tools_called,
                "guardrail_triggered": guardrail_triggered,
                "is_offline_fallback": bool(is_offline),
                "error_code": error_code,
                "status": status,
            }
            try:
                handler = self._ensure_jsonl_handler_locked()
                log_record = logging.LogRecord(
                    name="agent.events",
                    level=logging.INFO,
                    pathname="",
                    lineno=0,
                    msg=json.dumps(event_line, ensure_ascii=False),
                    args=(),
                    exc_info=None,
                )
                handler.emit(log_record)
            except Exception as exc:
                logger.warning("[TraceStore] Failed to emit JSONL event: %s", exc)

    def _row_to_detail(self, row: sqlite3.Row) -> Dict[str, Any]:
        payload = json.loads(row["payload_json"]) if row["payload_json"] else {}
        tools = json.loads(row["tools_called_json"]) if row["tools_called_json"] else []
        return {
            "trace_id": row["trace_id"],
            "conversation_id": row["conversation_id"],
            "timestamp": row["timestamp"],
            "query": row["query_redacted"],
            "disease_code": row["disease_code"],
            "prompt_version": row["prompt_version"],
            "model_name": row["model_name"],
            "ttft_ms": row["ttft_ms"],
            "total_duration_ms": row["total_duration_ms"],
            "input_tokens": row["input_tokens"],
            "output_tokens": row["output_tokens"],
            "thoughts_tokens": payload.get("thoughts_tokens"),
            "cached_tokens": payload.get("cached_tokens"),
            "total_tokens": row["total_tokens"],
            "llm_turns": payload.get("llm_turns", []),
            "tools_called": tools,
            "guardrail_triggered": row["guardrail_triggered"],
            "is_offline_fallback": bool(row["is_offline_fallback"]),
            "cache_hit": _row_flag(row, "cache_hit"),
            "tool_durations": _row_json(row, "tool_durations_json"),
            "stream_final_mismatch": payload.get("stream_final_mismatch"),
            "error_code": row["error_code"],
            "status": row["status"],
            "steps": payload.get("steps", []),
            "waterfall_steps": payload.get("waterfall_steps", []),
            "rag_diagnostics": payload.get("rag_diagnostics", []),
            "safety_audit": payload.get("safety_audit", {}),
        }

    def _row_to_summary(self, row: sqlite3.Row) -> Dict[str, Any]:
        tools = json.loads(row["tools_called_json"]) if row["tools_called_json"] else []
        query = row["query_redacted"] or ""
        return {
            "trace_id": row["trace_id"],
            "conversation_id": row["conversation_id"],
            "timestamp": row["timestamp"],
            "query_preview": query[:140] + ("..." if len(query) > 140 else ""),
            "disease_code": row["disease_code"],
            "prompt_version": row["prompt_version"],
            "model_name": row["model_name"],
            "ttft_ms": row["ttft_ms"],
            "total_duration_ms": row["total_duration_ms"],
            "input_tokens": row["input_tokens"],
            "output_tokens": row["output_tokens"],
            "total_tokens": row["total_tokens"],
            "tools_called": tools,
            "guardrail_triggered": row["guardrail_triggered"],
            "is_offline_fallback": bool(row["is_offline_fallback"]),
            "cache_hit": _row_flag(row, "cache_hit"),
            "error_code": row["error_code"],
            "status": row["status"],
        }

    def get_trace(self, trace_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            db_path = self._ensure_initialized_locked()
            with self._connect(db_path) as conn:
                row = conn.execute(
                    "SELECT * FROM agent_traces WHERE trace_id = ?", (trace_id,)
                ).fetchone()
                return self._row_to_detail(row) if row else None

    def list_traces(
        self,
        page: int = 1,
        page_size: int = 20,
        filter_mode: str = "all",
        disease_code: Optional[str] = None,
        prompt_version: Optional[str] = None,
        search: Optional[str] = None,
        slow_threshold_ms: float = 3000.0,
        from_epoch: Optional[float] = None,
        to_epoch: Optional[float] = None,
    ) -> Dict[str, Any]:
        safe_page = max(1, page)
        safe_page_size = max(1, min(100, page_size))
        offset = (safe_page - 1) * safe_page_size

        clauses: List[str] = []
        params: List[Any] = []

        mode = (filter_mode or "all").lower()
        if mode == "phi":
            clauses.append("guardrail_triggered IS NOT NULL AND guardrail_triggered != ''")
        elif mode == "offline":
            clauses.append("is_offline_fallback = 1")
        elif mode == "error":
            clauses.append("(status = 'error' OR (error_code IS NOT NULL AND error_code != ''))")
        elif mode == "slow":
            # Cùng cách đo với SLO (metrics.user_wait_ms): chờ tới chữ đầu tiên
            clauses.append("COALESCE(ttft_ms, total_duration_ms) > ?")
            params.append(slow_threshold_ms)

        if disease_code and disease_code.strip():
            clauses.append("disease_code = ?")
            params.append(disease_code.strip())

        if prompt_version and prompt_version.strip():
            clauses.append("prompt_version = ?")
            params.append(prompt_version.strip())

        if search and search.strip():
            like = f"%{search.strip()}%"
            clauses.append("(trace_id LIKE ? OR query_redacted LIKE ? OR disease_code LIKE ?)")
            params.extend([like, like, like])

        # TASK-43: khung giờ [from_epoch, to_epoch) để đi sâu từ một bucket biểu đồ
        if from_epoch is not None:
            clauses.append("created_epoch >= ?")
            params.append(float(from_epoch))
        if to_epoch is not None:
            clauses.append("created_epoch < ?")
            params.append(float(to_epoch))

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

        with self._lock:
            db_path = self._ensure_initialized_locked()
            with self._connect(db_path) as conn:
                total_row = conn.execute(
                    f"SELECT COUNT(*) AS cnt FROM agent_traces {where_sql}", params
                ).fetchone()
                total = int(total_row["cnt"]) if total_row else 0

                rows = conn.execute(
                    f"""
                    SELECT trace_id, conversation_id, timestamp, query_redacted,
                           disease_code, prompt_version, model_name, ttft_ms,
                           total_duration_ms, input_tokens, output_tokens, total_tokens,
                           tools_called_json, guardrail_triggered, is_offline_fallback,
                           error_code, status, cache_hit
                    FROM agent_traces
                    {where_sql}
                    ORDER BY created_epoch DESC
                    LIMIT ? OFFSET ?
                    """,
                    [*params, safe_page_size, offset],
                ).fetchall()

        return {
            "total": total,
            "page": safe_page,
            "page_size": safe_page_size,
            "items": [self._row_to_summary(r) for r in rows],
        }

    def get_metrics_rows(
        self,
        window_hours: int = 24,
        from_epoch: Optional[float] = None,
        to_epoch: Optional[float] = None,
    ) -> List[Dict[str, Any]]:
        """Hàng phục vụ tính chỉ số. Mặc định lấy `window_hours` gần nhất; có thể truyền khung giờ cụ thể."""
        cutoff = from_epoch if from_epoch is not None else time.time() - (max(1, window_hours) * 3600)
        clauses = ["created_epoch >= ?"]
        params: List[Any] = [float(cutoff)]
        if to_epoch is not None:
            clauses.append("created_epoch < ?")
            params.append(float(to_epoch))
        with self._lock:
            db_path = self._ensure_initialized_locked()
            with self._connect(db_path) as conn:
                rows = conn.execute(
                    f"""
                    SELECT created_epoch, prompt_version, model_name, ttft_ms, total_duration_ms,
                           input_tokens, output_tokens, total_tokens,
                           tools_called_json, guardrail_triggered, is_offline_fallback,
                           error_code, status, cache_hit, stream_final_mismatch,
                           cached_tokens, tool_durations_json
                    FROM agent_traces
                    WHERE {' AND '.join(clauses)}
                    ORDER BY created_epoch DESC
                    """,
                    params,
                ).fetchall()
        result: List[Dict[str, Any]] = []
        for r in rows:
            tools = json.loads(r["tools_called_json"]) if r["tools_called_json"] else []
            result.append(
                {
                    "created_epoch": float(r["created_epoch"]),
                    "prompt_version": r["prompt_version"],
                    "model_name": r["model_name"],
                    "ttft_ms": r["ttft_ms"],
                    "total_duration_ms": float(r["total_duration_ms"] or 0.0),
                    "input_tokens": r["input_tokens"],
                    "output_tokens": r["output_tokens"],
                    "total_tokens": r["total_tokens"],
                    "tools_called": tools,
                    "guardrail_triggered": r["guardrail_triggered"],
                    "is_offline_fallback": bool(r["is_offline_fallback"]),
                    "error_code": r["error_code"],
                    "status": r["status"],
                    # NULL ở trace cũ (trước TASK-43) giữ nguyên None, không ép về 0/False
                    "cache_hit": _row_flag(r, "cache_hit"),
                    "stream_final_mismatch": _row_flag(r, "stream_final_mismatch"),
                    "cached_tokens": r["cached_tokens"],
                    "tool_durations": _row_json(r, "tool_durations_json"),
                }
            )
        return result

    def oldest_epoch(self) -> Optional[float]:
        """Thời điểm trace cũ nhất còn trong kho (None nếu kho rỗng), dùng cho cờ `window_truncated`."""
        with self._lock:
            db_path = self._ensure_initialized_locked()
            with self._connect(db_path) as conn:
                row = conn.execute("SELECT MIN(created_epoch) AS oldest FROM agent_traces").fetchone()
        if not row or row["oldest"] is None:
            return None
        return float(row["oldest"])

    def clear(self) -> None:
        """Delete all stored traces (used by automated tests)."""
        with self._lock:
            db_path = self._ensure_initialized_locked()
            with self._connect(db_path) as conn:
                conn.execute("DELETE FROM agent_traces")
                conn.commit()

    def prune_now(self) -> None:
        """Force immediate retention & max-row pruning (useful for maintenance/tests)."""
        with self._lock:
            db_path = self._ensure_initialized_locked()
            with self._connect(db_path) as conn:
                self._prune_locked(conn)
                conn.commit()


trace_store = TraceStore()
