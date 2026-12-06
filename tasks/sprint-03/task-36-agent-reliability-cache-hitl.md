# TASK-36: Gia cố Độ tin cậy Tác tử (Gemini Retry Backoff + PHI-Safe Cache — DAY25) & Luồng Phê duyệt Phác đồ HITL Chuyên gia (DAY27)

* **Sprint**: Sprint 3
* **Phân hệ**: `backend/agent-service` | `backend/core-api` | `frontend/web`
* **Trạng thái**: `[/] IN PROGRESS`
* **Người phụ trách**: Trưởng nhóm / AI Agent
* **Độ ưu tiên**: `P1 - Hoàn thiện chất lượng vận hành & điểm nhấn bảo vệ`
* **Nhánh Git**: `feat/task-36-agent-reliability-cache-hitl`
* **Phụ thuộc**: `TASK-11` (Observability), `TASK-14` (Persistent Memory), `TASK-34` (Eval Guardrails)
* **Kế thừa học liệu**: `DAY25` (Circuit Breakers, Retry Backoff & Caching) + `DAY27` (Human-in-the-Loop Approval Audit Workflow)

---

## 1. BỐI CẢNH & MỤC TIÊU (CONTEXT & OBJECTIVES)

### Vấn đề hiện tại
1. **Chưa có Retry nhất thời cho Gemini (`gemini_client.py`)**: Khi Google Gemini trả `429 RESOURCE_EXHAUSTED` hoặc `503 UNAVAILABLE` chớp nhoáng, `ReActAgent` rơi ngay về chế độ Offline IPM Cache mà không thử lại ngắn với Exponential Backoff + Jitter.
2. **Chưa có tầng Cache an toàn PHI cho câu hỏi lặp lại**: Các câu hỏi thuần kiến thức lặp lại nhiều lần (ví dụ *"Triệu chứng bệnh mốc sương cà chua?"*) đều phải gọi lại Gemini từ đầu (mất 3–6 giây và tốn quota).
3. **Nhãn `[DRAFT_RECOMMENDATION]` mới là cảnh báo tĩnh**: Nông dân chưa có nút gửi trực tiếp phác đồ nháp của Lavi sang Kỹ sư nông nghiệp (`/admin/escalations`) để xác nhận, chỉnh sửa hoặc từ chối kèm nhật ký kiểm toán (Audit Trail).

### Mục tiêu
1. **Reliability & PHI-Safe Cache (`DAY25`)**:
   - Bổ sung cơ chế **Retry với Exponential Backoff + Jitter** trong `gemini_client.py` chỉ cho lỗi nhất thời (`429/500/503/Timeout/ConnectionError`), fail-fast với lỗi input/auth (`400/401/403/422`).
   - Xây dựng module `app/agent/response_cache.py` (LRU + TTL, mặc định 15 phút): khóa cache tách chặt theo `(normalized_query, disease_code, harvest_days_left, location, prompt_version, model_name)` để **tuyệt đối không trả nhầm PHI**; chỉ cache lượt đầu không dùng thời tiết/hồ sơ cá nhân/ảnh/offline; tự động xóa cache khi Admin reindex tri thức.
2. **Luồng Phê duyệt Phác đồ HITL có Audit Trail (`DAY27`)**:
   - Tạo bảng `ChatPlanApprovals` (EF Core Migration) + `PlanApprovalsController.cs` với kiểm tra chống IDOR (`UserId` từ JWT) và `AuditLogJson` append-only (`SUBMITTED → APPROVED / MODIFIED / REJECTED`).
   - Nâng cấp `ChatMessageItem.tsx` & `ChatPage.tsx`: nút **"Gửi Kỹ sư xác nhận phác đồ"** ngay trên tin nhắn nháp của Lavi (cho user đăng nhập) + hiển thị trực tiếp trạng thái & phác đồ chính thức sau khi Kỹ sư duyệt.
   - Mở rộng `/admin/escalations` (`AdminEscalationsPage.tsx`) thêm tab **"Phác đồ AI Lavi chờ duyệt (HITL)"** để Kỹ sư phê duyệt, điều chỉnh hoặc từ chối phác đồ kèm xem nhật ký kiểm toán.

### Tài liệu tham chiếu
- Database Schema: `docs/architecture/database-schema.md`
- API Contracts: `docs/architecture/api-contracts.md`

---

## 2. ĐẶC TẢ KỸ THUẬT (SPECIFICATIONS)

