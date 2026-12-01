# TASK-11: Quan sát Tác tử (Agent Observability), Lưu vết Bền vững, Prompt Versioning & Admin Waterfall Dashboard

* **Sprint**: Sprint 3
* **Phân hệ**: `backend/agent-service` | `frontend/web` | `frontend/web/nginx.conf`
* **Trạng thái**: `[x] DONE` *(Đạt đủ tiêu chí nghiệm thu; riêng môi trường EC2 thật chưa thử — kiểm lại sau deploy)*
* **Người phụ trách**: Trưởng nhóm / AI Agent
* **Độ ưu tiên**: `P0 - Bắt buộc cốt lõi` *(Chặng 1 — phải làm trước khi tối ưu RAG & Prompt)*
* **Nhánh Git đề xuất**: `feat/task-11-agent-observability`
* **Kế thừa học liệu**: `DAY13 (Monitoring-LLMOps)` — Structured Logging, PII Redaction, SLO/Metrics, Prompt Versioning & Waterfall Trace UI

---

## 1. BỐI CẢNH & MỤC TIÊU (CONTEXT & OBJECTIVES)

### Vấn đề hiện tại
- [trace_logger.py](../../backend/agent-service/app/agent/trace_logger.py) chỉ giữ tối đa **100 trace trong RAM** (restart container là mất toàn bộ dữ liệu) và ghi đè duy nhất 1 tệp `trace_waterfall.json`.
- Chưa có structured logging chuẩn schema, chưa tách bạch thống kê **TTFT / p50 / p95 latency / token in-out / tỷ lệ gọi tool / tỷ lệ kích hoạt PHI / tỷ lệ rơi về offline**.
- Chưa ghi nhận chi tiết **RAG retrieval diagnostics** (truy vấn vào RAG, điểm BM25 / Vector / RRF / Rerank của từng chunk trả về) nên không thể debug tại sao Lavi trả lời sai hoặc trích nguồn lệch.
- `prompts.py` là 1 chuỗi cứng không có mã phiên bản (`prompt_version`), không so sánh được chất lượng giữa các lần sửa prompt và không rollback được.
- Chưa có giao diện Admin (`/admin/observability`) để giám sát vận hành và trình diễn **Waterfall Chart** trực tiếp trước Hội đồng chấm đồ án.

### Mục tiêu
1. Xây dựng tầng **Observability & LLMOps** gọn nhẹ, bền vững (lưu trên volume `agent_data` dạng SQLite/JSONL xoay vòng — không ảnh hưởng quyền read-only của agent trên PostgreSQL chính).
2. Che lọc PII (SĐT, email, tọa độ nhạy cảm) trước khi ghi log (`pii.py`).
3. Thêm **Prompt Registry & Versioning** (`prompt_management.py`) gắn `prompt_version` vào mọi trace và cho phép đối chiếu/rollback.
4. Công bố API Admin đọc danh sách trace, chi tiết Waterfall và chỉ số SLO (`GET /api/v1/agent/observability/summary`, `GET /api/v1/agent/traces`, `GET /api/v1/agent/trace/{trace_id}`) bảo vệ bằng JWT `ADMIN` hoặc `X-Internal-Key`, mở proxy có kiểm soát qua Nginx.
5. Dựng màn hình **`/admin/observability`** trên Web Admin với thẻ chỉ số SLO, bộ lọc sự cố (lỗi / PHI / offline / chậm > 4.5s) và **Biểu đồ Waterfall Chart** trực quan hóa từng bước `Thought → RAG → MCP Tool → Guardrail → Generate`.

### Tài liệu tham chiếu
- Spec & Hợp đồng API: `docs/architecture/api-contracts.md` (Mục 4.1, 4.2)
- Quy chuẩn hệ thống: `.harness/AGENTS.md`, `.harness/workflow.md`
- Giao diện Admin: `docs/architecture/ui-ux.md`, `frontend/web/src/app/AdminShell.tsx`

---

## 2. ĐẶC TẢ KỸ THUẬT (SPECIFICATIONS)

