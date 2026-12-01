"""
Layer 3: Cross-Encoder Reranking with Score Threshold (TASK-33, adapted from DAY18 Module 3).
- Uses `sentence_transformers.CrossEncoder` (avoiding FlagEmbedding/transformers >= 5.0 issue).
- Normalizes raw logits into [0.0, 1.0] via sigmoid so `RAG_MIN_RERANK_SCORE` is consistent
  across different Cross-Encoder checkpoints.
- Thread-safe lazy loading; degrades cleanly to RRF ordering if weights are absent offline.
"""

from __future__ import annotations

import logging
import math
import os
import threading
import time
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from app.rag.config import min_rerank_score, reranker_model_name
from app.rag.enrichment import build_rerank_passage
from app.rag.schema import RetrievalChunk

logger = logging.getLogger("rag.reranker")

ScorerFn = Callable[[Sequence[Tuple[str, str]]], Sequence[float]]


def _sigmoid(value: float) -> float:
    if value >= 0:
        z = math.exp(-min(value, 60.0))
        return 1.0 / (1.0 + z)
    z = math.exp(max(value, -60.0))
    return z / (1.0 + z)


def _normalize_score(raw: float) -> float:
    """Normalize raw Cross-Encoder logits into [0.0, 1.0] probability-like score."""
    return round(_sigmoid(float(raw)), 4)


class CrossEncoderReranker:
    """
    Lazy-loaded multilingual Cross-Encoder reranker with thread safety and safe offline fallback.
    Supports injecting a custom `scorer` function in unit tests to keep CI fast and deterministic.
    """

    def __init__(
        self,
        model_name: Optional[str] = None,
        scorer: Optional[ScorerFn] = None,
    ) -> None:
        self._explicit_model_name = model_name
        self._custom_scorer = scorer
        self._model: Any = None
        self._loaded_model_name: Optional[str] = None
        self._load_failed_for: Optional[str] = None
        self._lock = threading.Lock()

    @property
    def model_name(self) -> str:
        return self._explicit_model_name or reranker_model_name()

    def _get_scorer(self) -> Optional[ScorerFn]:
        if self._custom_scorer is not None:
            return self._custom_scorer

        target = self.model_name
        with self._lock:
            if self._model is not None and self._loaded_model_name == target:
                return self._predict_with_model
            if self._load_failed_for == target:
                return None

            local_only = (
                os.environ.get("TRANSFORMERS_OFFLINE") == "1"
                or os.environ.get("HF_HUB_OFFLINE") == "1"
            )
            try:
                from sentence_transformers import CrossEncoder

                logger.info(
                    "[Reranker] Loading CrossEncoder '%s' (local_files_only=%s)...",
                    target,
                    local_only,
                )
                try:
                    self._model = CrossEncoder(target, local_files_only=local_only)
                except TypeError:
                    self._model = CrossEncoder(target)
                self._loaded_model_name = target
                logger.info("[Reranker] Loaded CrossEncoder '%s' successfully.", target)
                return self._predict_with_model
            except Exception as exc:
                self._load_failed_for = target
                logger.warning(
                    "[Reranker] Unavailable for model '%s' (%s). Falling back to Hybrid RRF order.",
                    target,
                    exc,
                )
                return None

    def _predict_with_model(self, pairs: Sequence[Tuple[str, str]]) -> List[float]:
        with self._lock:
            raw_scores = self._model.predict(list(pairs))
        if not hasattr(raw_scores, "__iter__"):
            return [float(raw_scores)]
        return [float(s) for s in raw_scores]

    def rerank(
        self,
        query: str,
        chunks: List[RetrievalChunk],
        disease_code: Optional[str] = None,
        threshold: Optional[float] = None,
        enriched: Optional[bool] = None,
    ) -> Tuple[List[RetrievalChunk], Dict[str, Any]]:
        """
        Score `(query, passage)` pairs, sort descending, and apply score threshold.
        Returns `(filtered_chunks, rerank_meta)`.
        - Never mutates `chunk.text` (preserves verbatim citation text).
        - If `disease_code` is provided and all candidates fall below threshold, retains
          the highest-scoring chunk with `low_confidence_retrieval=True`.
        """
        if not chunks:
            return [], {
                "reranker_status": "skipped_empty",
                "reranker_model": self.model_name,
                "reranker_latency_ms": 0.0,
                "filtered_below_threshold": 0,
                "low_confidence_retrieval": False,
            }

        scorer = self._get_scorer()
        if scorer is None:
            return list(chunks), {
                "reranker_status": "fallback_unavailable",
                "reranker_model": self.model_name,
                "reranker_latency_ms": 0.0,
                "filtered_below_threshold": 0,
                "low_confidence_retrieval": False,
            }

        start = time.perf_counter()
        pairs = [(query, build_rerank_passage(chunk, enriched=enriched)) for chunk in chunks]
        raw_scores = scorer(pairs)
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)

        scored: List[RetrievalChunk] = []
        for chunk, raw in zip(chunks, raw_scores):
            norm = _normalize_score(float(raw))
            scored.append(chunk.model_copy(update={"rerank_score": norm}))

        scored.sort(key=lambda c: (c.rerank_score or 0.0, c.rrf_score), reverse=True)

        cutoff = min_rerank_score() if threshold is None else threshold
        above = [c for c in scored if (c.rerank_score or 0.0) >= cutoff]
        filtered_count = len(scored) - len(above)
        low_confidence = False

        if not above and disease_code and scored:
            # Known disease with valid approved records: keep top-1 with low-confidence flag
            above = [scored[0]]
            filtered_count = max(0, len(scored) - 1)
            low_confidence = True

        return above, {
            "reranker_status": "applied",
            "reranker_model": self.model_name,
            "reranker_latency_ms": elapsed_ms,
            "min_score_threshold": cutoff,
            "filtered_below_threshold": filtered_count,
            "low_confidence_retrieval": low_confidence,
        }
