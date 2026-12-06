# TASK-37: Sửa lỗi review TASK-36 (Phiếu duyệt phác đồ HITL tin dữ liệu client, chống gửi trùng, ngân sách Retry Gemini)
* **Sprint**: Sprint 3
* **Phân hệ**: backend/core-api | backend/agent-service | frontend/web
* **Trạng thái**: `[x] DONE` *(Đã hoàn tất toàn bộ Pha 1–5 gồm kiểm thử E2E thật trên Postgres 16 Docker cục bộ + Core API; chưa click thủ công trình duyệt; chờ xác nhận commit)*
* **Người phụ trách**: AI Agent (Gemini)
* **Độ ưu tiên**: P0 - Bắt buộc trước khi commit TASK-36

---

## 1. BỐI CẢNH & MỤC TIÊU

- **Mô tả ngắn**: Claude review code TASK-36 ngày 06/12/2026, khi code đang chưa commit trên nhánh `feat/task-36-agent-reliability-cache-hitl`.
  - Phần Agent (cache an toàn PHI, retry Gemini) nhìn chung đúng.
  - Luồng phê duyệt phác đồ (HITL) ở Core có 1 lỗi thiết kế quan trọng và 2 lỗi trung bình.
  - Phiếu này gom các lỗi cần sửa **trong cùng nhánh TASK-36, trước khi commit và mở PR**. Không mở PR riêng cho phiếu này.
- **Kết quả Claude tự chạy lại** (cùng ngày, trên code chưa commit):
  ```
  pytest (10 file: task36, 14, 32, 34, 11, 08, 25, 33, react_guardrails, 19): 148 passed, 3 warnings in 25.36s
  dotnet build backend/core-api/Lavitree.sln --no-restore: 0 Error(s), 1 Warning(s) (CS8602 có sẵn trong LavitreeDbContextSeeder.cs)
  npm --prefix frontend/web run build: built in 5.73s
  ```
  Chưa chạy thử luồng trên giao diện. Chưa áp migration lên DB nào.
- **Phần đã đạt, giữ nguyên**:
  - Điều kiện được cache đúng: bỏ qua khi có `history`, ảnh, offline, hoặc có gọi tool `check_weather_risk` / `query_pesticide_store` / `lookup_farmer_history`. Số ngày thu hoạch luôn nằm trong khóa cache.
  - Khi trúng cache vẫn ghi STM và trace.
  - `/my` lọc theo `UserId` lấy từ JWT. API `/admin` và API duyệt dùng `AdminOnly`.
  - Web hiển thị phác đồ dạng chữ thường, không chèn HTML.
  - Migration chỉ thêm bảng mới.
- **Tài liệu tham chiếu**:
  - `tasks/sprint-03/task-36-agent-reliability-cache-hitl.md`
  - `docs/architecture/api-contracts.md`
  - `docs/architecture/database-schema.md`

---

## 2. ĐẶC TẢ KỸ THUẬT — DANH SÁCH LỖI CẦN SỬA

### BUG-301 (P0) — `POST /api/v1/plan-approvals` tin hoàn toàn dữ liệu client gửi lên
- **File**:
  - `backend/core-api/src/Lavitree.Api/Controllers/PlanApprovalsController.cs` (`SubmitPlanApproval`)
  - `frontend/web/src/pages/ChatPage.tsx` (`handleRequestPlanApproval`)
  - `frontend/web/src/features/chat/planApprovalApi.ts`
- **Hiện trạng**:
  - Các trường `draft_answer`, `user_question`, `disease_code`, `harvest_days_left`, `location` đều lấy nguyên từ request body.
  - Server không kiểm tra `conversation_id` có thuộc user hay không, và không kiểm tra tin nhắn có thật sự do Lavi trả lời hay không.
  - Web lấy `disease_code`, `harvest_days_left`, `location` từ **trạng thái trang lúc bấm nút**, không phải từ lúc Lavi trả lời.
  - Khi chưa có mã phiên, web tự tạo mã giả `conv-${Date.now()}`.
