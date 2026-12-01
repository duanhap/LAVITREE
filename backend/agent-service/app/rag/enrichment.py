"""
Layer 1: Contextual Prepend Enrichment (TASK-33, adapted from DAY18 Module 5).
Prepends structured agronomic context (plant, disease, unit section, source title)
ONLY to the indexed/reranked representation while preserving `record.evidence_text`
100% verbatim for citations under Article 25 of Vietnam's IP Law.
"""

from __future__ import annotations

from typing import Optional

from app.rag.config import is_enrichment_enabled
from app.rag.schema import KnowledgeRecord, RetrievalChunk

UNIT_TYPE_LABELS = {
    "SYMPTOMS": "Triệu chứng nhận biết (dấu hiệu trên lá, thân, quả)",
    "CAUSE_CONDITIONS": "Nguyên nhân, tác nhân gây bệnh và điều kiện thời tiết phát sinh",
    "PREVENTION": "Biện pháp phòng ngừa và kỹ thuật canh tác",
    "TREATMENT": "Biện pháp điều trị, thuốc BVTV, chế phẩm sinh học và liều lượng",
    "SUMMARY": "Tổng quan bệnh hại và hỏi đáp",
}


def unit_type_label(unit_type: Optional[str]) -> str:
    key = (unit_type or "SUMMARY").strip().upper()
    return UNIT_TYPE_LABELS.get(key, key)


def build_indexed_text(record: KnowledgeRecord, enriched: Optional[bool] = None) -> str:
    """
    Build the searchable text for BM25 tokenization and Dense Vector embedding.
    - Enriched mode (`RAG_ENRICHMENT_ENABLED=true`): adds structured contextual header
      with plant, disease, semantic unit label, and source title.
    - Baseline mode (`RAG_ENRICHMENT_ENABLED=false`): preserves original formatting so
      TASK-34 can run fair baseline-vs-production comparisons.
    """
    use_enrichment = is_enrichment_enabled() if enriched is None else enriched
    evidence = record.evidence_text or ""

    if not use_enrichment:
        return f"Cây {record.plant_name} - {record.disease_name} ({record.model_class}): {evidence}"

    parts = []
    if record.plant_name:
        parts.append(f"Cây trồng: {record.plant_name}")
    if record.disease_name or record.model_class:
        if record.disease_name and record.model_class:
            parts.append(f"Bệnh: {record.disease_name} ({record.model_class})")
        else:
            parts.append(f"Bệnh: {record.disease_name or record.model_class}")
    parts.append(f"Mục: {unit_type_label(record.unit_type)}")
    if record.source_title:
        parts.append(f"Nguồn: {record.source_title}")

    header = " | ".join(parts)
    return f"[{header}]\n{evidence}"


def build_rerank_passage(chunk: RetrievalChunk, enriched: Optional[bool] = None) -> str:
    """Build contextual passage text for Cross-Encoder scoring without mutating `chunk.text`."""
    use_enrichment = is_enrichment_enabled() if enriched is None else enriched
    if not use_enrichment:
        return chunk.text

    parts = []
    if chunk.plant_name:
        parts.append(f"Cây trồng: {chunk.plant_name}")
    if chunk.disease_name or chunk.model_class:
        parts.append(f"Bệnh: {chunk.disease_name or chunk.model_class}")
    parts.append(f"Mục: {unit_type_label(chunk.unit_type)}")
    header = " | ".join(parts)
    return f"[{header}]\n{chunk.text}"
