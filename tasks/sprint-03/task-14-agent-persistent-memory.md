# TASK-14: Nâng cấp Hệ thống Bộ nhớ Tác tử Bền vững (Persistent STM, Context Compaction & Farmer LTM)

* **Sprint**: Sprint 3
* **Phân hệ**: `backend/core-api` | `backend/agent-service` | `frontend/web`
* **Trạng thái**: `[/] IN PROGRESS` *(Đã hoàn thiện toàn bộ mã nguồn 3 tầng Core API + Agent Service + Web, Migration EF Core, tài liệu `database-schema.md`/`api-contracts.md`, `dotnet build` 0 lỗi, `npm run build` 0 lỗi, 96/96 `pytest` PASS; chờ áp migration lên DB thật & kiểm thử thủ công 2 trình duyệt / restart container thật)*
* **Người phụ trách**: Trưởng nhóm / AI Agent
* **Độ ưu tiên**: `P2 - Cải tiến mở rộng` *(Chặng 4 — thực hiện sau khi Observability, Production RAG & Eval đã ổn định)*
* **Nhánh Git đề xuất**: `feat/task-14-agent-persistent-memory`
* **Phụ thuộc**: `TASK-11` (Observability), `TASK-34` (Eval để kiểm chứng không hồi quy sau khi thêm memory)
* **Kế thừa học liệu**: `DAY17 (Memory)` — Persistent STM, Context Compaction & Episodic/Profile LTM

---

## 1. BỐI CẢNH & MỤC TIÊU (CONTEXT & OBJECTIVES)

### Vấn đề hiện tại
- `app/agent/memory.py` hiện lưu lịch sử hội thoại bằng `ShortTermMemory` trong RAM (giữ tối đa 3 lượt, TTL 1 giờ):
  - Restart container hoặc đổi thiết bị là mất toàn bộ mạch hội thoại (người dùng đăng nhập trên Web rồi mở lại vẫn phải hỏi lại từ đầu).
  - Hội thoại dài vượt 3 lượt sẽ mất ngữ cảnh quan trọng ở các lượt đầu (như ngày thu hoạch dự kiến, thuốc đã phun lần trước, diện tích vườn).
  - Agent chưa tự tra được lịch sử các ca chẩn đoán ảnh gần đây (`DiagnosisRecords`) của nông dân để theo dõi tiến trình hồi phục cây trồng.

### Mục tiêu
1. **Persistent STM (PostgreSQL qua Core API)**: Lưu trữ phiên chat (`ChatSessions`, `ChatMessages`) cho người dùng đã đăng nhập; giữ nguyên In-Memory TTL cho Guest.
2. **Context Compaction (`DAY17`)**: Khi tổng token lịch sử vượt ngưỡng cấu hình (ví dụ `> 3000 tokens` hoặc `> 6 lượt`), tự động tóm tắt các lượt cũ thành bản tóm tắt có cấu trúc (cây trồng, bệnh, ngày thu hoạch, biện pháp đã tư vấn) lưu vào `ChatSessions.Summary` để tiết kiệm token và giữ đủ ngữ cảnh dài hạn.
3. **Episodic & Profile LTM**:
   - Bổ sung MCP Tool read-only `lookup_farmer_history` đọc 5 lần chẩn đoán ảnh gần nhất (`DiagnosisRecords`) của chính user đang chat (bảo vệ chống IDOR tuyệt đối theo `user_id` từ JWT).
   - Bổ sung hồ sơ vườn nhẹ (`FarmerProfiles`: địa phương mặc định, cây trồng chính, có canh tác VietGAP/hữu cơ hay không) giúp tự điền ngữ cảnh vườn khi mở Chat.

### Tài liệu tham chiếu
- Database Schema: `docs/architecture/database-schema.md` *(bắt buộc cập nhật đồng bộ 2 chiều theo `.harness/AGENTS.md`)*
- Hợp đồng API: `docs/architecture/api-contracts.md`

---

## 2. ĐẶC TẢ KỸ THUẬT (SPECIFICATIONS)

### Danh sách file tác động
- `[Thêm mới]`: `backend/core-api/src/Lavitree.Domain/Entities/ChatSession.cs`, `ChatMessage.cs`, `FarmerProfile.cs`
- `[Chỉnh sửa]`: `backend/core-api/src/Lavitree.Infrastructure/Persistence/LavitreeDbContext.cs` + EF Core Migration mới
- `[Thêm mới]`: `backend/core-api/src/Lavitree.Api/Controllers/ChatHistoryController.cs` *(CRUD phiên chat cho user đăng nhập + endpoint nội bộ đọc lịch sử/hồ sơ cho `agent-service` qua `X-Internal-Key`)*
- `[Chỉnh sửa]`: `backend/agent-service/app/agent/memory.py` *(nối Persistent Store cho user đã đăng nhập, thêm hàm `compact_history` khi vượt ngưỡng token)*
- `[Chỉnh sửa]`: `backend/agent-service/app/mcp/tools.py`, `client.py`, `schema.py` *(thêm MCP Tool read-only `lookup_farmer_history`)*
- `[Chỉnh sửa]`: `frontend/web/src/pages/ChatPage.tsx` & `frontend/web/src/features/chat/useAgentChat.ts` *(tải danh sách phiên chat từ Core API thay vì chỉ dựa vào `localStorage` cho user đăng nhập)*
- `[Chỉnh sửa]`: `docs/architecture/database-schema.md` & `docs/architecture/api-contracts.md`
- `[Thêm mới]`: `backend/agent-service/test_task14_persistent_memory.py`

