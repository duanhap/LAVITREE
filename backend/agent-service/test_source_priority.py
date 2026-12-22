"""Ưu tiên nguồn khi các đoạn sổ tay khớp ngang nhau (app/rag/source_priority.py)."""

import pytest

from app.agent.react_agent import _prefetched_knowledge_prompt
from app.rag.schema import RetrievalChunk
from app.rag.source_priority import (
    NO_DATE,
    SCOPE_INTERNATIONAL,
    SCOPE_VIETNAM,
    TRUST_OFFICIAL,
    TRUST_OTHER,
    apply_source_priority,
    clean_date,
    is_unfilled,
    latest_date,
    resolve_scope,
    source_trust,
)

VN_SHOP = "https://ecomco.vn/bai"
VN_GOV = "https://khuyennongvn.gov.vn/bai"
US_EDU = "https://extension.umn.edu/bai"


def chunk(source_id, url, score, date="", scope=None):
    scope = scope if scope is not None else (SCOPE_VIETNAM if ".vn" in url else SCOPE_INTERNATIONAL)
    return RetrievalChunk(
        source_id=source_id, text="t", source_title="s", organization="o", source_url=url,
        rrf_score=score, source_scope=scope, published_date=date,
    )


def order(chunks, medicine, ratio=0.95):
    return [c.source_id for c in apply_source_priority(chunks, medicine, ratio)]


def test_relevance_always_wins_over_source():
    chunks = [chunk("shop", VN_SHOP, 0.05), chunk("gov", VN_GOV, 0.036, "2026")]
    assert order(chunks, True) == ["shop", "gov"]


def test_medicine_question_prefers_vietnam_then_trust():
    chunks = [chunk("us", US_EDU, 0.0500, "2026"), chunk("shop", VN_SHOP, 0.0495), chunk("gov", VN_GOV, 0.0490)]
    assert order(chunks, True) == ["gov", "shop", "us"]


def test_other_question_prefers_trust_then_newer_and_undated_last():
    chunks = [
        chunk("undated", VN_SHOP, 0.0500, "Không ghi ngày"), chunk("old", VN_SHOP, 0.0499, "2021"),
        chunk("new", VN_SHOP, 0.0498, "18/08/2025 (Cập nhật: 19/05/2026)"), chunk("us", US_EDU, 0.0497, "2018"),
    ]
    assert order(chunks, False) == ["us", "new", "old", "undated"]


def test_equal_priority_keeps_order_and_ratio_one_turns_it_off():
    same = [chunk("a", VN_SHOP, 0.0500), chunk("b", VN_SHOP, 0.0499)]
    assert order(same, True) == ["a", "b"]
    assert order([chunk("shop", VN_SHOP, 0.05), chunk("gov", VN_GOV, 0.05)], True, ratio=1) == ["shop", "gov"]


def test_old_index_without_scope_and_date_still_works():
    chunks = [chunk("a", VN_SHOP, 0.05, scope=""), chunk("b", US_EDU, 0.05, scope="")]
    assert order(chunks, True) == ["b", "a"]


@pytest.mark.parametrize("text, expected", [
    ("18/08/2025 (Cập nhật: 19/05/2026)", (2026, 5, 19)),
    ("July 2020 (Cập nhật 22/11/2022)", (2022, 11, 22)),
    ("07/2025", (2025, 7, 0)),
    ("2018", (2018, 0, 0)),
    ("Không ghi ngày (Đăng khoảng 2021)", NO_DATE),
    ('<Ngày hoặc năm. Ví dụ "2019 (Cập nhật 01/03/2024)">', NO_DATE),
    ("", NO_DATE),
])
def test_latest_date(text, expected):
    assert latest_date(text) == expected


def test_trust_and_scope_come_from_the_domain():
    assert source_trust(VN_GOV) == source_trust("https://agris.fao.org/x") == source_trust("https://blogs.cornell.edu/x") == TRUST_OFFICIAL
    assert source_trust(VN_SHOP) == source_trust("https://fake-fao.org/x") == source_trust("") == TRUST_OTHER
    assert resolve_scope("https://plantix.net/vi/x", SCOPE_VIETNAM) == SCOPE_INTERNATIONAL
    assert resolve_scope(VN_SHOP, SCOPE_VIETNAM) == SCOPE_VIETNAM


def test_unfilled_template_text():
    assert is_unfilled("<1–3 câu tiếng Việt tóm tắt>") and clean_date("<Ngày>") == ""
    assert not is_unfilled("Lá có đốm < 5 mm.") and not is_unfilled("")


def test_prefetched_knowledge_tells_lavi_where_and_when():
    prompt = _prefetched_knowledge_prompt({"citations": [{"source_scope": SCOPE_VIETNAM, "source_trust": TRUST_OFFICIAL, "published_date": "2018"}]})
    assert SCOPE_VIETNAM in prompt and TRUST_OFFICIAL in prompt and '"published_date": "2018"' in prompt


def test_reindex_skips_unfilled_records():
    from unittest.mock import MagicMock, mock_open, patch

    from app.rag.pipeline import HybridRagPipeline
    from app.rag.schema import KnowledgeRecord

    pipeline = HybridRagPipeline.__new__(HybridRagPipeline)
    pipeline.bm25_records_file = "x/bm25_records.json"
    pipeline.vector_retriever = MagicMock()
    records = [
        KnowledgeRecord(id="good", model_class="A", source_title="Bài", evidence_text="Lá có đốm."),
        KnowledgeRecord(id="text", model_class="A", source_title="Bài", evidence_text="<1–3 câu tóm tắt>"),
        KnowledgeRecord(id="title", model_class="A", source_title="<Tiêu đề>", evidence_text="[Kỹ thuật]: <1 câu>"),
    ]
    with patch("app.rag.pipeline.os.makedirs"), patch("app.rag.pipeline.os.replace"), patch("builtins.open", mock_open()):
        pipeline.reindex(records)
    assert [r.id for r in pipeline.vector_retriever.reindex.call_args.args[0]] == ["good"]