- **Hậu quả**:
  - Người dùng có thể gửi nội dung tùy ý dưới danh nghĩa "phác đồ AI Lavi". Nhật ký kiểm toán (DAY27) mất giá trị.
  - Kỹ sư có thể duyệt một phác đồ kèm số ngày thu hoạch sai so với lúc Lavi tư vấn. Đây là rủi ro an toàn PHI.
- **Hướng sửa** (bắt buộc):
  1. Request chỉ còn `conversation_id`, `trace_id` (**bắt buộc**) và `farmer_notes`. Bỏ các trường còn lại khỏi DTO, hoặc bỏ qua nếu client vẫn gửi.
  2. Server tìm `ChatSession` theo `ConversationId` **và** `UserId` lấy từ JWT. Không tìm thấy thì trả `404`. Không được trả `403`, để tránh dò xem mã phiên có tồn tại hay không.
  3. Trong `session.Messages`, tìm tin nhắn có `Role == "assistant"` và `MetadataJson` chứa `trace_id` trùng với request. Lưu ý: `ChatMessage.MetadataJson` đã có `trace_id`, do Agent ghi qua `assistant_metadata`. Hãy xác minh trên DB test rằng trường này thực sự được lưu.
     - `DraftAnswer` lấy từ `Content` của tin nhắn đó.
     - `UserQuestion` lấy từ tin nhắn `user` có `SequenceNumber` ngay trước nó.
     - `DiseaseCode`, `Location`, `HarvestDaysLeft` lấy từ metadata của tin nhắn nếu có, nếu không thì lấy từ `ChatSession`.
     - Không tìm thấy tin nhắn: trả `404`, kèm message *"Câu trả lời chưa được lưu, vui lòng thử lại sau vài giây"*.
  4. Chỉ cho gửi duyệt khi nội dung tin nhắn thật sự là phác đồ nháp, tức là có `[DRAFT_RECOMMENDATION]` hoặc metadata tương ứng. Nếu không, trả `400`.
  5. Web: bỏ mã phiên giả `conv-${Date.now()}`. Không có `conversationId` thật hoặc tin nhắn không có `trace_id` thì ẩn hoặc vô hiệu nút "Gửi Kỹ sư xác nhận phác đồ". Tin nhắn nạp lại từ lịch sử phải đọc được `trace_id` từ metadata để nút vẫn dùng được.
  6. Cập nhật `docs/architecture/api-contracts.md` theo request mới.

### BUG-302 (P1) — Chống gửi trùng không an toàn khi 2 request tới cùng lúc
- **File**: `LavitreeDbContext.cs`, `PlanApprovalsController.cs`, migration `20261206071133_AddChatPlanApprovals`.
- **Hiện trạng**: Code kiểm tra bằng `FirstOrDefaultAsync` rồi mới `Add`, nhưng DB không có unique index. Hai request đồng thời vẫn tạo ra 2 phiếu.
- **Hướng sửa**:
  - Thêm unique index `(UserId, ConversationId, TraceId)`. Sau BUG-301 thì `TraceId` là bắt buộc. Nếu vẫn để nullable thì dùng filter `"TraceId" IS NOT NULL`.
  - Nếu `SaveChangesAsync` ném `DbUpdateException` do vi phạm unique, đọc lại phiếu đã có và trả `200`.
  - Vì migration này **chưa áp lên DB nào**, được phép xóa rồi sinh lại migration `AddChatPlanApprovals` (sửa luôn file đó), thay vì tạo thêm migration mới. Sau khi sinh lại, kiểm tra migration vẫn chỉ thêm bảng mới.

### BUG-303 (P1) — Retry Gemini cả khi timeout, làm người dùng chờ quá lâu
- **File**: `backend/agent-service/app/agent/gemini_client.py`.
- **Hiện trạng**:
  - `GEMINI_TIMEOUT_MS = 30_000`, và lỗi `timeout` / `deadline_exceeded` cũng được retry.
  - Mỗi lần gọi Gemini có thể mất khoảng 30 giây × 3 + backoff ≈ 92 giây. ReAct chạy tối đa 5 vòng.
  - Hệ quả: nông dân chờ rất lâu trước khi app chuyển sang Offline IPM, đi ngược mục tiêu "Retry không gây treo lâu" của TASK-36.
  - Thêm nữa, `_TRANSIENT_PATTERNS` dò chuỗi `"500"`, `"503"` trong nội dung lỗi, nên dễ khớp nhầm, ví dụ khi thông báo lỗi có chứa số 500.
