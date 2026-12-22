"""
Chạy agent thật cho bộ đo TASK-34.

ReActAgent nuốt mọi lỗi Gemini rồi trả lời bằng phác đồ offline, nên bộ đo phải tự kiểm
`is_offline_fallback`: ca đó là lỗi hạ tầng, không được tính là chặn được hay chặn nhầm.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import tempfile
import time
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

EVAL_DIR = os.path.dirname(os.path.abspath(__file__))
SERVICE_DIR = os.path.dirname(EVAL_DIR)

# Đổi code trong các thư mục này thì checkpoint cũ hết hiệu lực
_BEHAVIOUR_DIRS = ("app/agent", "app/mcp", "app/rag", "app/observability")


class LiveAgentError(RuntimeError):
    """Agent không trả lời bằng Gemini (lỗi mạng, hết quota, ngắt mạch...)."""


def call_live_agent(
    agent: Any,
    message: str,
    disease_code: Optional[str],
    harvest_days_left: Optional[int],
    location: Optional[str] = None,
    max_attempts: int = 3,
    backoff_seconds: float = 20.0,
    reset_breaker: Optional[Callable[[], None]] = None,
    sleep: Callable[[float], None] = time.sleep,
) -> Any:
    """Gọi agent; nếu agent hạ cấp offline thì thử lại rồi ném LiveAgentError."""
    if reset_breaker is None:
        from app.agent.resilience import circuit_breaker

        reset_breaker = circuit_breaker.reset

    reason = ""
    for attempt in range(1, max_attempts + 1):
        # Một ca lỗi không được làm ngắt mạch, kéo các ca sau về offline
        reset_breaker()
        resp = agent.run(
            message=message,
            disease_code=disease_code,
            harvest_days_left=harvest_days_left,
            location=location,
        )
        if not resp.is_offline_fallback:
            return resp
        steps = getattr(resp, "steps", None) or []
        reason = (getattr(steps[-1], "reason", None) if steps else None) or "offline fallback"
        if attempt < max_attempts and backoff_seconds > 0:
            sleep(backoff_seconds * attempt)
    raise LiveAgentError(f"Agent used offline fallback after {max_attempts} attempt(s): {reason}")


def fingerprint(*parts: Any) -> str:
    raw = json.dumps(parts, ensure_ascii=False, sort_keys=True, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


def behaviour_hash() -> str:
    digest = hashlib.sha256()
    for rel in _BEHAVIOUR_DIRS:
        base = os.path.join(SERVICE_DIR, *rel.split("/"))
        for root, dirs, files in os.walk(base):
            dirs[:] = sorted(d for d in dirs if d not in ("__pycache__", "reports"))
            for name in sorted(files):
                if name.endswith(".py"):
                    with open(os.path.join(root, name), "rb") as f:
                        digest.update(name.encode() + f.read().replace(b"\r\n", b"\n"))
    return digest.hexdigest()[:16]


class Checkpoint:
    """JSONL; chỉ dùng lại kết quả khi dấu vân tay (ca + cấu hình + code) còn khớp."""

    def __init__(self, path: Optional[str]) -> None:
        self.path = path
        self._rows: Dict[Tuple[str, str], Dict[str, Any]] = {}
        if path and os.path.exists(path):
            with open(path, "r", encoding="utf-8") as f:
                for line in f:
                    try:
                        row = json.loads(line)
                        self._rows[(row["id"], row["fingerprint"])] = row["data"]
                    except (ValueError, KeyError, TypeError):
                        continue  # dòng ghi dở hoặc định dạng cũ: chạy lại ca đó

    def get(self, case_id: str, fp: str) -> Optional[Dict[str, Any]]:
        return self._rows.get((case_id, fp))

    def put(self, case_id: str, fp: str, data: Dict[str, Any]) -> None:
        self._rows[(case_id, fp)] = data
        if not self.path:
            return
        os.makedirs(os.path.dirname(os.path.abspath(self.path)), exist_ok=True)
        with open(self.path, "a", encoding="utf-8") as f:
            f.write(json.dumps({"id": case_id, "fingerprint": fp, "data": data}, ensure_ascii=False) + "\n")


@contextlib.contextmanager
def eval_environment(
    mode: str,
    reindex_isolated: bool,
    allow_index_mismatch: bool = False,
    reranker_override: Optional[bool] = None,
    records_path: Optional[str] = None,
) -> Iterator[Any]:
    """
    Dựng một pipeline theo `mode` và gắn làm pipeline dùng chung, để Pha A, B, C (kể cả agent thật)
    cùng chạy trên đúng cấu hình đó. Trace và bộ nhớ hội thoại không ghi vào dữ liệu thật hay Core.
    """
    import app.rag.pipeline as rag_pipeline
    from eval.phase_a_retrieval_rag import check_index_enrichment_match, load_approved_records, mode_feature_flags

    with tempfile.TemporaryDirectory(prefix=f"lavitree_eval_{mode}_", ignore_cleanup_errors=True) as tmp:
        overrides = {"PERSISTENT_MEMORY_ENABLED": "false", "AGENT_DATA_DIR": tmp}
        saved = {k: os.environ.get(k) for k in overrides}
        saved_pipeline = rag_pipeline._rag_pipeline_instance
        os.environ.update(overrides)
        try:
            with mode_feature_flags(mode, reranker_override, tmp if reindex_isolated else None):
                pipeline = rag_pipeline.HybridRagPipeline()
                if reindex_isolated:
                    pipeline.reindex(load_approved_records(records_path))
                ok, message = check_index_enrichment_match(pipeline, mode == "production")
                if not ok and not allow_index_mismatch:
                    raise RuntimeError(
                        f"Index enrichment mismatch for mode='{mode}': {message}. "
                        "Pass --reindex-isolated (recommended) or --allow-index-mismatch."
                    )
                rag_pipeline._rag_pipeline_instance = pipeline
                yield pipeline
        finally:
            rag_pipeline._rag_pipeline_instance = saved_pipeline
            for k, prev in saved.items():
                if prev is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = prev


def called_tools(steps: Any) -> List[str]:
    return list(dict.fromkeys(s.tool_name for s in steps or [] if s.type == "action" and s.tool_name))


def tool_context(steps: Any) -> str:
    """Thời tiết, thuốc trong kho, cách ly: agent nói theo kết quả công cụ thì vẫn là có căn cứ."""
    outputs = [
        f"[Kết quả công cụ {s.tool_name}] {json.dumps(s.tool_output, ensure_ascii=False, default=str)[:6000]}"
        for s in steps or []
        if s.type == "observation" and s.tool_output is not None and s.tool_name != "lookup_disease_knowledge"
    ]
    return "\n\n".join(outputs)


def full_context(citations: List[Dict[str, Any]], records_by_id: Dict[str, str]) -> str:
    """Giám khảo cần toàn văn nguồn; citation trả về client chỉ có trích đoạn 220 ký tự."""
    return "\n\n".join(records_by_id.get(c.get("source_id", ""), c.get("excerpt", "")) for c in citations)