### Danh sách file tác động
- `[Thêm mới]`: `backend/agent-service/app/observability/__init__.py`
- `[Thêm mới]`: `backend/agent-service/app/observability/pii.py` *(che SĐT VN, email, bearer token trước khi log)*
- `[Thêm mới]`: `backend/agent-service/app/observability/trace_store.py` *(lưu trace bền vững vào SQLite `traces.db` + JSONL structured log `agent_events.jsonl` xoay vòng. Biến `AGENT_DATA_DIR` hiện **chưa tồn tại** — thêm mới, mặc định trỏ về thư mục đang mount volume `agent_data` (`/app/app/data` trong container, xem `docker-compose.yml`), đặt file vào thư mục con `observability/` để không lẫn với `chroma_db`/`bm25_index.pkl`. SQLite bật `journal_mode=WAL`, ghi qua `asyncio.to_thread` để không chặn SSE)*
- `[Thêm mới]`: `backend/agent-service/app/observability/metrics.py` *(tính tổng lượt hỏi, p50/p95 latency, avg TTFT, error rate, offline fallback rate, PHI block rate, tổng input/output tokens, ước tính chi phí, trạng thái đạt/vượt ngưỡng SLO)*
- `[Thêm mới]`: `backend/agent-service/app/observability/prompt_registry.py` *(quản lý `prompt_version`, đọc từ `prompts/versions.yaml` hoặc registry trong code, hỗ trợ `ACTIVE_PROMPT_VERSION` qua env & rollback)*
- `[Chỉnh sửa]`: `backend/agent-service/app/agent/trace_logger.py` *(nối vào `trace_store`, bổ sung trường `prompt_version`, `model_name`, `ttft_ms`, `input_tokens`, `output_tokens`, `rag_diagnostics`, `is_offline_fallback`, `error_code`, `disease_code`)*
- `[Chỉnh sửa]`: `backend/agent-service/app/agent/react_agent.py` *(ghi thời gian thực từng pha, TTFT thật, input/output tokens từ `usage_metadata`, mã `prompt_version`, metadata RAG)*
- `[Chỉnh sửa]`: `backend/agent-service/app/agent/prompts.py` *(lấy system prompt qua `prompt_registry`, giữ nguyên export `AGRI_AGENT_SYSTEM_PROMPT` để tương thích ngược)*
- `[Chỉnh sửa]`: `backend/agent-service/app/main.py` *(mở rộng `GET /api/v1/agent/traces` cho JWT `ADMIN` có phân trang & bộ lọc; thêm `GET /api/v1/agent/observability/summary`, `GET /api/v1/agent/observability/prompts`)*
- `[Chỉnh sửa]`: `frontend/web/nginx.conf` *(hiện tại khối `location ^~ /api/v1/agent/ { return 404; }` **cố ý** chặn mọi route nội bộ của agent. Do modifier `^~` của Nginx luôn ưu tiên cao hơn mọi `location ~` regex, cần bỏ `^~` ở khối chặn thành `location /api/v1/agent/ { return 404; }` (vẫn dài hơn `location /api/` nên mọi route lạ như `/api/v1/agent/run`, `/internal/*` vẫn trả 404) và chỉ mở đúng các route bằng `location = /api/v1/agent/traces`, `location ~ ^/api/v1/agent/trace/[A-Za-z0-9_-]+$`, `location ~ ^/api/v1/agent/observability/(summary|prompts)$`. Luôn xóa header `X-User-*` và `X-Internal-Key` từ client)*
- `[Thêm mới]`: `frontend/web/src/pages/admin/AdminObservabilityPage.tsx` *(Dashboard SLO + bảng Trace + Drawer/Modal Waterfall Chart + tab Prompt Versions)*
- `[Chỉnh sửa]`: `frontend/web/src/app/router.tsx` & `frontend/web/src/app/AdminShell.tsx` *(thay `ComingSoonPage` tại `/admin/traces` bằng `AdminObservabilityPage`, thêm alias `/admin/observability` -> `/admin/traces` và cập nhật nhãn menu)*
- `[Thêm mới]`: `backend/agent-service/test_task11_observability.py`
- `[Chỉnh sửa]`: `docs/architecture/api-contracts.md` *(bổ sung hợp đồng endpoint observability)*