### Xử lý tình huống biên (Edge Cases & Bảo mật)
- **Chống IDOR tuyệt đối**: `lookup_farmer_history` và `GET /api/v1/chat/sessions/{id}` chỉ đọc đúng `user_id` từ JWT claims (trả 403/404 nếu truy cập phiên hoặc lịch sử chẩn đoán của người khác).
  - **`user_id` KHÔNG được là tham số LLM điền**: schema tool `lookup_farmer_history` không có trường `user_id`; agent tự gắn `user_id` lấy từ `UserContext` đã xác thực (`app/agent/auth.py`) khi gọi Core. Nếu để LLM điền, chỉ một câu prompt injection ("xem lịch sử của user 5") là đọc được dữ liệu người khác.
  - Endpoint nội bộ của Core (dùng `X-Internal-Key`) tin `user_id` agent gửi sang → chỉ mở trong Docker network, không đi qua nginx.
- **Quyền riêng tư dữ liệu chat**: Người dùng xóa được phiên chat của mình (`DELETE /api/v1/chat/sessions/{id}`, xóa mềm); nội dung chat không ghi vào trace TASK-11 ở dạng thô (đã che PII).
- **Chính sách Guest**: Khách chưa đăng nhập giữ nguyên lưu trong RAM + `localStorage` trình duyệt, không tạo bản ghi rác trong PostgreSQL.
- **Bảo toàn dữ liệu PHI khi nén ngữ cảnh**: Prompt tóm tắt Compaction bắt buộc giữ lại số ngày thu hoạch (`harvest_days_left`) và các thuốc đã cảnh báo/đề xuất, tuyệt đối không làm mất ràng buộc an toàn.
- **Lỗi Core API khi đọc/ghi phiên chat**: Fallback tạm sang `ShortTermMemory` RAM và ghi cảnh báo vào `TASK-11` Observability, không làm đứng cuộc trò chuyện.

---

## 3. KẾ HOẠCH BẺ NHỎ THỰC THI (COOKING PHASES)

- [x] **Pha 1 (Database & Core API)**: Thiết kế 3 entity (`ChatSession`, `ChatMessage`, `FarmerProfile`), cập nhật `User.cs` & `LavitreeDbContext.cs`, tạo EF Core Migration `20261201185610_AddPersistentChatMemoryAndFarmerProfile`, cập nhật `docs/architecture/database-schema.md` & `docs/architecture/api-contracts.md`, xây dựng `ChatHistoryController.cs` (JWT anti-IDOR cho `/api/v1/chat/*`, `X-Internal-Key` constant-time fail-closed cho `/api/v1/internal/*`, chặn `404` tại `frontend/web/nginx.conf`).
- [x] **Pha 2 (Agent Memory & Compaction)**: Nâng cấp `app/agent/memory.py` & `app/mcp/client.py` hỗ trợ đồng bộ Persistent STM với Core API, Context Compaction bảo toàn ràng buộc PHI (`harvest_days_left`, `disease_code`, `location`, thuốc đã cảnh báo), fallback RAM khi Core API lỗi, và siết chống IDOR qua restart trong `app/agent/auth.py`.
- [x] **Pha 3 (MCP Tool LTM)**: Bổ sung Tool 5 read-only `lookup_farmer_history` (schema tuyệt đối không có `user_id`, gắn đồng bộ qua `ContextVar` ngay quanh `mcp_server.call_tool` tránh lỗi `asyncio.to_thread` khi streaming SSE) và nâng cấp `prompt_registry.py` lên `v1.1` (giữ `v1.0` rollback).
- [x] **Pha 4 (Web Chat Integration)**: Tạo `frontend/web/src/features/chat/chatHistoryApi.ts` và nối `ChatPage.tsx` đồng bộ danh sách phiên chat + chi tiết tin nhắn + Hồ sơ vườn (VietGAP/Hữu cơ/cây trồng chính) cho user đăng nhập; giữ nguyên `localStorage` cho Guest.
- [/] **Pha 5 (Verify)**: Đã chạy `dotnet build` (0 lỗi, 0 cảnh báo), `npm run build` (0 lỗi), và toàn bộ 8 file `pytest` (**96/96 PASS**, gồm `test_task14_persistent_memory.py` 10/10 và hồi quy `test_task34_eval_contracts.py` 14/14). Còn lại: áp migration lên PostgreSQL/Supabase (chờ người dùng xác nhận) và chạy thử E2E 2 trình duyệt / restart container thật.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG (ACCEPTANCE CRITERIA & RECEIPTS)

