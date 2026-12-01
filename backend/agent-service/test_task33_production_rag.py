"""
Bộ kiểm thử nghiệm thu toàn diện cho TASK-33 (Production RAG Pipeline 4 tầng):
1. Tầng 1 — Contextual Prepend Enrichment: bổ sung ngữ cảnh cây/bệnh/mục vào văn bản đánh index
   nhưng bảo toàn 100% nguyên văn `evidence_text` khi trả về trích dẫn (Điều 25 Luật SHTT).
2. Tầng 2 — Query Intent Router & Unit Boost: câu hỏi triệu chứng ưu tiên SYMPTOMS cao hơn TREATMENT,
   câu hỏi phòng ngừa ưu tiên PREVENTION, câu hỏi thuốc kích hoạt chemical focus cho BM25.
3. Tầng 3 — Cross-Encoder Reranking + Score Threshold:
   - Cải thiện thứ hạng đoạn đúng trên bộ ca thử nghiệm.
   - Tôn trọng cờ `RAG_RERANKER_ENABLED=false`.
   - Khi có `disease_code` nhưng mọi đoạn dưới ngưỡng: giữ top-1 kèm `low_confidence_retrieval=True`.
   - Khi không có `disease_code` (truy vấn ngoài miền): cắt sạch các đoạn dưới ngưỡng.
4. Tầng 4 — Two-Pass Source Diversity:
   - Khi có nhiều nguồn, không để 1 URL chiếm trọn cả top-k (`max_chunks_per_source=2`).
   - Khi chỉ có 1 nguồn duy nhất cho bệnh đó, vòng 2 tự bù đủ `top_k` đoạn.
5. Bỏ giới hạn `DISEASE_NAME_MAP` 5 bệnh: tự phân giải `disease_name` cho bệnh ngoài 5 lớp demo
   (vd `Apple___Apple_scab`) từ dữ liệu đã index.
6. Hỗ trợ đầy đủ 4 cờ bật/tắt (`RAG_*_ENABLED`) để TASK-34 chạy công bằng `--mode baseline` vs `--mode production`.
"""

import os
import sys
import tempfile
import unittest
from unittest.mock import MagicMock

current_dir = os.path.dirname(os.path.abspath(__file__))
if current_dir not in sys.path:
    sys.path.insert(0, current_dir)

TEST_DATA_DIR = tempfile.mkdtemp(prefix="lavitree_task33_rag_")

# Tương thích hoàn toàn với conftest.py để cô lập môi trường khi chạy chung nhiều file test
TEST_ENV = {
    "RAG_DATA_DIR": TEST_DATA_DIR,
    "TRANSFORMERS_OFFLINE": "1",
    "HF_HUB_OFFLINE": "1",
    "RAG_ENRICHMENT_ENABLED": "true",
    "RAG_INTENT_BOOST_ENABLED": "true",
    "RAG_RERANKER_ENABLED": "false",
    "RAG_DIVERSITY_ENABLED": "true",
    "RAG_MAX_CHUNKS_PER_SOURCE": "2",
    "RAG_MIN_RERANK_SCORE": "0.20",
}


def apply_module_patches(mp):
    from app.rag.vector_retriever import MultilingualEmbeddingFunction

    def _fast_init(self):
        self.model = MagicMock()
        self.dimension = 64

    mp.setattr(MultilingualEmbeddingFunction, "_init_model", _fast_init)
    mp.setattr(MultilingualEmbeddingFunction, "name", lambda self: "mock_bge_m3_task33")
    mp.setattr(
        MultilingualEmbeddingFunction,
        "__call__",
        lambda self, input: [[0.05] * 64 for _ in input],
    )


from app.rag.bm25_retriever import BM25Retriever
from app.rag.enrichment import build_indexed_text
from app.rag.hybrid_fusion import HybridFusionRRF, apply_source_diversity
from app.rag.intent_router import classify_query_intent
from app.rag.pipeline import HybridRagPipeline
from app.rag.reranker import CrossEncoderReranker
from app.rag.schema import KnowledgeRecord, RetrievalChunk


