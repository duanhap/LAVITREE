"""
Dynamic feature flags & tuning knobs for the 4-layer Production RAG Pipeline (TASK-33).
All flags are evaluated dynamically from environment variables so automated tests and
TASK-34 A/B evaluations (`--mode baseline` vs `--mode production`) can toggle layers
cleanly without reloading modules.
"""

from __future__ import annotations

import os

DEFAULT_RERANKER_MODEL = "cross-encoder/mmarco-mMiniLMv2-L12-H384-v1"
DEFAULT_MIN_RERANK_SCORE = 0.20
DEFAULT_MAX_CHUNKS_PER_SOURCE = 2
DEFAULT_CANDIDATE_K = 12
DEFAULT_SOURCE_TIE_RATIO = 0.95


def _bool_env(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _int_env(name: str, default: int, minimum: int = 1) -> int:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return max(minimum, int(raw.strip()))
    except ValueError:
        return default


def _float_env(name: str, default: float) -> float:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return float(raw.strip())
    except ValueError:
        return default


def is_enrichment_enabled() -> bool:
    return _bool_env("RAG_ENRICHMENT_ENABLED", True)


def is_intent_boost_enabled() -> bool:
    return _bool_env("RAG_INTENT_BOOST_ENABLED", True)


def is_reranker_enabled() -> bool:
    return _bool_env("RAG_RERANKER_ENABLED", True)


def is_diversity_enabled() -> bool:
    return _bool_env("RAG_DIVERSITY_ENABLED", True)


def reranker_model_name() -> str:
    return (os.getenv("RAG_RERANKER_MODEL") or DEFAULT_RERANKER_MODEL).strip()


def min_rerank_score() -> float:
    return _float_env("RAG_MIN_RERANK_SCORE", DEFAULT_MIN_RERANK_SCORE)


def max_chunks_per_source() -> int:
    return _int_env("RAG_MAX_CHUNKS_PER_SOURCE", DEFAULT_MAX_CHUNKS_PER_SOURCE, minimum=1)


def source_tie_ratio() -> float:
    """Điểm từ mức này trở lên so với đoạn đứng đầu nhóm thì coi là khớp ngang nhau. Đặt 1 để tắt ưu tiên nguồn."""
    return _float_env("RAG_SOURCE_TIE_RATIO", DEFAULT_SOURCE_TIE_RATIO)


def retrieval_candidate_k() -> int:
    return _int_env("RAG_CANDIDATE_K", DEFAULT_CANDIDATE_K, minimum=4)