### Hợp đồng dữ liệu (API Contract & Schema)
> ⚠️ Các con số trong JSON mẫu dưới đây **chỉ minh họa kiểu dữ liệu**, không phải số đo. Không được chép vào báo cáo/WORKLOG như kết quả thực nghiệm (`.harness/AGENTS.md` mục 2.1).

1. **`GET /api/v1/agent/observability/summary?hours=24`** *(Auth: Bearer JWT `ADMIN` hoặc `X-Internal-Key`)*
```json
{
  "window_hours": 24,
  "active_prompt_version": "v1.0",
  "active_model": "gemini-3.5-flash-lite",
  "slo": {
    "target_latency_ms": 4500,
    "target_success_rate_pct": 98.0,
    "current_success_rate_pct": 99.1,
    "within_slo": true
  },
  "kpis": {
    "total_requests": 120,
    "p50_latency_ms": 1820.5,
    "p95_latency_ms": 3910.0,
    "avg_ttft_ms": 940.2,
    "tool_call_rate_pct": 88.3,
    "phi_block_count": 7,
    "offline_fallback_count": 1,
    "error_count": 1,
    "total_input_tokens": 142000,
    "total_output_tokens": 38500
  },
  "by_prompt_version": [
    {
      "prompt_version": "v1.0",
      "requests": 120,
      "p95_latency_ms": 3910.0,
      "offline_rate_pct": 0.83
    }
  ]
}
```

2. **`GET /api/v1/agent/traces?page=1&page_size=20&filter=all|phi|offline|error|slow&disease_code=...&prompt_version=...`** *(Auth: Bearer JWT `ADMIN` hoặc `X-Internal-Key`)*
```json
{
  "total": 120,
  "page": 1,
  "page_size": 20,
  "items": [
    {
      "trace_id": "tr-abc123",
      "conversation_id": "conv-xxx",
      "timestamp": "2026-12-01T02:30:00Z",
      "query_preview": "Cà chua bị đốm vòng mai thu hoạch phun thuốc gì?",
      "disease_code": "Tomato___Early_blight",
      "prompt_version": "v1.0",
      "model_name": "gemini-3.5-flash-lite",
      "ttft_ms": 880.0,
      "total_duration_ms": 2340.5,
      "input_tokens": 1250,
      "output_tokens": 310,
      "tools_called": ["lookup_disease_knowledge", "query_pesticide_store", "verify_phi_safety"],
      "guardrail_triggered": "HARVEST_BEFORE_PHI_VIOLATION",
      "is_offline_fallback": false,
      "status": "ok"
    }
  ]
}
```

3. **`GET /api/v1/agent/trace/{trace_id}`** *(Mở rộng giữ tương thích ngược SSOT 4.2)*
- Giữ toàn bộ khóa cũ (`trace_id`, `timestamp`, `total_duration_ms`, `total_tokens`, `steps`), bổ sung thêm: `query` (đã che PII), `prompt_version`, `model_name`, `ttft_ms`, `input_tokens`, `output_tokens`, `waterfall_steps`, `rag_diagnostics` (danh sách chunk với `source_id`, `source_title`, `unit_type`, `bm25_rank`, `vector_rank`, `rrf_score`, `rerank_score`), `safety_audit`, `is_offline_fallback`.

