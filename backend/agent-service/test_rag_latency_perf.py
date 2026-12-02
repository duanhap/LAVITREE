"""
Kiểm thử hiệu năng RAG (TASK-06): độ trễ truy vấn Hybrid trung bình <= 200ms.

Kết quả phụ thuộc tải máy (gần như toàn bộ là embedding BGE-M3 trên CPU) nên không chạy
chung với bộ test chức năng. Chạy khi máy rảnh, đặt biến RUN_PERF_TESTS=1:
  RUN_PERF_TESTS=1 python -m pytest test_rag_latency_perf.py -p no:flask -s
"""
import os
import tempfile
import time

import pytest

from app.rag.hybrid_fusion import HybridFusionRRF
from app.rag.pipeline import get_rag_pipeline
from app.rag.sync_index import sync_knowledge_index
from test_rag_accuracy import BENCHMARK_CASES

MAX_AVG_LATENCY_MS = 200.0

TEST_ENV = {
    "RAG_DATA_DIR": tempfile.mkdtemp(prefix="lavitree_rag_perf_"),
    "RAG_ALLOW_CSV_FALLBACK": "1",
    "TRANSFORMERS_OFFLINE": "1",
    "HF_HUB_OFFLINE": "1",
    "AGENT_DB_URL": None,
}


@pytest.mark.skipif(
    os.environ.get("RUN_PERF_TESTS") != "1",
    reason="Test hiệu năng: đặt RUN_PERF_TESTS=1 để chạy khi máy rảnh",
)
def test_hybrid_search_average_latency():
    assert sync_knowledge_index() > 0
    pipeline = get_rag_pipeline()
    pipeline.vector_retriever.search("warmup", top_k=2)

    latencies = []
    for case in BENCHMARK_CASES:
        for query in case["queries"]:
            started = time.perf_counter()
            HybridFusionRRF.fuse(
                pipeline.bm25_retriever.search(query, top_k=6),
                pipeline.vector_retriever.search(query, top_k=6),
                query,
                top_k=3,
            )
            latencies.append((time.perf_counter() - started) * 1000)

    avg_latency = sum(latencies) / len(latencies)
    print(f"[REPORT] Do tre trung binh: {avg_latency:.1f}ms (muc tieu <= {MAX_AVG_LATENCY_MS:.0f}ms)", flush=True)
    assert avg_latency <= MAX_AVG_LATENCY_MS, f"Độ trễ ({avg_latency:.1f}ms) vượt {MAX_AVG_LATENCY_MS:.0f}ms"