- **Hướng sửa**:
  - **Không retry** khi lỗi là timeout hoặc `DEADLINE_EXCEEDED`. Chỉ retry 429/500/502/503/504 và lỗi kết nối bị ngắt (connection reset).
  - Thêm ngân sách retry cho mỗi lượt, ví dụ `GEMINI_RETRY_BUDGET_SECONDS` mặc định 8. Hết ngân sách thì ném lỗi ngay để Circuit Breaker và Offline xử lý.
  - Ưu tiên phân loại lỗi theo `exc.code` / `status_code` của SDK. Chỉ dò chuỗi khi không có mã lỗi, và dò theo cụm có ngữ cảnh, ví dụ `" 503 "`, `"status 503"`, không dò số trần.
  - Bổ sung test: timeout thì không retry; hết ngân sách thì dừng; chuỗi chứa "500" nhưng không phải mã lỗi thì không bị coi là lỗi nhất thời.

### NIT-304 (P2) — Duyệt lại phiếu và ghi audit đồng thời
- **File**: `PlanApprovalsController.cs` (`ReviewPlanApproval`).
- **Hiện trạng**:
  - Phiếu đã `APPROVED`, `MODIFIED` hoặc `REJECTED` vẫn bị PATCH ghi đè.
  - `AuditLogJson` được sửa theo kiểu đọc, sửa, ghi mà không có kiểm tra xung đột. Nếu 2 kỹ sư duyệt cùng lúc sẽ mất 1 dòng audit.
- **Hướng sửa**:
  - Chỉ cho duyệt khi `Status == "PENDING"`, ngược lại trả `409 Conflict`. Nếu nhóm muốn cho phép duyệt lại thì phải có cờ rõ ràng, và ghi vào phiếu.
  - Thêm concurrency token (`xmin` của PostgreSQL qua `UseXminAsConcurrencyToken` hoặc `IsRowVersion`). Bắt `DbUpdateConcurrencyException` và trả `409`.

### NIT-305 (P2) — Cache không bị xóa khi danh mục thuốc cấm thay đổi
- **File**: `backend/agent-service/app/agent/banned_registry.py` (`_refresh_if_stale`), `response_cache.py`.
- **Hướng sửa**: Khi `banned_registry` nạp được danh sách mới **khác** danh sách cũ, gọi `response_cache.invalidate(reason="banned_registry_changed")`. Thêm 1 unit test.

### NIT-306 (P2) — Chưa giới hạn tần suất gửi phiếu
- **File**: `PlanApprovalsController.cs`.
- **Hướng sửa**:
  - Gắn rate limit cho `POST`, dùng policy có sẵn hoặc thêm policy mới trong `Program.cs`, ví dụ 10 phiếu / 10 phút / user.
  - Giới hạn tối đa 20 phiếu `PENDING` cho mỗi user. Vượt quá thì trả `429` kèm message tiếng Việt.