### Danh sách file tác động
- `[Thêm mới]`: `backend/agent-service/app/agent/response_cache.py` *(PHI-Safe LRU+TTL Response Cache)*
- `[Chỉnh sửa]`: `backend/agent-service/app/agent/gemini_client.py` *(Exponential Backoff + Jitter Retry)*
- `[Chỉnh sửa]`: `backend/agent-service/app/agent/react_agent.py` *(Tích hợp cache lookup/store + ghi trace `CACHE_HIT`)*
- `[Chỉnh sửa]`: `backend/agent-service/app/rag/reindex_worker.py` *(Tự động invalidate response cache khi reindex tri thức)*
- `[Thêm mới]`: `backend/core-api/src/Lavitree.Domain/Entities/ChatPlanApproval.cs`
- `[Chỉnh sửa]`: `backend/core-api/src/Lavitree.Infrastructure/Persistence/LavitreeDbContext.cs` + EF Core Migration mới
- `[Thêm mới]`: `backend/core-api/src/Lavitree.Api/Controllers/PlanApprovalsController.cs`
- `[Thêm mới]`: `frontend/web/src/features/chat/planApprovalApi.ts`
- `[Chỉnh sửa]`: `frontend/web/src/features/chat/types.ts`, `ChatMessageItem.tsx`, `frontend/web/src/pages/ChatPage.tsx`, `frontend/web/src/pages/admin/AdminEscalationsPage.tsx`
- `[Chỉnh sửa]`: `docs/architecture/database-schema.md`, `docs/architecture/api-contracts.md`, `docker-compose.yml`
- `[Thêm mới]`: `backend/agent-service/test_task36_reliability_cache.py`

### Xử lý tình huống biên (Edge Cases & An toàn)
- **Không bao giờ trả nhầm PHI qua Cache**: `harvest_days_left` (`None` -> `"UNKNOWN"`, số nguyên -> giữ nguyên giá trị) nằm bắt buộc trong khóa SHA-256; lượt hỏi có `check_weather_risk`, `lookup_farmer_history`, `image_context`, `history` nhiều lượt hoặc `is_offline_fallback` tuyệt đối không được cache.
- **Retry không gây treo lâu**: Tối đa 2 lần thử lại (`GEMINI_MAX_RETRIES=2`), backoff ngắn (`0.6s`, `1.2s` + jitter nhỏ); lỗi `400/401/403/422` ném ngay không retry.
- **Chống IDOR & chống gửi trùng phiếu HITL**: `POST /api/v1/plan-approvals` idempotent theo `(UserId, ConversationId, TraceId)` khi có `TraceId`; `GET /api/v1/plan-approvals/my` chỉ trả phiếu của chính `UserId` từ JWT; `GET/PATCH` duyệt chỉ mở cho `AdminOnly`.

---

## 3. KẾ HOẠCH BẺ NHỎ THỰC THI (COOKING PHASES)

- [x] **Pha 1 (DAY25 Reliability & Cache)**: Triển khai Exponential Backoff + Jitter + Retry Budget (`GEMINI_RETRY_BUDGET_SECONDS=8`, không retry timeout/`DEADLINE_EXCEEDED`, khớp mã HTTP có ngữ cảnh — BUG-303) trong `gemini_client.py`, tạo `response_cache.py`, tích hợp vào `react_agent.py` (kèm snapshot `disease_code`/`location`/`harvest_days_left`/`is_draft_recommendation` vào `assistant_metadata`), `reindex_worker.py` & `banned_registry.py` (tự xóa cache khi danh mục chất cấm đổi — NIT-305), cập nhật `conftest.py` & `docker-compose.yml`, viết 13 unit tests `test_task36_reliability_cache.py`.
- [x] **Pha 2 (DAY27 Core API HITL)**: Tạo entity `ChatPlanApproval` (kèm `RowVersion` ánh xạ `xmin`), cập nhật `LavitreeDbContext.cs` (Unique Index `UX_ChatPlanApprovals_User_Conv_Trace`), sinh EF Core Migration `20261206074540_AddChatPlanApprovals` (100% additive — chỉ tạo bảng `ChatPlanApprovals` và 4 chỉ mục), xây dựng `PlanApprovalsController.cs` đối chiếu toàn bộ nội dung/PHI từ `ChatSessions`/`ChatMessages` đã lưu (BUG-301), bắt `23505` idempotent (BUG-302), chống duyệt đè bằng `PENDING` + `xmin` `409 Conflict` (NIT-304), rate limit `plan_approval_policy` 10/10p + trần 20 phiếu `PENDING` (NIT-306).
- [x] **Pha 3 (DAY27 Web UI)**: Tạo `planApprovalApi.ts` (chỉ gửi `conversation_id`, `trace_id`, `farmer_notes`), cập nhật `types.ts` & `useAgentChat.ts` (lưu `trace_id` trên tin nhắn live), nâng cấp `ChatMessageItem.tsx` + `ChatPage.tsx` (bỏ mã phiên giả `conv-${Date.now()}`, chỉ hiện nút gửi duyệt khi có `conversation_id` thật và `trace_id`), thêm Tab HITL + xem Audit Trail read-only sau khi chốt trên `AdminEscalationsPage.tsx`.
- [x] **Pha 4 (Verify & Docs)**: Đồng bộ nhánh theo `origin/main` (`a0406e8`), đồng bộ `database-schema.md`, `api-contracts.md`, chạy 10 file `pytest` + `dotnet build` + `npm run build` + `npm test`, ghi nhận bằng chứng thật.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG (ACCEPTANCE CRITERIA & RECEIPTS)

