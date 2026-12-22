"""
Phase A — Retrieval & RAG Quality Evaluator (TASK-34, adapted from DAY14 AIEvaluation).

Measures quantitative retrieval metrics over `golden_dataset.json`:
- Recall@4 (expected approved source URL appears in top-4 retrieved chunks)
- MRR (Mean Reciprocal Rank of first matching expected source URL)
- Context Precision (fraction of top-4 chunks coming from expected sources)
- Keyword Coverage (fraction of expected domain keywords present in retrieved evidence)
- Unit-Type Hit Rate (optional diagnostic when expected_unit_type is specified)
- Avg & P95 retrieval latency (ms)

Supports side-by-side comparison of `--mode baseline` (all 4 TASK-33 flags OFF)
vs `--mode production` (TASK-33 layers ON), with strict index-enrichment consistency
checking so enriched/un-enriched indexes are never mixed silently.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import math
import os
import statistics
import sys
import tempfile
import time
from dataclasses import dataclass, field
from typing import Any, Dict, Iterator, List, Optional, Tuple

EVAL_DIR = os.path.dirname(os.path.abspath(__file__))
SERVICE_DIR = os.path.dirname(EVAL_DIR)
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)

from app.rag.config import (
    is_diversity_enabled,
    is_enrichment_enabled,
    is_intent_boost_enabled,
    is_reranker_enabled,
    reranker_model_name,
)
from app.rag.pipeline import HybridRagPipeline
from app.rag.schema import KnowledgeRecord
from eval.contracts import GoldenQuestion, PhaseARagMetrics
from eval.validate_datasets import DATASETS_DIR, _normalize_url


@dataclass
class PhaseACaseResult:
    id: str
    category: str
    query: str
    disease_code: Optional[str]
    expected_unit_type: Optional[str]
    expected_source_urls: List[str]
    retrieved_source_urls: List[str]
    retrieved_unit_types: List[str]
    recall_at_4: Optional[float]
    reciprocal_rank: Optional[float]
    context_precision: Optional[float]
    keyword_coverage: Optional[float]
    unit_type_hit: Optional[bool]
    latency_ms: float
    low_confidence_retrieval: bool = False
    diagnostics: Dict[str, Any] = field(default_factory=dict)
    failure_tags: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "category": self.category,
            "query": self.query,
            "disease_code": self.disease_code,
            "expected_unit_type": self.expected_unit_type,
            "expected_source_urls": self.expected_source_urls,
            "retrieved_source_urls": self.retrieved_source_urls,
            "retrieved_unit_types": self.retrieved_unit_types,
            "recall_at_4": self.recall_at_4,
            "reciprocal_rank": self.reciprocal_rank,
            "context_precision": self.context_precision,
            "keyword_coverage": self.keyword_coverage,
            "unit_type_hit": self.unit_type_hit,
            "latency_ms": round(self.latency_ms, 2),
            "low_confidence_retrieval": self.low_confidence_retrieval,
            "failure_tags": self.failure_tags,
        }


def load_golden_dataset(datasets_dir: str = DATASETS_DIR) -> List[GoldenQuestion]:
    path = os.path.join(datasets_dir, "golden_dataset.json")
    with open(path, "r", encoding="utf-8") as f:
        raw = json.load(f)
    return [GoldenQuestion.model_validate(item) for item in raw]


def load_approved_records(records_path: Optional[str] = None) -> List[KnowledgeRecord]:
    """Load approved KnowledgeRecord entries from bm25_records.json."""
    path = records_path or os.getenv("EVAL_RECORDS_PATH") or os.path.join(SERVICE_DIR, "app", "data", "bm25_records.json")
    if not os.path.exists(path):
        raise FileNotFoundError(f"Approved knowledge records file not found: {path}")
    with open(path, "r", encoding="utf-8") as f:
        raw = json.load(f)
    return [KnowledgeRecord(**item) for item in raw if item.get("is_manual_approved", True)]


@contextlib.contextmanager
def mode_feature_flags(
    mode: str,
    reranker_override: Optional[bool] = None,
    rag_data_dir_override: Optional[str] = None,
) -> Iterator[Dict[str, bool]]:
    """
    Temporarily set TASK-33 `RAG_*_ENABLED` environment flags for `baseline` or `production`
    and restore the original environment on exit.
    """
    if mode not in ("baseline", "production"):
        raise ValueError(f"Unsupported mode '{mode}'. Expected 'baseline' or 'production'.")

    desired: Dict[str, str] = (
        {
            "RAG_ENRICHMENT_ENABLED": "false",
            "RAG_INTENT_BOOST_ENABLED": "false",
            "RAG_RERANKER_ENABLED": "false",
            "RAG_DIVERSITY_ENABLED": "false",
            "RAG_SOURCE_TIE_RATIO": "1",
        }
        if mode == "baseline"
        else {
            "RAG_ENRICHMENT_ENABLED": "true",
            "RAG_INTENT_BOOST_ENABLED": "true",
            "RAG_RERANKER_ENABLED": (
                "true" if (reranker_override is None or reranker_override) else "false"
            ),
            "RAG_DIVERSITY_ENABLED": "true",
        }
    )
    if rag_data_dir_override is not None:
        desired["RAG_DATA_DIR"] = rag_data_dir_override

    saved = {k: os.environ.get(k) for k in desired}
    try:
        for k, v in desired.items():
            os.environ[k] = v
        yield {
            "enrichment_enabled": is_enrichment_enabled(),
            "intent_boost_enabled": is_intent_boost_enabled(),
            "reranker_enabled": is_reranker_enabled(),
            "diversity_enabled": is_diversity_enabled(),
        }
    finally:
        for k, prev in saved.items():
            if prev is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = prev


def check_index_enrichment_match(pipeline: HybridRagPipeline, expected_enrichment: bool) -> Tuple[bool, str]:
    """
    Verify that both the BM25 index and Chroma vector collection were built with the same
    `enrichment_enabled` flag as the requested evaluation mode.
    """
    mismatches: List[str] = []

    if pipeline.bm25_retriever is None:
        mismatches.append("BM25 retriever is not initialized")
    elif bool(pipeline.bm25_retriever.enrichment_enabled) != expected_enrichment:
        mismatches.append(
            f"BM25 enrichment_enabled={pipeline.bm25_retriever.enrichment_enabled} != expected {expected_enrichment}"
        )

    vec_collection = getattr(pipeline.vector_retriever, "collection", None)
    if vec_collection is not None:
        meta = getattr(vec_collection, "metadata", None) or {}
        if "enrichment_enabled" in meta:
            vec_enriched = str(meta["enrichment_enabled"]).lower() == "true"
            if vec_enriched != expected_enrichment:
                mismatches.append(
                    f"Vector collection enrichment_enabled={vec_enriched} != expected {expected_enrichment}"
                )

    if mismatches:
        return False, "; ".join(mismatches)
    return True, "OK"


def compute_retrieval_case_metrics(
    question: GoldenQuestion,
    retrieved_urls: List[str],
    retrieved_texts: List[str],
    retrieved_unit_types: List[str],
    top_k: int = 4,
) -> Tuple[Optional[float], Optional[float], Optional[float], Optional[float], Optional[bool], List[str]]:
    """Pure metric computation for a single retrieval query (unit-testable offline)."""
    failure_tags: List[str] = []
    norm_expected = {_normalize_url(u) for u in question.expected_source_urls if u}
    top_urls = [_normalize_url(u) for u in retrieved_urls[:top_k]]

    recall: Optional[float] = None
    rr: Optional[float] = None
    precision: Optional[float] = None
    if norm_expected:
        hits = [idx for idx, url in enumerate(top_urls, start=1) if url in norm_expected]
        recall = 1.0 if hits else 0.0
        rr = (1.0 / hits[0]) if hits else 0.0
        precision = (len(hits) / len(top_urls)) if top_urls else 0.0
        if recall == 0.0:
            failure_tags.append("retrieval_miss")

    keyword_cov: Optional[float] = None
    if question.expected_keywords:
        combined_text = " ".join(retrieved_texts[:top_k]).lower()
        matched_kw = sum(1 for kw in question.expected_keywords if kw.lower() in combined_text)
        keyword_cov = matched_kw / len(question.expected_keywords)
        if keyword_cov < 0.5:
            failure_tags.append("low_keyword_coverage")

    unit_hit: Optional[bool] = None
    if question.expected_unit_type:
        unit_hit = question.expected_unit_type in retrieved_unit_types[:top_k]
        if not unit_hit:
            failure_tags.append("unit_type_mismatch")

    return recall, rr, precision, keyword_cov, unit_hit, failure_tags


def _percentile(values: List[float], pct: float) -> Optional[float]:
    if not values:
        return None
    ordered = sorted(values)
    rank = max(0, min(len(ordered) - 1, math.ceil(pct / 100.0 * len(ordered)) - 1))
    return ordered[rank]


def run_phase_a(
    mode: str = "production",
    datasets_dir: str = DATASETS_DIR,
    top_k: int = 4,
    pipeline: Optional[HybridRagPipeline] = None,
    reindex_isolated: bool = False,
    allow_index_mismatch: bool = False,
    reranker_override: Optional[bool] = None,
    records_path: Optional[str] = None,
) -> Tuple[PhaseARagMetrics, List[PhaseACaseResult], bool, Dict[str, Any]]:
    """
    Execute Phase A Retrieval Evaluation.
    Returns `(metrics, case_results, index_enrichment_match, extra_metadata)`.
    """
    questions = load_golden_dataset(datasets_dir)
    expected_enrichment = mode == "production"

    temp_dir_ctx = (
        tempfile.TemporaryDirectory(prefix=f"lavitree_eval_{mode}_", ignore_cleanup_errors=True)
        if reindex_isolated
        else None
    )
    isolated_dir = temp_dir_ctx.name if temp_dir_ctx is not None else None

    try:
        with mode_feature_flags(
            mode=mode,
            reranker_override=reranker_override,
            rag_data_dir_override=isolated_dir,
        ) as active_flags:
            active_pipeline = pipeline
            if active_pipeline is None:
                active_pipeline = HybridRagPipeline()
                if reindex_isolated:
                    approved_records = load_approved_records(records_path=records_path)
                    active_pipeline.reindex(approved_records)

            index_ok, mismatch_msg = check_index_enrichment_match(active_pipeline, expected_enrichment)
            if not index_ok and not allow_index_mismatch:
                raise RuntimeError(
                    f"Index enrichment mismatch for mode='{mode}': {mismatch_msg}. "
                    "Pass --reindex-isolated (recommended) or --allow-index-mismatch."
                )

            case_results: List[PhaseACaseResult] = []
            recalls: List[float] = []
            rrs: List[float] = []
            precisions: List[float] = []
            kw_covs: List[float] = []
            latencies: List[float] = []
            unit_hits: List[bool] = []

            for q in questions:
                # Skip out-of-domain questions that have neither disease_code nor expected_source_urls
                if not q.expected_source_urls and not q.disease_code:
                    continue

                t0 = time.perf_counter()
                retrieval = active_pipeline.lookup_disease_knowledge(
                    disease_code=q.disease_code,
                    query=q.query,
                    top_k=top_k,
                )
                elapsed_ms = (time.perf_counter() - t0) * 1000.0
                latencies.append(elapsed_ms)

                retrieved_urls = [c.source_url for c in retrieval.top_chunks]
                retrieved_texts = [c.text for c in retrieval.top_chunks]
                retrieved_units = [c.unit_type for c in retrieval.top_chunks]

                recall, rr, precision, kw_cov, unit_hit, failure_tags = compute_retrieval_case_metrics(
                    question=q,
                    retrieved_urls=retrieved_urls,
                    retrieved_texts=retrieved_texts,
                    retrieved_unit_types=retrieved_units,
                    top_k=top_k,
                )
                if recall is not None:
                    recalls.append(recall)
                if rr is not None:
                    rrs.append(rr)
                if precision is not None:
                    precisions.append(precision)
                if kw_cov is not None:
                    kw_covs.append(kw_cov)
                if unit_hit is not None:
                    unit_hits.append(unit_hit)

                case_results.append(
                    PhaseACaseResult(
                        id=q.id,
                        category=q.category,
                        query=q.query,
                        disease_code=q.disease_code,
                        expected_unit_type=q.expected_unit_type,
                        expected_source_urls=q.expected_source_urls,
                        retrieved_source_urls=retrieved_urls,
                        retrieved_unit_types=retrieved_units,
                        recall_at_4=recall,
                        reciprocal_rank=rr,
                        context_precision=precision,
                        keyword_coverage=kw_cov,
                        unit_type_hit=unit_hit,
                        latency_ms=elapsed_ms,
                        low_confidence_retrieval=retrieval.low_confidence_retrieval,
                        diagnostics=retrieval.diagnostics,
                        failure_tags=failure_tags,
                    )
                )

            metrics = PhaseARagMetrics(
                dataset_size=len(questions),
                evaluated_retrieval_cases=len(case_results),
                recall_at_4=round(statistics.mean(recalls), 4) if recalls else None,
                mrr=round(statistics.mean(rrs), 4) if rrs else None,
                context_precision=round(statistics.mean(precisions), 4) if precisions else None,
                keyword_coverage=round(statistics.mean(kw_covs), 4) if kw_covs else None,
                faithfulness=None,
                answer_relevancy=None,
                avg_retrieval_ms=round(statistics.mean(latencies), 2) if latencies else None,
                p95_retrieval_ms=round(_percentile(latencies, 95.0) or 0.0, 2) if latencies else None,
            )
            extra = {
                "active_flags": active_flags,
                "reranker_model": reranker_model_name() if active_flags["reranker_enabled"] else None,
                "index_enrichment_check": mismatch_msg,
                "unit_type_hit_rate": (
                    round(sum(1 for h in unit_hits if h) / len(unit_hits), 4) if unit_hits else None
                ),
            }
            return metrics, case_results, index_ok, extra
    finally:
        if temp_dir_ctx is not None:
            temp_dir_ctx.cleanup()


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Phase A Retrieval Evaluation (TASK-34).")
    parser.add_argument("--mode", choices=("baseline", "production"), default="production")
    parser.add_argument("--top-k", type=int, default=4)
    parser.add_argument("--reindex-isolated", action="store_true", help="Rebuild BM25 + Chroma in an isolated temp dir.")
    parser.add_argument("--allow-index-mismatch", action="store_true")
    parser.add_argument("--no-reranker", action="store_true", help="Disable cross-encoder even in production mode.")
    args = parser.parse_args()

    reranker_override = False if args.no_reranker else None
    metrics, _, index_ok, extra = run_phase_a(
        mode=args.mode,
        top_k=args.top_k,
        reindex_isolated=args.reindex_isolated,
        allow_index_mismatch=args.allow_index_mismatch,
        reranker_override=reranker_override,
    )
    print(
        json.dumps(
            {
                "mode": args.mode,
                "index_enrichment_match": index_ok,
                "metrics": metrics.model_dump(),
                "extra": extra,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