- [ ] Đăng nhập trên trình duyệt A, chat 4 lượt, mở trình duyệt B (hoặc sau khi restart `agent-service`) vẫn xem và tiếp tục đúng mạch hội thoại *(đã kiểm chứng logic hydrate sau xóa RAM ở unit test `test_authenticated_user_persists_and_hydrates_after_restart`; E2E live trên PostgreSQL + 2 trình duyệt: `[Chưa thực hiện]`)*.
- [x] Hội thoại dài > 6 lượt tự kích hoạt Context Compaction và vẫn nhớ chính xác `harvest_days_left` đã khai báo ở lượt 1 *(kiểm chứng qua `test_context_compaction_triggers_over_6_turns_and_preserves_phi_harvest_days` và `test_react_agent_inherits_compacted_harvest_days_and_blocks_phi_violation` — chặn Ridomil khi lượt 8 không nhập lại ngày thu hoạch)*.
- [x] `lookup_farmer_history` trả đúng ca chẩn đoán của user hiện tại và từ chối tuyệt đối tham số `user_id` từ LLM (`INVALID_INPUT`) + trả `403` khi thử truy cập phiên của user khác qua restart (`test_cross_restart_anti_idor_blocks_other_user`).
- [x] `pytest test_task14_persistent_memory.py` + bộ hồi quy `TASK-34` đạt 100% PASS; `dotnet build` & `npm run build` 0 lỗi.
- [x] Bằng chứng kiểm thử (Receipts — chạy thật `2026-12-01` trên nhánh `feat/task-14-agent-persistent-memory`):
  ```text
  # 1. Core API build & EF Core Migration:
  $ dotnet ef migrations add AddPersistentChatMemoryAndFarmerProfile --project backend/core-api/src/Lavitree.Infrastructure/Lavitree.Infrastructure.csproj --startup-project backend/core-api/src/Lavitree.Api/Lavitree.Api.csproj --no-build
  Done. (20261201185610_AddPersistentChatMemoryAndFarmerProfile.cs)

  $ dotnet build backend/core-api/Lavitree.sln --no-restore
  Build succeeded. 0 Warning(s), 0 Error(s) in 00:00:07.78

  # 2. Agent Service — Full 8-file regression suite (TASK-14 + TASK-34 + TASK-11 + TASK-08 + TASK-25 + TASK-33 + TASK-07 + TASK-19):
  $ python -m pytest backend/agent-service/test_task14_persistent_memory.py backend/agent-service/test_task34_eval_contracts.py backend/agent-service/test_task11_observability.py backend/agent-service/test_task08_streaming_trace.py backend/agent-service/test_task25_rich_cards.py backend/agent-service/test_task33_production_rag.py backend/agent-service/test_react_guardrails.py backend/agent-service/test_task19_banned_registry.py -v
  96 passed, 3 warnings in 21.61s

  # 3. Web Frontend TypeScript + Vite build:
  $ npm --prefix frontend/web run build
  tsc && vite build -> ✓ built in 6.92s (ChatPage 61.80 kB, gzip 19.50 kB, 0 errors)

  # 4. Áp EF Core migration lên DB thật (2026-12-02):
  $ dotnet ef database update --project backend/core-api/src/Lavitree.Infrastructure/Lavitree.Infrastructure.csproj --startup-project backend/core-api/src/Lavitree.Api/Lavitree.Api.csproj --no-build
  Applying migration '20261201185610_AddPersistentChatMemoryAndFarmerProfile'. -> CREATE TABLE "ChatSessions", "FarmerProfiles", "ChatMessages" + 4 indexes -> Done.

  # 5. Hạng mục còn lại:
  - E2E thủ công 2 trình duyệt & restart container thật: [Chưa thực hiện]
  ```

---

## 5. NHẬT KÝ THỰC HIỆN (EXECUTION NOTES)
- *2026-12-01*: Tạo phiếu giao việc chi tiết cho `TASK-14` kế thừa `DAY17 (Memory)` và `.harness/task-template.md`.
- *2026-12-01*: Hoàn thành triển khai full-stack Core API + Agent Service + Web trên nhánh `feat/task-14-agent-persistent-memory`. Khi chạy hồi quy `test_task08_streaming_trace.py`, phát hiện và xử lý triệt để lỗi `ContextVar` vượt ranh giới `asyncio.to_thread` trong `ReActAgent.run_stream()` bằng cách gắn/reset `authenticated_user_id` đồng bộ trực tiếp quanh `mcp_server.call_tool(...)`. Toàn bộ 96/96 test `agent-service`, `dotnet build` (0 lỗi) và `npm run build` (0 lỗi) đều PASS.
- *2026-12-03*: Sửa 8 lỗi sau rà soát (ngày thu hoạch đóng băng, nội dung đã xóa bị ghi lại, khách chiếm mã, phiên Admin, lặp lượt khi nạp lại, máy dùng chung, chặn event loop, ghi đồng thời). Chi tiết và phần chưa kiểm: WORKLOG cùng ngày.