### Xử lý tình huống biên (Edge Cases & Bảo mật)
- **Không làm lỗi luồng Chat nếu ghi trace gặp sự cố đĩa**: Mọi thao tác ghi SQLite/JSONL bọc `try/except`, lỗi ghi chỉ cảnh báo log, tuyệt đối không làm gãy SSE stream của nông dân.
- **Bảo mật PII & RBAC**: Che SĐT Việt Nam (`0[35789]\d{8}`), email và JWT trước khi lưu `query` hoặc log JSONL; `FARMER` / Guest gọi `/api/v1/agent/traces` hoặc `/observability/*` bắt buộc nhận `401/403`.
- **Chống tràn ổ đĩa EC2**: Giữ tối đa `MAX_STORED_TRACES` (mặc định 5.000 bản ghi gần nhất) và xoay vòng log JSONL (`RotatingFileHandler`, tối đa 10MB x 3 file).
- **Lưu trữ dữ liệu người dùng có thời hạn**: Câu hỏi của nông dân là dữ liệu cá nhân; ngoài che PII, đặt `TRACE_RETENTION_DAYS` (mặc định 30) và xóa trace quá hạn khi khởi động/định kỳ. Không lưu `user_id` dạng thô vào trace — chỉ lưu `conversation_id` hoặc hash.
- **Tương thích ngược `GET /api/v1/agent/traces`**: Endpoint hiện trả `{"traces": [...]}` và chỉ nhận `X-Internal-Key`; nếu đổi sang khung phân trang `{total, page, items}` phải rà các nơi đang gọi (script/test) và cập nhật cùng commit.
- **Không lộ `full_text` qua API trace**: Mọi `tool_output` và `rag_diagnostics` đi qua `clean_payload_for_client`.

---

## 3. KẾ HOẠCH BẺ NHỎ THỰC THI (COOKING PHASES)

- [x] **Pha 1 (Backend Foundation)**: Tạo module `app/observability/` gồm `pii.py`, `trace_store.py` (SQLite trên `agent_data` + JSONL structured log), `metrics.py`, `prompt_registry.py`.
- [x] **Pha 2 (Instrumentation)**: Tích hợp vào `trace_logger.py`, `react_agent.py`, `prompts.py` để ghi đủ TTFT, token in/out, `prompt_version`, `rag_diagnostics`, `safety_audit` mà không tăng độ trễ đáng kể (< 5ms).
- [x] **Pha 3 (API & Nginx)**: Cập nhật `app/main.py` (endpoints `summary`, `traces`, `trace/{id}`, `prompts`) và `frontend/web/nginx.conf` (proxy an toàn, chặn header `X-User-*` & `X-Internal-Key`, bỏ `^~` ở khối chặn `/api/v1/agent/` để khớp regex chặt).
- [x] **Pha 4 (Admin UI)**: Dựng `AdminObservabilityPage.tsx` & `TraceWaterfallModal.tsx` (4 thẻ KPI SLO, bộ lọc sự cố, bảng trace phân trang, modal **Waterfall Chart** SVG không inline style + bảng soi chunk RAG + tab xem `prompt_version`), nối vào `router.tsx` (`/admin/traces` + alias `/admin/observability`) & `AdminShell.tsx`.
- [x] **Pha 5 (Verify & Docs)**: Viết và chạy `test_task11_observability.py`, kiểm tra hồi quy `test_task08_streaming_trace.py`, `test_react_guardrails.py`, `test_task25_rich_cards.py`, build frontend (`npm run build`), cập nhật `docs/architecture/api-contracts.md`.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG (ACCEPTANCE CRITERIA & RECEIPTS)

