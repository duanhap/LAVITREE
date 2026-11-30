# TASK-33: Chuẩn hóa Production RAG Pipeline (Contextual Enrichment, Intent Routing, Source Diversity & Reranking)

* **Sprint**: Sprint 3
* **Phân hệ**: `backend/agent-service`
* **Trạng thái**: `[ ] PENDING`
* **Người phụ trách**: Trưởng nhóm / AI Agent
* **Độ ưu tiên**: `P0 - Bắt buộc cốt lõi` *(Chặng 2 — thực hiện ngay sau TASK-11 để đo trực tiếp trước/sau trên Observability)*
* **Nhánh Git đề xuất**: `feat/task-33-production-rag-pipeline`
* **Phụ thuộc**: `TASK-11` *(khuyến nghị xong trước để soi điểm BM25/Vector/RRF/Rerank trên từng truy vấn)*
* **Kế thừa học liệu**: `DAY18 (ProductionRAG)` — Module 2 (Hybrid Search), Module 3 (Cross-Encoder Reranking), Module 5 (Contextual Enrichment)

---

## 1. BỐI CẢNH & MỤC TIÊU (CONTEXT & OBJECTIVES)

### Vấn đề hiện tại
- RAG hiện tại (`app/rag/pipeline.py` + `hybrid_fusion.py`) mới chỉ thực hiện BM25 + ChromaDB (`BAAI/bge-m3`) + RRF cố định rồi lấy thẳng `top_k=4`:
  1. **Thiếu ngữ cảnh ở cấp chunk**: Đoạn văn nguyên văn (ví dụ *"Phun định kỳ 7 ngày/lần..."*) khi tách rời bài báo không chứa tên cây trồng/tên bệnh/nhãn mục → dễ khớp nhầm giữa các bệnh khác nhau khi người dùng hỏi tự do không truyền `disease_code`.
  2. **Không nhận diện ý định theo mục tri thức (`unit_type`)**: Nông dân hỏi *"triệu chứng nhận biết"* nhưng RRF có thể đẩy 3 đoạn `TREATMENT` lên trên `SYMPTOMS`.
  3. **Dồn nhiều đoạn từ cùng 1 bài viết**: Dễ trả về 3–4 chunk cùng 1 URL (làm giảm đa dạng nguồn đối chứng và gây lặp trích dẫn).
  4. **Thiếu tầng Reranking & Ngưỡng cắt rác (`min_score`)**: Không có bộ chấm điểm chéo `(query, passage)` để loại bỏ các đoạn điểm thấp khi câu hỏi nằm ngoài vùng tri thức đã nạp.
  5. *(Ngoài phạm vi TASK-33 — tách sang bước sau)*: Các bài cẩm nang chuẩn biên tập (`HandbookDiseases`, TASK-27) chưa được đối chiếu/ưu tiên ngữ cảnh bổ trợ khi truy xuất; TASK-33 tập trung hoàn thiện pipeline 4 tầng trên nguồn tri thức nguyên văn `KnowledgeSources`.

### Mục tiêu
Nâng cấp lõi RAG trong `backend/agent-service/app/rag/` thành **Production RAG Pipeline 4 tầng**:
1. **Tầng 1 — Contextual Prepend Enrichment** (offline lúc `reindex`, 0 gọi LLM, 0 tốn chi phí): Gắn tiền tố ngữ cảnh chuẩn cấu trúc vào text đánh index (giữ nguyên `evidence_text` gốc khi trích dẫn theo Điều 25 Luật SHTT!).
2. **Tầng 2 — Query Intent & Hybrid Retrieval (`top_k=12`)**: Nhận diện ý định câu hỏi (`SYMPTOMS` / `CAUSE_CONDITIONS` / `PREVENTION` / `TREATMENT` / `SUMMARY`) để cộng trọng số `unit_type` phù hợp + mở rộng từ điển từ khóa nông nghiệp cho dynamic weighting BM25/Vector.
3. **Tầng 3 — Cross-Encoder Reranking + Score Threshold**: Chấm điểm lại top-12 bằng Cross-Encoder đa ngữ (cấu hình được qua env `RAG_RERANKER_ENABLED`, `RAG_RERANKER_MODEL`, có fallback an toàn theo RAM EC2 8GB), lọc bỏ chunk dưới ngưỡng `RAG_MIN_RERANK_SCORE`.
4. **Tầng 4 — Source Diversity & Diagnostics**: Giới hạn tối đa `MAX_CHUNKS_PER_SOURCE` (mặc định 2 đoạn/URL trừ khi chỉ có duy nhất 1 nguồn cho bệnh đó) và xuất đầy đủ `rag_diagnostics` cho `TASK-11` quan sát.

### Tài liệu tham chiếu
- Spec & Hợp đồng: `docs/architecture/api-contracts.md`, `docs/architecture/system-design.md`
- Luật trích dẫn nguyên văn: Điều 25 Luật SHTT (tuyệt đối không sửa `evidence_text` trả về làm citation)

---

## 2. ĐẶC TẢ KỸ THUẬT (SPECIFICATIONS)