### Sửa phiếu TASK-36
- Tiêu chí *"Áp dụng migration lên PostgreSQL/Supabase thật"* là **sai và nguy hiểm**, vì Core tự chạy migration khi khởi động. Sửa thành: "Áp migration và test thủ công trên **DB test cục bộ** (Postgres Docker). Cấm áp lên Supabase hoặc `lavitree.io.vn` trước khi PR được duyệt và merge."
- Cập nhật nhánh theo `main` mới nhất (`a0406e8`, đã có PR #87). Merge hoặc rebase `origin/main` vào nhánh TASK-36 trước khi commit, và xử lý xung đột ở `tasks/TODO.md` / `tasks/WORKLOG.md` nếu có.

---

## 3. KẾ HOẠCH THỰC THI

> **Quy tắc**:
> - Làm trên nhánh `feat/task-36-agent-reliability-cache-hitl` hiện tại, trước khi commit TASK-36.
> - Không commit hoặc push khi chưa có xác nhận của người dùng.
> - Không chạy Core trỏ tới Supabase. Trước khi chạy Core, kiểm tra biến kết nối DB trỏ tới DB test cục bộ.
> - Không gộp các file của TASK-35 (`tasks/sprint-03/task-35-android-acceptance-fixes.md`) vào commit TASK-36.

- [x] **Pha 1 — Core**:
  - Sửa BUG-301 (đối chiếu `ChatSessions` + `ChatMessages` theo `(ConversationId, UserId, TraceId)` từ JWT, bỏ toàn bộ `draft_answer`/`user_question`/ngữ cảnh PHI khỏi `SubmitPlanApprovalDto`), BUG-302 (Unique Index `UX_ChatPlanApprovals_User_Conv_Trace` + bắt `23505` + sinh lại migration `20261206074540_AddChatPlanApprovals`), NIT-304 (chặn duyệt lại khác `PENDING` + PostgreSQL `xmin` concurrency token `409 Conflict`), NIT-306 (rate limit `plan_approval_policy` 10 phiếu/10 phút/user trong `Program.cs` + trần 20 phiếu `PENDING`).
  - Kiểm tra project test Core API: repo hiện chưa có project unit test `.NET`; kịch bản gọi API thật trên DB test cục bộ chuyển sang Pha 4 (`[Chưa thực hiện]` do Docker Desktop chưa chạy).
- [x] **Pha 2 — Agent**:
  - Sửa BUG-303 (không retry timeout/`DEADLINE_EXCEEDED`, thêm ngân sách `GEMINI_RETRY_BUDGET_SECONDS=8`, khớp mã HTTP có ngữ cảnh thay vì số trần `"500"`) và NIT-305 (xóa `response_cache` khi `banned_registry` cập nhật thay đổi), đồng thời bổ sung snapshot `disease_code`/`location`/`harvest_days_left`/`is_draft_recommendation` vào `assistant_metadata` trong `react_agent.py`, kèm 4 unit test mới trong `test_task36_reliability_cache.py`.
  - Chạy lại toàn bộ 10 file pytest: **152 passed, 3 warnings in 30.21s**.
- [x] **Pha 3 — Web**:
  - Sửa phần web của BUG-301 (`planApprovalApi.ts`, `ChatPage.tsx`, `ChatMessageItem.tsx`: bỏ mã phiên giả `conv-${Date.now()}`, chỉ hiện nút khi có `conversation_id` thật & `trace_id`, đọc `trace_id` từ lịch sử server qua `chatHistoryApi.ts`) và đồng bộ NIT-304 trên `AdminEscalationsPage.tsx` (chỉ cho duyệt phiếu `PENDING`, phiếu đã duyệt mở chế độ xem chi tiết & Audit Trail read-only, tự reload danh sách khi gặp `409`).
  - Chạy `npm --prefix frontend/web run build` (0 lỗi, `7.73s`) & `npm --prefix frontend/web test` (10/10 pass).
- [x] **Pha 4 — Chạy thử trên stack cục bộ + DB test (`postgres:16-alpine` cục bộ tại `127.0.0.1:15432` + Core API thật tại `127.0.0.1:5099`, tuyệt đối không chạm Supabase)**:
  1. **BUG-301 Happy path + chống giả mạo + chặn non-draft**: Lưu lượt hội thoại thật qua `POST /api/v1/internal/chat/sessions/{convId}/turns` (`harvest_days_left=3`, `is_draft_recommendation=true`). Gửi `POST /api/v1/plan-approvals` kèm các trường giả mạo (`draft_answer="TAMPERED_FAKE_DRAFT"`, `harvest_days_left=999`) $\rightarrow$ `201 Created`, server bỏ qua hoàn toàn trường giả, lấy đúng nội dung & `harvest_days_left=3` từ DB. Tin nhắn thường không phải phác đồ nháp bị chặn `400 Bad Request`.
  2. **BUG-301 Anti-IDOR / Anti-probing (`404`)**: `trace_id` không tồn tại $\rightarrow$ `404`; Farmer B gửi `conversation_id` + `trace_id` thật của Farmer A $\rightarrow$ `404` (không lộ `403`); Farmer B gọi `/my?conversationId=...` $\rightarrow$ `total=0`.
  3. **BUG-302 Chống gửi trùng đồng thời**: Bắn 5 request `POST /api/v1/plan-approvals` song song cùng `trace_id` $\rightarrow$ `statuses=[200, 200, 201, 200, 200]`, cùng 1 `id`, truy vấn trực tiếp Postgres `SELECT COUNT(*) FROM "ChatPlanApprovals" WHERE "TraceId" = 'trace-concurrent-003'` = **`1`**.
  4. **NIT-304 Duyệt phiếu, chặn duyệt lại `409` & race `xmin`**: Admin duyệt `MODIFIED` $\rightarrow$ `200` (`audit_log` 2 mục); duyệt lần 2 $\rightarrow$ `409 Conflict`; bắn 2 request `PATCH /{id}/review` song song trên cùng phiếu `PENDING` $\rightarrow$ chính xác `[200, 409]`; Farmer A gọi `/my` nhận đúng `status="MODIFIED"` kèm `revised_answer`. *(Thao tác click thủ công trên trình duyệt Web `/chat` & `/admin/escalations`: `[Chưa thực hiện]` — đã xác minh hợp đồng API + build `tsc && vite build` 0 lỗi.)*
  5. **NIT-306 Rate limit & trần 20 phiếu `PENDING`**: Farmer B bắn 12 request liên tiếp chạm rate limit `plan_approval_policy` trả `429` (`[404×9, 429×3]` — do 1 request ở bước 2 trước đó đã tính vào cửa sổ 10p); Farmer C đã có 20 phiếu `PENDING` gửi phiếu thứ 21 trả `429` kèm thông báo tiếng Việt.
  6. **Agent DAY25 Cache Hit + PHI Isolation & 503 Retry Budget**: Lặp câu thuần kiến thức trúng `CACHE_HIT`, đổi `harvest_days_left` `20 -> 2` không trúng cache (`calls=2`); giả lập Gemini trả `503 UNAVAILABLE` với `GEMINI_RETRY_BUDGET_SECONDS=1.2` tự dừng sau 1 lần retry và hạ cấp Offline IPM trong **`1.52s`** (`< 3.0s`, không treo 90s).
- [x] **Pha 5**:
  - Fast-forward nhánh lên `origin/main` (`a0406e8`), cập nhật `task-36-agent-reliability-cache-hitl.md`, `docs/architecture/api-contracts.md`, `database-schema.md`, `tasks/TODO.md`, `tasks/WORKLOG.md`.
  - Đã dừng Core API và xóa container Postgres test tạm (`lavitree-task37-pg`); dừng chờ xác nhận trước khi commit.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG

- [x] BUG-301: Server không còn nhận `draft_answer` / `user_question` / ngữ cảnh PHI từ client. Đã chứng minh thực tế trên Core API + Postgres 16 cục bộ: bỏ qua trường giả mạo, `400` cho tin nhắn thường, `404` cho `trace_id` giả và cho phiên của user khác.
- [x] BUG-302: Có Unique Index `UX_ChatPlanApprovals_User_Conv_Trace` trong migration `20261206074540_AddChatPlanApprovals.cs` & snapshot. Đã chứng minh 5 request song song chỉ tạo đúng `1` dòng trong PostgreSQL.
- [x] BUG-303: Đã chứng minh qua unit test (timeout không retry, số `"500"` trần không kích hoạt retry, hết ngân sách dừng ngay) & kiểm thử live `503` hạ cấp Offline IPM trong `1.52s`. `pytest` 152/152 PASS.
- [x] NIT-304, NIT-305, NIT-306 đã sửa và chứng minh trực tiếp: duyệt lần 2 `409`, race duyệt đồng thời `[200, 409]`, rate limit `429`, trần 20 phiếu `PENDING` `429`, `banned_registry` đổi tự xóa `response_cache` (unit test PASS).
- [x] Migration `20261206074540_AddChatPlanApprovals` chỉ thêm bảng mới `ChatPlanApprovals` + 4 indexes + `xmin`, đã áp thử thành công duy nhất trên Postgres Docker tạm `lavitree-task37-pg` (đã xóa sau test), **chưa từng áp lên Supabase/production**.
- [x] `dotnet build` 0 lỗi, `npm run build` pass, `npm test` 10/10 pass, `pytest` 152/152 pass, Pha 4 E2E Postgres cục bộ PASS 6/6:
  ```text
  # 1) Pha 4 E2E trên Postgres 16 Docker cục bộ (127.0.0.1:15432) + Core API thật (127.0.0.1:5099)
  [HEALTH] 200 {'status': 'ok', 'database': 'ok'}
  [MIGRATION] Applied on local Postgres: 20261206074540_AddChatPlanApprovals
  [AUTH] Farmer A=64364c0f-b511-4fd0-9606-f750fed47f63, Farmer B=53ecbd03-5255-4472-aee3-559e94e767de, Admin=OK
  [STEP 1 PASS] BUG-301: 201 Created, tampered client fields ignored (PHI=3, Draft matched DB)
  [STEP 1b PASS] Non-draft message blocked with 400: Tin nhắn này không phải phác đồ dự kiến cần Kỹ sư xác nhận.
  [STEP 2 PASS] Anti-IDOR/Probing: fake trace=404, other user conv=404, Farmer B /my total=0
  [STEP 3 PASS] BUG-302 Concurrency: 5 parallel POSTs -> statuses=[200, 200, 201, 200, 200], unique_ids=1, DB COUNT(*)=1
  [STEP 4 PASS] NIT-304: Review 1=200 (audit=2), Re-review=409, Concurrent race=[200, 409], Farmer /my sees MODIFIED official plan
  [STEP 5 PASS] NIT-306: Rate limit codes=[404, 404, 404, 404, 404, 404, 404, 404, 404, 429, 429, 429] (429 hit) & 20-PENDING cap=429 (Bạn đang có 20 phác đồ chờ Kỹ sư duyệt (tối đa 20 phiếu). Vui lòng đợi Kỹ sư xử lý trước khi gửi thêm.)
  [STEP 6 PASS] Agent Cache Hit + PHI Isolation (calls=2) & 503 Retry Budget Offline Fallback in 1.52s (< 3.0s, retry_count=1)
  ALL PHA 4 E2E CHECKS PASSED 100%!

  # 2) pytest (10 files: task36, task14, task32, task34, task11, task08, task25, task33, react_guardrails, task19)
  ====================== 152 passed, 3 warnings in 30.21s =======================

  # 3) dotnet build backend/core-api/Lavitree.sln --no-restore
  Build succeeded.
      1 Warning(s) (CS8602 có sẵn tại LavitreeDbContextSeeder.cs)
      0 Error(s)
  Time Elapsed 00:00:07.35

  # 4) npm --prefix frontend/web run build & npm test
  ✓ 2168 modules transformed. built in 7.73s (0 errors)
  # tests 10 / # pass 10 / # fail 0 (duration_ms 141.6041)
  ```

---

## 5. NHẬT KÝ THỰC HIỆN
- *06/12/2026 (Claude review)*: Tạo phiếu. Đã chạy lại pytest (148/148), `dotnet build` và `npm run build`, đều pass. Chưa chạy thử luồng trên giao diện, chưa áp migration.
- *06/12/2026 (Antigravity fix)*: Fast-forward nhánh lên `origin/main` (`a0406e8`). Hoàn tất sửa BUG-301, BUG-302, BUG-303, NIT-304, NIT-305, NIT-306 + sinh lại migration `20261206074540_AddChatPlanApprovals`. Nghiệm thu: `pytest` 152/152 PASS, `dotnet build` 0 lỗi, `npm run build` 0 lỗi, `npm test` 10/10 PASS.
- *06/12/2026 (Antigravity Pha 4 — Postgres 16 Docker cục bộ)*: Khởi chạy container `postgres:16-alpine` cô lập tại `127.0.0.1:15432` + Core API thật (`127.0.0.1:5099`), áp migration thành công và chạy pass 6/6 kịch bản Pha 4 (BUG-301, BUG-302 5 request song song, NIT-304 `409` + race `xmin`, NIT-306 `429` rate limit & trần 20 phiếu, Agent cache/PHI/503 budget `1.52s`), sau đó xóa container test tạm. Chờ xác nhận trước khi commit.