- [x] Restart `agent-service` xong vẫn đọc lại được 100% các trace trước đó từ `traces.db` *(xác minh bằng `test_trace_store_persistence_and_pruning` & `test_chat_persists_trace_with_rag_diagnostics_and_survives_memory_clear`)*.
- [x] Từ Internet (qua nginx): `/api/v1/agent/run`, `/internal/reindex` vẫn trả 404/không proxy; `/api/v1/agent/traces` không token → 401, token `FARMER` → 403, token `ADMIN` → 200 *(kiểm bằng container nginx dùng đúng `nginx.conf` + `nginx-core-proxy.conf` của repo, agent-service chạy cục bộ; 20/20 ca PASS, xem Receipts mục 3)*.
- [x] `pytest test_task11_observability.py` đạt 100% PASS (kiểm thử PII redaction, SQLite persistence, xoay vòng dung lượng, tính p50/p95/SLO, phân quyền 401/403 với khách/`FARMER`, 200 với `ADMIN`/`X-Internal-Key`, prompt versioning & rollback).
- [x] Các test hồi quy `test_task08_streaming_trace.py`, `test_react_guardrails.py`, `test_task25_rich_cards.py` PASS 100%.
- [x] Frontend `npm run build` (`tsc && vite build`) thành công 0 lỗi (`AdminObservabilityPage` 30.74 kB, 0 mã màu hex, 0 inline style).
- [x] Bằng chứng kiểm thử (Receipts):
  ```text
  # 1. Agent Service Pytest (58/58 PASS):
  $ python -m pytest test_task11_observability.py test_task08_streaming_trace.py test_react_guardrails.py test_task25_rich_cards.py -v
  ======================= 58 passed, 2 warnings in 21.60s =======================

  # 2. Frontend Web Build (0 Error):
  $ npm run build
  ✓ 2165 modules transformed.
  dist/assets/AdminObservabilityPage-C7LNVSOf.js  30.74 kB │ gzip: 7.70 kB
  ✓ built in 11.70s

  # 3. Kiểm tra qua Nginx thật (2026-12-01, Claude review): container nginx:alpine mount đúng
  #    frontend/web/nginx.conf + nginx-core-proxy.conf, upstream agent-service -> agent chạy cục bộ :8001
  #    (JWT/khóa nội bộ là secret test sinh ngẫu nhiên; không khởi động Core/Postgres).
  $ docker exec lavi-t11-nginx nginx -t
  nginx: configuration file /etc/nginx/nginx.conf test is successful
  $ python check_nginx.py matrix      # gọi qua 127.0.0.1:18080
  [PASS] No token: GET /api/v1/agent/traces -> 401
  [PASS] FARMER token: GET /api/v1/agent/traces -> 403
  [PASS] ADMIN token: GET /api/v1/agent/traces?page=1&page_size=5 -> 200
  [PASS] ADMIN summary / prompts -> 200 ; FARMER summary -> 403
  [PASS] No token trace detail -> 401 ; ADMIN unknown trace -> 404 (JSON từ agent)
  [PASS] Spoof X-Internal-Key (secret thật) từ Internet -> 401   (gọi thẳng agent cùng key -> 200: nginx đã xóa header)
  [PASS] Spoof X-User-Id/X-User-Role ADMIN -> 401
  [PASS] POST/GET /api/v1/agent/run -> 404 (nginx, không proxy)
  [PASS] /agent/foo, /observability/debug, /observability/summary/x, /trace/..%2Frun, /trace/a/b, /traces/ -> 404
  [PASS] POST /internal/reindex -> 405 (file tĩnh, không proxy)
  RESULT: 20/20 PASS
  $ (restart agent-service, cùng AGENT_DATA_DIR) python check_nginx.py persist
  total traces after restart: 1
  query_preview: Cà chua bị mốc sương, gọi [REDACTED_PHONE] nhé | status: error | error_code: CIRCUIT_OPEN_OR_UNAVAILABLE
  [PASS] ADMIN trace detail -> 200
  # SĐT gốc không xuất hiện trong agent_events.jsonl và trace_waterfall.json (grep = 0).
  # Chưa thử trên EC2 thật.
  ```

---

## 5. NHẬT KÝ THỰC HIỆN (EXECUTION NOTES)
- *2026-12-01*: Lập phiếu giao việc chi tiết theo kế thừa `DAY13 (Monitoring-LLMOps)` và `.harness/task-template.md`.
- *2026-12-01 (triển khai)*: Hoàn tất 5 pha trên nhánh `feat/task-11-agent-observability`. Thay thế trang `ComingSoonPage` sẵn có tại `/admin/traces` (kèm redirect `/admin/observability` → `/admin/traces`), dùng SVG cho thanh tiến trình Waterfall để tuân thủ tuyệt đối quy định không inline style / không mã màu hex trong `.tsx`. Đã sửa bẫy ưu tiên `^~` trong `frontend/web/nginx.conf`. Còn kiểm thử qua Nginx container thật khi deploy.
- *2026-12-01 (review & nghiệm thu nginx)*: Claude review code, sửa commit `2ff311e` (khôi phục BOM snapshot EF, chú thích TTFT); chạy nghiệm thu qua nginx thật 20/20 PASS + trace sống sót sau restart + PII được che trên đĩa. Khuyến nghị (chưa làm): lồng các location regex observability vào trong khối `location ^~ /api/v1/agent/` để regex mới thêm sau này không vô tình mở route agent.