### Danh sách file tác động
- `[Thêm mới]`: `backend/agent-service/app/rag/enrichment.py` *(hàm `build_indexed_text(record)`: ghép `[Cây trồng: ... | Bệnh: ... | Mục: ... | Nguồn: ...]\n{evidence_text}` chỉ dùng cho BM25 & embedding; không làm thay đổi `record.evidence_text` gốc)*
- `[Thêm mới]`: `backend/agent-service/app/rag/intent_router.py` *(phân loại ý định câu hỏi tiếng Việt → `target_unit_types` & `is_chemical_focus`, trích xuất gợi ý cây trồng/bệnh khi `disease_code` rỗng)*
- `[Thêm mới]`: `backend/agent-service/app/rag/reranker.py` *(lớp `CrossEncoderReranker` dùng `sentence_transformers.CrossEncoder` tránh lỗi `FlagEmbedding` như bài học `DAY18/m3_rerank.py`; hỗ trợ tắt/bật bằng env `RAG_RERANKER_ENABLED` và cơ chế lazy-load + thread lock; hỗ trợ `min_score` cutoff)*
- `[Chỉnh sửa]`: `backend/agent-service/app/rag/bm25_retriever.py` & `vector_retriever.py` *(đánh index bằng `build_indexed_text(record)`, trả về đầy đủ điểm gốc + rank để ghi diagnostics)*
- `[Chỉnh sửa]`: `backend/agent-service/app/rag/hybrid_fusion.py` *(áp dụng `unit_type_boost`, `max_chunks_per_url` diversity filter để tránh 1 bài chiếm hết top-k khi có nhiều nguồn)*
- `[Chỉnh sửa]`: `backend/agent-service/app/rag/pipeline.py` *(ghép pipeline 4 tầng: Intent Router → Hybrid top-12 → Reranker + Score Threshold → Source Diversity top-k → đính kèm `diagnostics`)*
- `[Chỉnh sửa]`: `backend/agent-service/app/rag/schema.py` *(thêm trường `rerank_score: Optional[float]`, `diagnostics: Optional[Dict[str, Any]]` vào `RetrievalChunk` / `RetrievalResult`)*
- `[Chỉnh sửa]`: `backend/agent-service/app/rag/pipeline.py` *(bỏ dict hardcode `DISEASE_NAME_MAP` 5 bệnh (dòng ~72, chỉ dùng để hiển thị `disease_name` trong kết quả); thay bằng tên lấy từ chính `KnowledgeRecord.disease_name` / `plant_name` đã có sẵn trong chỉ mục — `sync_index.py` đã đọc `PlantName`, `DiseaseName` từ `KnowledgeSources` nên **không** cần truy vấn thêm bảng `Diseases`)*
- `[Chỉnh sửa]`: `backend/agent-service/app/rag/sync_index.py` *(chỉ khi cần: kiểm tra bản ghi thiếu `PlantName`/`DiseaseName` và log cảnh báo; giữ nguyên kết nối read-only)*
- `[Chỉnh sửa]`: `backend/agent-service/Dockerfile` *(nếu bật reranker offline: tải trước trọng số model reranker bằng `snapshot_download` không nạp RAM, kiểm tra giới hạn RAM/đĩa EC2 8GB/40GB)*
- `[Thêm mới]`: `backend/agent-service/test_task33_production_rag.py`

### Hợp đồng dữ liệu (Internal Diagnostics Schema)
```json
{
  "disease_code": "Tomato___Early_blight",
  "disease_name": "Bệnh đốm vòng cà chua",
  "diagnostics": {
    "detected_intents": ["SYMPTOMS"],
    "is_chemical_focus": false,
    "bm25_candidates": 8,
    "vector_candidates": 8,
    "fused_candidates": 11,
    "reranker_enabled": true,
    "reranker_latency_ms": null,
    "filtered_below_threshold": 2,
    "diversity_deduped": 1,
    "final_chunks": [
      {
        "source_id": "...",
        "unit_type": "SYMPTOMS",
        "rrf_score": null,
        "rerank_score": null,
        "source_url": "https://..."
      }
    ]
  }
}
```
*(Chỉ là schema; số đo thật sinh ra khi chạy pipeline.)*

### Cờ bật/tắt từng tầng (bắt buộc — TASK-34 cần để chạy `baseline` vs `production`)
- `RAG_ENRICHMENT_ENABLED`, `RAG_INTENT_BOOST_ENABLED`, `RAG_RERANKER_ENABLED`, `RAG_DIVERSITY_ENABLED` (mặc định `true`). Tắt hết = hành vi RAG hiện tại.
- Bật/tắt `RAG_ENRICHMENT_ENABLED` làm thay đổi text đánh index → cần chạy lại `reindex` (BM25 + Chroma) khi đổi cờ này; ghi rõ trong log.

