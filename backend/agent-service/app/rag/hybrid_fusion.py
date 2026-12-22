"""
Layer 2b & Layer 4: Intent-Boosted Reciprocal Rank Fusion (RRF) + Two-Pass Source Diversity (TASK-33).
- Balances exact keyword matching (BM25) and semantic retrieval (Dense Vector).
- Applies bounded unit_type intent boost when `RAG_INTENT_BOOST_ENABLED=true`.
- Applies two-pass source diversity (`max_chunks_per_url`) so no single article dominates
  all citation slots when multiple sources exist, while never starving single-source diseases.
"""

from __future__ import annotations

from typing import Dict, List, Optional, Tuple

from app.rag.config import is_diversity_enabled, is_intent_boost_enabled, max_chunks_per_source
from app.rag.intent_router import QueryIntent, classify_query_intent
from app.rag.schema import KnowledgeRecord, RetrievalChunk


def _source_group_key(chunk: RetrievalChunk) -> str:
    url = (chunk.source_url or "").strip().lower()
    if url:
        return url
    title = (chunk.source_title or "").strip().lower()
    org = (chunk.organization or "").strip().lower()
    return f"{title}|{org}" if (title or org) else chunk.source_id


def apply_source_diversity(
    chunks: List[RetrievalChunk],
    top_k: int,
    max_per_source: Optional[int] = None,
) -> Tuple[List[RetrievalChunk], int]:
    """
    Two-pass source diversity filter (TASK-33):
    - Pass 1: select chunks in ranked order capping each source URL at `max_per_source`.
    - Pass 2: if fewer than `top_k` chunks were selected (e.g., only 1 article approved),
      backfill remaining slots from deferred chunks in ranked order so context is never lost.
    Returns `(selected_chunks, deferred_count)`.
    """
    if top_k <= 0 or not chunks:
        return [], 0

    cap = max_chunks_per_source() if max_per_source is None else max(1, max_per_source)
    selected: List[RetrievalChunk] = []
    deferred: List[RetrievalChunk] = []
    counts: Dict[str, int] = {}

    for chunk in chunks:
        key = _source_group_key(chunk)
        current = counts.get(key, 0)
        if current < cap:
            selected.append(chunk)
            counts[key] = current + 1
            if len(selected) >= top_k:
                break
        else:
            deferred.append(chunk)

    deduped_replaced = len(deferred) if len(selected) >= top_k else 0

    if len(selected) < top_k and deferred:
        needed = top_k - len(selected)
        selected.extend(deferred[:needed])
        deduped_replaced = max(0, len(deferred) - needed)

    return selected[:top_k], deduped_replaced


class HybridFusionRRF:
    """
    Thuật toán hợp nhất Reciprocal Rank Fusion (RRF, k=60) có nhận diện ý định (Intent Boost).
    Cân bằng giữa tìm kiếm từ khóa chính xác (BM25) và ngữ nghĩa triệu chứng (Dense Vector).
    """

    RRF_K = 60
    INTENT_UNIT_BOOST = 1.35

    @classmethod
    def fuse(
        cls,
        bm25_results: List[Tuple[KnowledgeRecord, float, int]],
        vector_results: List[Tuple[KnowledgeRecord, float, int]],
        query: str,
        top_k: int = 5,
        intent: Optional[QueryIntent] = None,
        apply_intent_boost: Optional[bool] = None,
        apply_diversity: bool = False,
        max_per_source: Optional[int] = None,
    ) -> List[RetrievalChunk]:
        """
        Hợp nhất kết quả từ 2 bộ tìm kiếm theo điểm RRF và trả về danh sách RetrievalChunk.
        """
        query_intent = intent if intent is not None else classify_query_intent(query)
        use_intent_boost = (
            is_intent_boost_enabled() if apply_intent_boost is None else apply_intent_boost
        )

        bm25_weight = 1.3 if query_intent.is_chemical_focus else 1.0
        vector_weight = 0.9 if query_intent.is_chemical_focus else 1.3

        rrf_scores: Dict[str, float] = {}
        record_map: Dict[str, KnowledgeRecord] = {}
        bm25_ranks: Dict[str, int] = {}
        vector_ranks: Dict[str, int] = {}

        # 1. Tích lũy điểm RRF từ BM25
        for rec, _score, rank in bm25_results:
            rrf_point = bm25_weight / (cls.RRF_K + rank + 1)
            rrf_scores[rec.id] = rrf_scores.get(rec.id, 0.0) + rrf_point
            record_map[rec.id] = rec
            bm25_ranks[rec.id] = rank

        # 2. Tích lũy điểm RRF từ Vector
        for rec, _score, rank in vector_results:
            rrf_point = vector_weight / (cls.RRF_K + rank + 1)
            rrf_scores[rec.id] = rrf_scores.get(rec.id, 0.0) + rrf_point
            if rec.id not in record_map:
                record_map[rec.id] = rec
            vector_ranks[rec.id] = rank

        # 3. Intent-Aware Unit Boost (tăng trọng số có giới hạn cho đúng mục câu hỏi)
        if use_intent_boost and query_intent.target_unit_types:
            target_set = set(query_intent.target_unit_types)
            for doc_id, rec in record_map.items():
                if (rec.unit_type or "").upper() in target_set:
                    rrf_scores[doc_id] *= cls.INTENT_UNIT_BOOST

        # 4. Sắp xếp theo điểm RRF giảm dần
        sorted_ids = sorted(rrf_scores.keys(), key=lambda doc_id: rrf_scores[doc_id], reverse=True)

        all_chunks: List[RetrievalChunk] = []
        for doc_id in sorted_ids:
            rec = record_map[doc_id]
            all_chunks.append(
                RetrievalChunk(
                    source_id=rec.id,
                    text=rec.evidence_text,
                    source_title=rec.source_title,
                    organization=rec.organization,
                    source_url=rec.source_url,
                    model_class=rec.model_class,
                    plant_name=rec.plant_name,
                    disease_name=rec.disease_name,
                    unit_type=rec.unit_type,
                    is_verbatim=rec.is_verbatim,
                    rrf_score=round(rrf_scores[doc_id], 5),
                    bm25_rank=bm25_ranks.get(doc_id),
                    vector_rank=vector_ranks.get(doc_id),
                    source_scope=rec.source_scope,
                    published_date=rec.published_date,
                )
            )

        if apply_diversity and is_diversity_enabled():
            diverse, _ = apply_source_diversity(
                all_chunks, top_k=top_k, max_per_source=max_per_source
            )
            return diverse

        return all_chunks[:top_k]