def _sample_records():
    return [
        # Bệnh ngoài 5 lớp demo: Apple___Apple_scab (3 đoạn cùng URL A + 2 đoạn URL B)
        KnowledgeRecord(
            id="apple-sym-a1",
            model_class="Apple___Apple_scab",
            plant_name="Táo",
            disease_name="Bệnh vảy táo (ghẻ táo)",
            source_title="Phòng trừ bệnh vảy táo",
            organization="Viện BVTV",
            source_url="https://example.org/apple-a",
            evidence_text="Vết bệnh trên lá non xuất hiện các đốm xanh ô-liu mịn như nhung rồi chuyển nâu đen.",
            unit_type="SYMPTOMS",
            is_verbatim=True,
        ),
        KnowledgeRecord(
            id="apple-treat-a2",
            model_class="Apple___Apple_scab",
            plant_name="Táo",
            disease_name="Bệnh vảy táo (ghẻ táo)",
            source_title="Phòng trừ bệnh vảy táo",
            organization="Viện BVTV",
            source_url="https://example.org/apple-a",
            evidence_text="Phun thuốc chứa hoạt chất Mancozeb hoặc Difenoconazole theo đúng liều nhãn.",
            unit_type="TREATMENT",
            is_verbatim=True,
        ),
        KnowledgeRecord(
            id="apple-prev-a3",
            model_class="Apple___Apple_scab",
            plant_name="Táo",
            disease_name="Bệnh vảy táo (ghẻ táo)",
            source_title="Phòng trừ bệnh vảy táo",
            organization="Viện BVTV",
            source_url="https://example.org/apple-a",
            evidence_text="Thu gom tiêu hủy lá rụng cuối vụ để cắt nguồn nấm Venturia inaequalis qua đông.",
            unit_type="PREVENTION",
            is_verbatim=True,
        ),
        KnowledgeRecord(
            id="apple-sym-b1",
            model_class="Apple___Apple_scab",
            plant_name="Táo",
            disease_name="Bệnh vảy táo (ghẻ táo)",
            source_title="Cẩm nang táo miền Bắc",
            organization="Trung tâm Khuyến nông",
            source_url="https://example.org/apple-b",
            evidence_text="Trên quả táo xuất hiện các đốm vảy cứng màu nâu sẫm làm quả biến dạng nứt vỏ.",
            unit_type="SYMPTOMS",
            is_verbatim=True,
        ),
        KnowledgeRecord(
            id="apple-cause-b2",
            model_class="Apple___Apple_scab",
            plant_name="Táo",
            disease_name="Bệnh vảy táo (ghẻ táo)",
            source_title="Cẩm nang táo miền Bắc",
            organization="Trung tâm Khuyến nông",
            source_url="https://example.org/apple-b",
            evidence_text="Bệnh do nấm Venturia inaequalis phát sinh mạnh khi trời mưa ẩm kéo dài 16-24 độ C.",
            unit_type="CAUSE_CONDITIONS",
            is_verbatim=True,
        ),
        # Bệnh chỉ có DUY NHẤT 1 bài báo (3 đoạn cùng URL)
        KnowledgeRecord(
            id="grape-only-1",
            model_class="Grape___Black_rot",
            plant_name="Nho",
            disease_name="Bệnh thối đen nho",
            source_title="Hướng dẫn chăm sóc nho",
            organization="Khuyến nông Ninh Thuận",
            source_url="https://example.org/grape-single",
            evidence_text="Đốm nâu tròn viền đen trên lá nho xuất hiện sớm sau mưa.",
            unit_type="SYMPTOMS",
            is_verbatim=True,
        ),
        KnowledgeRecord(
            id="grape-only-2",
            model_class="Grape___Black_rot",
            plant_name="Nho",
            disease_name="Bệnh thối đen nho",
            source_title="Hướng dẫn chăm sóc nho",
            organization="Khuyến nông Ninh Thuận",
            source_url="https://example.org/grape-single",
            evidence_text="Quả nho bị thối nâu, teo tóp đen lại như xác ướp trên chùm.",
            unit_type="SYMPTOMS",
            is_verbatim=True,
        ),
        KnowledgeRecord(
            id="grape-only-3",
            model_class="Grape___Black_rot",
            plant_name="Nho",
            disease_name="Bệnh thối đen nho",
            source_title="Hướng dẫn chăm sóc nho",
            organization="Khuyến nông Ninh Thuận",
            source_url="https://example.org/grape-single",
            evidence_text="Cắt tỉa tán thoáng và thu gom chùm quả bệnh tiêu hủy ngoài vườn.",
            unit_type="PREVENTION",
            is_verbatim=True,
        ),
    ]