### Xử lý tình huống biên (Edge Cases & Bảo vệ Tài nguyên EC2)
- **Giới hạn RAM EC2** *(xác nhận lại loại máy & RAM thực tế trước khi chọn model)*:
  - Comment trong `backend/agent-service/Dockerfile` ghi nạp `bge-m3` cần khoảng 2.5GB RAM. Một reranker cỡ lớn (vd `BAAI/bge-reranker-v2-m3`) có thể tốn RAM tương đương — **`[Chưa đo]`**, bắt buộc đo bằng `docker stats` trước/sau khi bật.
  - Mặc định chọn reranker nhẹ (vd `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1`) qua env `RAG_RERANKER_MODEL`; chỉ đổi sang model lớn khi số đo thật cho thấy còn dư RAM và latency đạt ngưỡng. Mọi con số RAM/latency của model trong phiếu này là **ước lượng, chưa đo**.
  - Reranker là tác vụ CPU nặng; agent chạy 1 worker uvicorn → phải gọi qua threadpool (`run_in_threadpool` / `asyncio.to_thread`) để không chặn event loop của SSE chat.
- **Bảo toàn nguyên văn (Điều 25 Luật SHTT)**: Tiền tố ngữ cảnh `[Cây trồng: ...]` chỉ dùng lúc tính điểm BM25/Vector/Rerank; `chunk.text` và `citation.excerpt` bắt buộc giữ 100% nguyên văn `record.evidence_text`.
- **Tránh trả rỗng giả khi ngưỡng cắt quá gắt**: Nếu có `disease_code` khớp chính xác và có ứng viên hợp lệ nhưng mọi ứng viên đều sát ngưỡng, giữ lại top-1 có điểm cao nhất kèm cờ `low_confidence_retrieval: true` thay vì nói "không có dữ liệu" sai sự thật; ngược lại với truy vấn ngoài miền (không có `disease_code`), cắt sạch khi dưới ngưỡng.
- **Chỉ có 1 nguồn cho bệnh đó**: Bộ lọc `max_chunks_per_url` chỉ ưu tiên nguồn khác trước (2 vòng chọn: vòng 1 mỗi URL tối đa 2 chunk; vòng 2 nếu chưa đủ `top_k` thì bổ sung các chunk tốt nhất còn lại) — không làm hụt ngữ cảnh khi bệnh chỉ mới nạp 1 bài báo.

---

## 3. KẾ HOẠCH BẺ NHỎ THỰC THI (COOKING PHASES)

- [ ] **Pha 1**: Bỏ dict `DISEASE_NAME_MAP` 5 bệnh trong `pipeline.py`, lấy tên cây/bệnh từ `KnowledgeRecord`; tạo `enrichment.py` (Contextual Prepend không chạm `evidence_text`).
- [ ] **Pha 2**: Viết `intent_router.py` nhận diện mục hỏi (`SYMPTOMS`, `CAUSE_CONDITIONS`, `PREVENTION`, `TREATMENT`, `SUMMARY`) và nâng cấp `hybrid_fusion.py` thêm `unit_type` boost + diversity 2 vòng chọn.
- [ ] **Pha 3**: Viết `reranker.py` (hỗ trợ Cross-Encoder đa ngữ cấu hình qua env + benchmark latency & RAM trên CPU) và tích hợp vào `pipeline.py` kèm `diagnostics`.
- [ ] **Pha 4**: Kết nối `diagnostics` của RAG vào `trace_logger` (từ `TASK-11`) để Admin soi trực tiếp từng chunk & điểm số trên `/admin/observability`.
- [ ] **Pha 5**: Viết `test_task33_production_rag.py` và chạy đo kiểm thực tế (Recall@4, MRR, latency reranker, RAM peak).

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG (ACCEPTANCE CRITERIA & RECEIPTS)

- [ ] `pytest test_task33_production_rag.py` PASS 100%:
  - Kiểm tra Contextual Prepend không làm thay đổi `citation.excerpt` nguyên văn.
  - Kiểm tra câu hỏi triệu chứng ưu tiên trả `SYMPTOMS` cao hơn `TREATMENT`.
  - Kiểm tra câu hỏi có nhiều nguồn không bị 1 URL chiếm trọn cả 4 slot; câu hỏi chỉ có 1 nguồn vẫn trả đủ chunk.
  - Kiểm tra Reranker cải thiện thứ hạng đoạn đúng trên bộ ca thử nghiệm và tôn trọng cờ `RAG_RERANKER_ENABLED=false`.
- [ ] `pytest test_rag_accuracy.py` hồi quy PASS 100%.
- [ ] Ghi nhận số liệu đo thật (không bịa): thời gian trung bình 1 lượt retrieval + rerank (mục tiêu $\le 500$ms trên CPU) và mức dùng RAM của process.
- [ ] Bằng chứng kiểm thử (Receipts):
  ```text
  [Chưa thực hiện — chạy ở Chặng 3 Verify]
  Lệnh dự kiến:
  - pytest backend/agent-service/test_task33_production_rag.py backend/agent-service/test_rag_accuracy.py
  ```

---

## 5. NHẬT KÝ THỰC HIỆN (EXECUTION NOTES)
- *2026-12-01*: Lập phiếu giao việc chi tiết kế thừa `DAY18 (ProductionRAG)` và `.harness/task-template.md`.
