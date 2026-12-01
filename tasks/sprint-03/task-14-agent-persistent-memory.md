# TASK-14: Nâng cấp Hệ thống Bộ nhớ Tác tử Bền vững (Persistent STM, Context Compaction & Farmer LTM)

* **Sprint**: Sprint 3
* **Phân hệ**: `backend/core-api` | `backend/agent-service` | `frontend/web`
* **Trạng thái**: `[ ] PENDING`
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

- [ ] **Pha 1 (Database & Core API)**: Thiết kế 3 entity (`ChatSession`, `ChatMessage`, `FarmerProfile`), tạo EF Core Migration, cập nhật `docs/architecture/database-schema.md`, xây dựng `ChatHistoryController.cs` có kiểm tra chủ sở hữu (chống IDOR).
- [ ] **Pha 2 (Agent Memory & Compaction)**: Nâng cấp `memory.py` hỗ trợ đồng bộ phiên chat với Core API và cơ chế Context Compaction khi vượt ngưỡng token/số lượt.
- [ ] **Pha 3 (MCP Tool LTM)**: Bổ sung `lookup_farmer_history` vào FastMCP server và cập nhật `prompts.py` (tăng phiên bản prompt).
- [ ] **Pha 4 (Web Chat Integration)**: Nối `ChatPage.tsx` đồng bộ danh sách phiên chat từ server cho tài khoản đã đăng nhập.
- [ ] **Pha 5 (Verify)**: Chạy `test_task14_persistent_memory.py`, kiểm tra hồi quy toàn bộ bộ Eval `TASK-34` và `npm run build`.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG (ACCEPTANCE CRITERIA & RECEIPTS)

- [ ] Đăng nhập trên trình duyệt A, chat 4 lượt, mở trình duyệt B (hoặc sau khi restart `agent-service`) vẫn xem và tiếp tục đúng mạch hội thoại.
- [ ] Hội thoại dài > 6 lượt tự kích hoạt Context Compaction và vẫn nhớ chính xác `harvest_days_left` đã khai báo ở lượt 1.
- [ ] `lookup_farmer_history` trả đúng ca chẩn đoán của user hiện tại và trả 403/404 khi thử truy cập `user_id` khác.
- [ ] `pytest test_task14_persistent_memory.py` + bộ hồi quy `TASK-34` đạt 100% PASS; `dotnet build` & `npm run build` 0 lỗi.
- [ ] Bằng chứng kiểm thử (Receipts):
  ```text
  [Chưa thực hiện — chạy ở Chặng 3 Verify]
  Lệnh dự kiến:
  - dotnet build backend/core-api/Lavitree.sln
  - pytest backend/agent-service/test_task14_persistent_memory.py
  - cd frontend/web && npm run build
  ```

---

## 5. NHẬT KÝ THỰC HIỆN (EXECUTION NOTES)
- *2026-12-01*: Tạo phiếu giao việc chi tiết cho `TASK-14` kế thừa `DAY17 (Memory)` và `.harness/task-template.md`.
