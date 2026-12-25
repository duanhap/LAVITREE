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
    TRUST_OWN,
    apply_source_priority,
    clean_date,
    fold_same_content,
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


# --- Bài Sổ tay Lavitree (25/12/2026) ---

HANDBOOK = "https://lavitree.io.vn/handbook/Tomato___Late_blight"
SAID = "Bệnh mốc sương do nấm Phytophthora infestans gây ra, lây nhanh qua gió và nước mưa khi trời ẩm kéo dài"


def passage(source_id, url, text, score=0.05, model_class="Tomato___Late_blight"):
    return chunk(source_id, url, score).model_copy(update={"text": text, "model_class": model_class})


def test_own_handbook_comes_first_only_when_the_match_is_equal():
    near = [chunk("gov", VN_GOV, 0.0500, "2026"), chunk("own", HANDBOOK, 0.0490)]
    assert order(near, True) == order(near, False) == ["own", "gov"]
    assert order([chunk("gov", VN_GOV, 0.05), chunk("own", HANDBOOK, 0.036)], True) == ["gov", "own"]


def test_only_the_real_handbook_is_trusted():
    assert source_trust(HANDBOOK) == TRUST_OWN
    for url in ("https://lavitree.io.vn/store/2", "https://lavitree.io.vn.gia.com/handbook/x", "https://a.vn/handbook/x", ""):
        assert source_trust(url) == TRUST_OTHER


def test_same_content_keeps_the_handbook_and_the_original_link():
    folded = fold_same_content([
        passage("doc", VN_GOV, SAID + "."), passage("own", HANDBOOK, f"Tác nhân: {SAID}. Tỉa lá cho thoáng."),
        passage("new", VN_SHOP, "Trồng luân canh với lúa nước, không để đất bí."),
    ])
    assert [c.source_id for c in folded] == ["own", "new"]
    assert [c.source_id for c in folded[0].also_sources] == ["doc"] and folded[1].also_sources == []


def test_original_with_other_numbers_or_other_disease_is_kept():
    own = passage("own", HANDBOOK, SAID)
    dose = passage("dose", VN_GOV, SAID + ", cách ly 14 ngày")
    other = passage("other", VN_GOV, SAID, model_class="Potato___Late_blight")
    assert [c.source_id for c in fold_same_content([own, dose, other])] == ["own", "dose", "other"]
    without_own = [passage("a", VN_GOV, SAID), passage("b", VN_SHOP, SAID)]
    assert fold_same_content(without_own) == without_own


def test_both_links_are_shown_but_the_model_reads_one():
    from app.agent.citation_fit import with_original_links
    from app.agent.react_agent import _without_original_links
    from app.mcp.tools import _citation

    own = fold_same_content([passage("own", HANDBOOK, SAID), passage("doc", VN_GOV, SAID)])[0]
    data = {"citations": [_citation(own).model_dump()]}
    assert "also_sources" not in _without_original_links(data)["citations"][0]
    assert "khuyennongvn" not in _prefetched_knowledge_prompt(data)
    shown = with_original_links(data["citations"] + [{"source_id": "x", "source_url": VN_SHOP}])
    assert [c["source_url"] for c in shown] == [HANDBOOK, VN_GOV, VN_SHOP]
    assert all("also_sources" not in c and "full_text" not in c for c in shown[1:])
    # Tài liệu gốc đã hiện sẵn thì không hiện hai lần
    assert len(with_original_links(data["citations"] + [{"source_id": "doc"}])) == 2
    assert _without_original_links({"error": "x"}) == {"error": "x"} and _without_original_links(None) is None


def test_reindex_only_embeds_new_or_changed_passages(tmp_path):
    from unittest.mock import patch

    from app.rag import vector_retriever
    from app.rag.schema import KnowledgeRecord

    class Embedding:
        def __init__(self, model="a"):
            self.model_name, self.dimension, self.seen = model, 4, []

        def __call__(self, input):
            self.seen += input
            return [[1.0, float(len(text)), 0.0, 0.0] for text in input]

        def name(self):
            return "default"

    def record(source_id, text):
        return KnowledgeRecord(id=source_id, model_class="Tomato___Late_blight", plant_name="Cà chua", disease_name="Mốc sương", source_title="t",
                               organization="o", source_url=VN_GOV, evidence_text=text, unit_type="SUMMARY")

    def open_with(embedding):
        with patch.object(vector_retriever, "MultilingualEmbeddingFunction", lambda: embedding):
            return vector_retriever.VectorRetriever(persist_dir=str(tmp_path))

    first = Embedding()
    index = open_with(first)
    index.reindex([record("1", "đoạn một"), record("2", "đoạn hai dài"), record("3", "đoạn một")])
    assert len(first.seen) == 2  # hai đoạn trùng chữ chỉ tính một lần
    before = index.collection.get(ids=["2"], include=["embeddings"])["embeddings"][0]
    first.seen.clear()
    # Đổi mã, bỏ một đoạn, sửa một đoạn: chỉ đoạn sửa phải tính, vector giữ nguyên giá trị
    index.reindex([record("2b", "đoạn hai dài"), record("1", "đoạn một đã sửa")])
    assert len(first.seen) == 1 and "đã sửa" in first.seen[0]
    after = index.collection.get(include=["embeddings"])
    assert sorted(after["ids"]) == ["1", "2b"]
    assert list(after["embeddings"][after["ids"].index("2b")]) == pytest.approx(list(before))
    # Đổi model thì không được dùng lại vector cũ
    other = Embedding("b")
    open_with(other).reindex([record("2b", "đoạn hai dài")])
    assert len(other.seen) == 1
    # Dựng lại y nguyên thì không tính gì, chỉ mục rỗng vẫn chạy
    other.seen.clear()
    index = open_with(other)
    index.reindex([record("2b", "đoạn hai dài")])
    assert other.seen == [] and index.collection.count() == 1
    index.reindex([])
    assert index.collection.count() == 0