class Task33ProductionRagTests(unittest.TestCase):
    def test_01_contextual_enrichment_preserves_verbatim_evidence(self):
        rec = _sample_records()[0]
        raw_before = rec.evidence_text

        enriched = build_indexed_text(rec, enriched=True)
        baseline = build_indexed_text(rec, enriched=False)

        self.assertIn("Cây trồng: Táo", enriched)
        self.assertIn("Triệu chứng nhận biết", enriched)
        self.assertIn(raw_before, enriched)
        self.assertNotIn("Mục:", baseline)
        # Tuyệt đối không biến đổi record gốc (Điều 25 Luật SHTT)
        self.assertEqual(rec.evidence_text, raw_before)

    def test_02_intent_router_and_unit_boost(self):
        sym_intent = classify_query_intent("Dấu hiệu triệu chứng nhận biết bệnh vảy táo trên lá?")
        self.assertIn("SYMPTOMS", sym_intent.target_unit_types)
        self.assertFalse(sym_intent.is_chemical_focus)

        treat_intent = classify_query_intent("Phun thuốc Mancozeb liều lượng bao nhiêu?")
        self.assertIn("TREATMENT", treat_intent.target_unit_types)
        self.assertTrue(treat_intent.is_chemical_focus)

        # Cùng thứ hạng đầu vào từ BM25/Vector, Intent Boost đẩy SYMPTOMS vượt lên trên TREATMENT
        recs = _sample_records()
        rec_treat = recs[1]  # TREATMENT
        rec_sym = recs[0]    # SYMPTOMS
        fused = HybridFusionRRF.fuse(
            bm25_results=[(rec_treat, 5.0, 0), (rec_sym, 4.9, 1)],
            vector_results=[(rec_treat, 0.85, 0), (rec_sym, 0.84, 1)],
            query="Triệu chứng nhận biết bệnh vảy táo trên lá là gì?",
            top_k=2,
            apply_intent_boost=True,
        )
        self.assertEqual(fused[0].source_id, rec_sym.id)
        self.assertEqual(fused[0].unit_type, "SYMPTOMS")

    def test_03_source_diversity_multi_source_and_single_source_backfill(self):
        # 4 chunks: 3 đầu từ URL A, 1 từ URL B -> max_per_source=2 phải đẩy URL B vào top-3
        chunks = [
            RetrievalChunk(source_id="a1", text="t1", source_title="A", organization="O", source_url="https://a", rrf_score=0.05),
            RetrievalChunk(source_id="a2", text="t2", source_title="A", organization="O", source_url="https://a", rrf_score=0.04),
            RetrievalChunk(source_id="a3", text="t3", source_title="A", organization="O", source_url="https://a", rrf_score=0.03),
            RetrievalChunk(source_id="b1", text="t4", source_title="B", organization="O", source_url="https://b", rrf_score=0.02),
        ]
        selected, deduped = apply_source_diversity(chunks, top_k=3, max_per_source=2)
        ids = [c.source_id for c in selected]
        self.assertEqual(ids, ["a1", "a2", "b1"])
        self.assertEqual(deduped, 1)

        # Chỉ có duy nhất 1 URL (3 chunks) -> vòng 2 tự bù đủ 3 chunks, không bị hụt
        single_chunks = chunks[:3]
        selected_single, _ = apply_source_diversity(single_chunks, top_k=3, max_per_source=2)
        self.assertEqual([c.source_id for c in selected_single], ["a1", "a2", "a3"])

    def test_04_reranker_scoring_threshold_and_low_confidence_guard(self):
        chunks = [
            RetrievalChunk(
                source_id="c1", text="Bón phân NPK cân đối.", source_title="A", organization="O",
                source_url="https://a", plant_name="Táo", disease_name="Vảy táo", unit_type="PREVENTION", rrf_score=0.04
            ),
            RetrievalChunk(
                source_id="c2", text="Đốm xanh ô-liu mịn như nhung trên lá non.", source_title="B", organization="O",
                source_url="https://b", plant_name="Táo", disease_name="Vảy táo", unit_type="SYMPTOMS", rrf_score=0.03
            ),
        ]

        # Scorer giả lập có kiểm soát: c2 điểm cao (+3.0 logit -> ~0.95), c1 điểm thấp (-3.0 logit -> ~0.05)
        def fake_scorer(pairs):
            return [-3.0 if "NPK" in passage else 3.0 for _, passage in pairs]

        reranker = CrossEncoderReranker(model_name="mock-reranker", scorer=fake_scorer)
        ranked, meta = reranker.rerank("triệu chứng trên lá", chunks, disease_code="Apple___Apple_scab", threshold=0.20)
        self.assertEqual(meta["reranker_status"], "applied")
        self.assertEqual(len(ranked), 1)
        self.assertEqual(ranked[0].source_id, "c2")
        self.assertGreater(ranked[0].rerank_score, 0.90)
        self.assertEqual(meta["filtered_below_threshold"], 1)
        self.assertFalse(meta["low_confidence_retrieval"])
        # Văn bản trích dẫn giữ nguyên văn 100%
        self.assertEqual(ranked[0].text, "Đốm xanh ô-liu mịn như nhung trên lá non.")

        # Tất cả đều dưới ngưỡng:
        low_reranker = CrossEncoderReranker(model_name="mock-low", scorer=lambda pairs: [-4.0 for _ in pairs])
        # 1) Có disease_code -> giữ top-1 + cờ low_confidence_retrieval=True
        kept, meta_known = low_reranker.rerank("câu hỏi lạ", chunks, disease_code="Apple___Apple_scab", threshold=0.50)
        self.assertEqual(len(kept), 1)
        self.assertTrue(meta_known["low_confidence_retrieval"])
        # 2) Không có disease_code (ngoài miền) -> cắt sạch trả rỗng
        empty, meta_ood = low_reranker.rerank("giá vàng hôm nay bao nhiêu?", chunks, disease_code=None, threshold=0.50)
        self.assertEqual(len(empty), 0)
        self.assertFalse(meta_ood["low_confidence_retrieval"])

    def test_05_full_pipeline_end_to_end_dynamic_disease_name_and_flags(self):
        # Đảm bảo mock embedding chạy ổn cả khi chạy đơn lẻ ngoài conftest
        from app.rag.vector_retriever import MultilingualEmbeddingFunction

        orig_init = MultilingualEmbeddingFunction._init_model
        orig_call = MultilingualEmbeddingFunction.__call__
        try:
            def _fast_init(self):
                self.model = MagicMock()
                self.dimension = 64

            MultilingualEmbeddingFunction._init_model = _fast_init
            MultilingualEmbeddingFunction.__call__ = lambda self, input: [[0.05] * 64 for _ in input]

            def keyword_scorer(pairs):
                scores = []
                for query, passage in pairs:
                    score = 3.0 if ("ô-liu" in passage or "vảy cứng" in passage) else -0.5
                    scores.append(score)
                return scores

            pipeline = HybridRagPipeline(
                reranker=CrossEncoderReranker(model_name="mock-ce", scorer=keyword_scorer)
            )
            records = _sample_records()
            count = pipeline.reindex(records)
            self.assertEqual(count, len(records))

            # 1. Production mode với reranker ON -> giải tên bệnh ngoài 5 lớp demo & trả đúng SYMPTOMS + đa dạng nguồn
            os.environ["RAG_RERANKER_ENABLED"] = "true"
            os.environ["RAG_INTENT_BOOST_ENABLED"] = "true"
            os.environ["RAG_DIVERSITY_ENABLED"] = "true"
            res = pipeline.lookup_disease_knowledge(
                disease_code="Apple___Apple_scab",
                query="Triệu chứng nhận biết bệnh vảy táo trên lá và quả?",
                top_k=3,
            )
            self.assertEqual(res.disease_name, "Bệnh vảy táo (ghẻ táo)")
            self.assertGreaterEqual(len(res.top_chunks), 2)
            self.assertEqual(res.top_chunks[0].unit_type, "SYMPTOMS")
            self.assertIsNotNone(res.top_chunks[0].rerank_score)
            self.assertIsNotNone(res.diagnostics)
            self.assertIn("SYMPTOMS", res.diagnostics["detected_intents"])
            self.assertEqual(res.diagnostics["reranker_status"], "applied")
            # Văn bản trích dẫn không bị dính header `[Cây trồng: ...]`
            for ch in res.top_chunks:
                self.assertFalse(ch.text.startswith("[Cây trồng:"))

            # 2. Tắt reranker (`RAG_RERANKER_ENABLED=false`) -> rerank_score = None, status = disabled
            os.environ["RAG_RERANKER_ENABLED"] = "false"
            res_no_rerank = pipeline.lookup_disease_knowledge(
                disease_code="Apple___Apple_scab",
                query="Triệu chứng vảy táo",
                top_k=3,
            )
            self.assertEqual(res_no_rerank.diagnostics["reranker_status"], "disabled")
            for ch in res_no_rerank.top_chunks:
                self.assertIsNone(ch.rerank_score)

            # 3. Bệnh chỉ có 1 nguồn -> vẫn trả đủ 3 đoạn (không bị diversity cắt hụt)
            res_grape = pipeline.lookup_disease_knowledge(
                disease_code="Grape___Black_rot",
                query="Triệu chứng và phòng bệnh thối đen nho",
                top_k=3,
            )
            self.assertEqual(res_grape.disease_name, "Bệnh thối đen nho")
            self.assertEqual(len(res_grape.top_chunks), 3)
        finally:
            MultilingualEmbeddingFunction._init_model = orig_init
            MultilingualEmbeddingFunction.__call__ = orig_call
            os.environ["RAG_RERANKER_ENABLED"] = "false"


if __name__ == "__main__":
    unittest.main()