- [x] `pytest backend/agent-service/test_task36_reliability_cache.py` + hồi quy 9 file `agent-service` PASS 100% (152/152).
- [x] `dotnet build backend/core-api/Lavitree.sln --no-restore` PASS 0 lỗi.
- [x] `npm --prefix frontend/web run build` (`tsc && vite build`) PASS 0 lỗi & `npm --prefix frontend/web test` PASS 10/10.
- [x] Áp migration `20261206074540_AddChatPlanApprovals` và kiểm thử E2E trên **DB test cục bộ (`postgres:16-alpine` Docker tạm tại `127.0.0.1:15432`, đã xóa sau test; cấm áp lên Supabase trước khi merge PR)**: **6/6 kịch bản Pha 4 PASS** (chưa click thủ công trình duyệt Web).
- [x] Bằng chứng kiểm thử (Receipts):
  ```text
  1) Pha 4 E2E trên Postgres 16 Docker cục bộ + Core API thật (127.0.0.1:5099):
     [MIGRATION] Applied on local Postgres: 20261206074540_AddChatPlanApprovals
     [STEP 1 PASS] BUG-301: 201 Created, tampered client fields ignored (PHI=3, Draft matched DB); Non-draft=400
     [STEP 2 PASS] Anti-IDOR/Probing: fake trace=404, other user conv=404, Farmer B /my total=0
     [STEP 3 PASS] BUG-302 Concurrency: 5 parallel POSTs -> statuses=[200, 200, 201, 200, 200], unique_ids=1, DB COUNT(*)=1
     [STEP 4 PASS] NIT-304: Review 1=200 (audit=2), Re-review=409, Concurrent race=[200, 409], Farmer /my sees MODIFIED official plan
     [STEP 5 PASS] NIT-306: Rate limit 429 triggered & 20-PENDING cap=429
     [STEP 6 PASS] Agent Cache Hit + PHI Isolation (calls=2) & 503 Retry Budget Offline Fallback in 1.52s (< 3.0s, retry_count=1)

  2) Agent Service (10 test suites: task36 [13/13] + task14 + task32 + task34 + task11 + task08 + task25 + task33 + react_guardrails + task19):
     152 passed, 3 warnings in 30.21s

  3) Core API (dotnet build backend/core-api/Lavitree.sln --no-restore):
     Build succeeded. 1 Warning(s) (CS8602 có sẵn tại LavitreeDbContextSeeder.cs), 0 Error(s), 7.35s

  4) Frontend Web:
     - npm --prefix frontend/web run build (tsc && vite build): built in 7.73s (0 errors)
     - npm --prefix frontend/web test: 10 passed, 0 failed (141.6ms)
  ```

---

## 5. NHẬT KÝ THỰC HIỆN (EXECUTION NOTES)
- *2026-12-06*: Khởi tạo phiếu giao việc `TASK-36` trên nhánh `feat/task-36-agent-reliability-cache-hitl`.
- *2026-12-06*: Hoàn tất triển khai toàn bộ 4 pha ban đầu (148/148 pytest).
- *2026-12-06 (Sau review TASK-37)*: Fast-forward nhánh lên `origin/main` (`a0406e8`), khắc phục dứt điểm BUG-301, BUG-302, BUG-303, NIT-304, NIT-305, NIT-306; sinh lại migration `20261206074540_AddChatPlanApprovals` có unique index và `xmin`; đồng bộ Agent lưu snapshot ngữ cảnh PHI vào `assistant_metadata` và Web chỉ cho duyệt phiếu `PENDING`. Nghiệm thu: 152/152 pytest, `dotnet build` 0 lỗi, `npm run build` 0 lỗi, `npm test` 10/10. Chưa chạy Pha 4 trên DB test cục bộ do Docker Desktop chưa bật. Chờ xác nhận trước khi commit.
