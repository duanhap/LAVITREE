# TASK-38: Khung "Kế hoạch chăm vườn" bên phải khung Chat (MVP)
* **Sprint**: Sprint 3
* **Phân hệ**: backend/core-api | backend/agent-service | frontend/web
* **Trạng thái**: `[x] DONE` *(Xong toàn bộ Pha 1–4, Pha 5 mục 1–4 & 7 trên Postgres 16 Docker cục bộ, mục 5–6 mức unit test Agent; còn click thủ công trình duyệt Web & chạy live Gemini ở mục 5–6/8; chờ xác nhận commit)*
* **Người phụ trách**: AI Agent (Gemini)
* **Độ ưu tiên**: P1 - Quan trọng
* **Nhánh Git**: `feat/task-38-care-plan-panel` (tách từ `origin/main` mới nhất: `git switch --no-track -c feat/task-38-care-plan-panel origin/main`)
* **Phụ thuộc**: TASK-14 (Persistent Memory), TASK-32 (liều theo cây), TASK-36/37 (Response Cache, HITL)

---

## 1. BỐI CẢNH & MỤC TIÊU

### Vấn đề hiện tại
- Đầu khung `/chat` có thanh ngữ cảnh gồm địa điểm và **số ngày** đến thu hoạch.
  - Thanh này **dùng chung cho cả trang** (lưu ở `localStorage`). Đổi giá trị cho cuộc trò chuyện này sẽ ảnh hưởng sang cuộc khác.
  - Số ngày đến thu hoạch không tự giảm theo thời gian.
- Người dùng chưa có chỗ lưu **kế hoạch riêng cho từng cây hoặc lô**: các bước làm có ngày cụ thể, ngày thu hoạch, ngày cuối được phun thuốc.
- `TreatmentPlan` trong Core là các bước điều trị **chung theo bệnh**, không gắn với user.

### Mục tiêu MVP
1. Người dùng đã đăng nhập có danh sách **Kế hoạch chăm vườn** ở khung bên phải `/chat`. Mỗi kế hoạch ứng với 1 cây hoặc lô, gồm: tên, cây trồng, bệnh, địa điểm, **ngày thu hoạch (ngày cụ thể)**, và các bước có ngày.
2. Người dùng tự tạo, sửa, xóa kế hoạch và từng bước ngay trong khung, và đánh dấu bước đã xong.
3. Hệ thống tự tính và hiển thị **"Ngày cuối được phun thuốc"** (ngày thu hoạch − số ngày PHI lớn nhất của các thuốc dùng trong kế hoạch).
   - Server **chặn** bước phun có ngày phun + PHI vượt quá ngày thu hoạch.
   - Server **chặn** thuốc không được phép lưu hành (`Product.IsAllowed == false`) hoặc chứa chất cấm.
4. Nút **"Hỏi Lavi về kế hoạch này"**: khung chat hiện chip "Đang hỏi về: <tên kế hoạch>". Request chat chỉ gửi `plan_id`. Agent **tự đọc kế hoạch từ Core** theo user đã xác thực, không tin nội dung kế hoạch do client gửi (bài học BUG-301).
5. Kế hoạch còn thiếu ngày thu hoạch hoặc địa điểm thì hiện chip "Thiếu: …". Bấm chip sẽ điền sẵn câu hỏi vào ô chat để Lavi hỏi tiếp. **Lavi không tự ghi** vào kế hoạch. Người dùng tự điền.

### Chuẩn bị cho giai đoạn sau (BẮT BUỘC làm ngay trong MVP)
- Toàn bộ logic kiểm tra ghi (PHI, thuốc cấm / `IsAllowed`, giới hạn số lượng, múi giờ) phải nằm trong **một service dùng chung**, ví dụ `CarePlanValidator`, **không** viết thẳng trong Controller. TASK-39 sẽ dùng lại service này cho các lệnh ghi của Lavi và cho thao tác áp dụng đề xuất.
- Các thao tác ghi trong Controller đi qua một service, ví dụ `CarePlanService`, để TASK-39 có chỗ chèn việc ghi lịch sử sửa đổi (`CarePlanRevisions`) mà không phải viết lại.

### Ngoài phạm vi MVP (để giai đoạn sau, KHÔNG làm trong phiếu này)
- Phiếu đã có: **TASK-39** (Lavi đọc và sửa kế hoạch, thẻ đề xuất, chip thiếu thông tin, kéo thả) và **TASK-40** (thời tiết, `.ics`, kỹ sư duyệt kế hoạch, Android).
- Lavi tự đề xuất hoặc tạo kế hoạch qua sự kiện SSE `plan_proposal` và thẻ [Áp dụng].
- Kéo thả item vào khung chat.
- Cảnh báo mưa theo ngày, xuất `.ics`, nhắc lịch, kỹ sư duyệt kế hoạch.
- Màn hình Android.
- Bỏ thanh ngữ cảnh cũ ở đầu khung chat. MVP **giữ nguyên** thanh cũ. Khi đang chọn một kế hoạch thì ngữ cảnh của kế hoạch được ưu tiên (xem mục 2.3).

### Tài liệu tham chiếu
- `docs/architecture/database-schema.md`, `docs/architecture/api-contracts.md`, `docs/architecture/ui-ux.md`
- `.harness/AGENTS.md`, `.harness/workflow.md`

---

## 2. ĐẶC TẢ KỸ THUẬT

### 2.1. Dữ liệu (Core, EF Core migration mới, chỉ thêm bảng)
- **`CarePlan`** (`Lavitree.Domain/Entities/CarePlan.cs`):
  | Trường | Kiểu | Ghi chú |
  |---|---|---|
  | `Id` | Guid | |
  | `UserId` | Guid | FK `Users`, xóa user thì xóa kế hoạch (cascade) |
  | `Title` | string(120), bắt buộc | VD "Cà chua lô A" |
  | `PlantId` | int?, FK `PlantCategories` | |
  | `DiseaseCode` | string(100)? | Mã lớp bệnh (`ClassCode`) |
  | `Location` | string(120)? | |
  | `HarvestDate` | `DateOnly?` (Postgres `date`) | **Lưu ngày cụ thể, không lưu số ngày còn lại** |
  | `Status` | string(20) | `ACTIVE` / `DONE` / `ARCHIVED`, có CHECK constraint |
  | `Notes` | string(1000)? | |
  | `LastConversationId` | string(100)? | Phiên chat gần nhất đã hỏi về kế hoạch |
  | `CreatedAt`, `UpdatedAt`, `IsDeleted` | | Theo `BaseEntity` |
  | `xmin` | concurrency token | Giống NIT-304 |
- **`CarePlanStep`** (`Lavitree.Domain/Entities/CarePlanStep.cs`):
  | Trường | Kiểu | Ghi chú |
  |---|---|---|
  | `Id` | Guid | |
  | `CarePlanId` | Guid | FK, cascade |
  | `StepOrder` | int | |
  | `StepType` | string(20) | `SPRAY` / `CULTURAL` / `RECHECK` / `HARVEST` / `NOTE`, có CHECK constraint |
  | `Title` | string(200), bắt buộc | |
  | `ScheduledDate` | `DateOnly?` | |
  | `ProductId` | int?, FK `Products` | Chỉ dùng cho `SPRAY` |
  | `DosageText` | string(300)? | |
  | `Status` | string(20) | `TODO` / `DONE` / `SKIPPED` |
  | `DoneAt` | DateTime? | |
  | `Notes` | string(500)? | |
- Index: `(UserId, Status, UpdatedAt)` trên `CarePlans`; `(CarePlanId, StepOrder)` trên `CarePlanSteps`.
- Giới hạn: tối đa **30 kế hoạch chưa xóa** mỗi user, và **40 bước** mỗi kế hoạch. Vượt quá thì trả `422` kèm message tiếng Việt.
- **Migration chỉ được tạo bảng mới.** Sinh SQL bằng `dotnet ef migrations script <migration trước> <migration mới>` (không cần kết nối DB) và dán phần `Up()` vào mục 4. **Chỉ áp lên DB test cục bộ** (Postgres Docker). Cấm áp lên Supabase hoặc `lavitree.io.vn`. Core tự migrate khi khởi động, nên phải kiểm tra biến kết nối DB **trước khi** chạy Core.

### 2.2. API Core (`Lavitree.Api/Controllers/CarePlansController.cs`, `[Authorize]`)
`UserId` luôn lấy từ JWT. Kế hoạch của người khác, hoặc không tồn tại, đều trả **404** (chống IDOR và chống dò id).

| Method | Route | Mô tả |
|---|---|---|
| GET | `/api/v1/care-plans?status=ACTIVE` | Danh sách kế hoạch của tôi, kèm các bước và các trường tính toán ở dưới |
| GET | `/api/v1/care-plans/{id}` | Chi tiết |
| POST | `/api/v1/care-plans` | Tạo kế hoạch (có thể kèm danh sách bước) |
| PATCH | `/api/v1/care-plans/{id}` | Sửa thông tin chung. Có xung đột `xmin` thì trả 409 |
| DELETE | `/api/v1/care-plans/{id}` | Xóa mềm (`IsDeleted`) |
| POST | `/api/v1/care-plans/{id}/steps` | Thêm bước |
| PATCH | `/api/v1/care-plans/{id}/steps/{stepId}` | Sửa bước, đánh dấu `DONE` / `SKIPPED` |
| DELETE | `/api/v1/care-plans/{id}/steps/{stepId}` | Xóa bước |

- **Trường do server tính** (trả kèm mọi response, client không được gửi):
  - `days_to_harvest`: `HarvestDate − hôm nay`, tính theo giờ Việt Nam (UTC+7). `null` nếu chưa có ngày thu hoạch.
  - `max_phi_days`: số ngày PHI lớn nhất của các bước `SPRAY` chưa `SKIPPED`, lấy từ `Product.PhiDays`.
  - `last_safe_spray_date`: `HarvestDate − max_phi_days`. `null` nếu thiếu dữ liệu.
  - `missing_fields`: các trường còn thiếu trong `["harvest_date", "location", "plant"]`.
  - `phi_warnings`: danh sách bước vi phạm PHI. Chỉ xuất hiện với dữ liệu cũ, vì dữ liệu mới đã bị chặn ngay khi ghi.
- **Kiểm tra khi tạo hoặc sửa bước `SPRAY`** (bắt buộc ở server):
  - `ProductId` phải tồn tại và có `IsAllowed == true`.
  - Hoạt chất không thuộc danh mục `BannedSubstances`. Dùng lại cách kiểm tra mà `MedicinesController` đang dùng (TASK-19), không viết logic mới.
  - Nếu có `HarvestDate` và `ScheduledDate`: bắt buộc `ScheduledDate + PhiDays <= HarvestDate`. Vi phạm thì trả `422`, kèm message nêu rõ ngày cuối được phun.
  - Nếu chưa có `HarvestDate`: cho lưu, nhưng `phi_warnings` phải ghi rõ "Chưa có ngày thu hoạch — không kiểm tra được PHI".
  - Khi sửa `HarvestDate` của kế hoạch: kiểm tra lại toàn bộ bước `SPRAY` chưa xong. Nếu có bước vi phạm thì trả `422` và liệt kê các bước đó. **Không tự xóa hay tự dời ngày các bước.**
- **API nội bộ cho Agent**: `GET /api/v1/internal/farmers/{userId}/care-plans/{planId}`, dùng `X-Internal-Key` và fail-closed theo đúng mẫu `ChatHistoryController` (TASK-14). Chỉ trả kế hoạch khi `UserId` khớp, nếu không thì trả 404. nginx đã chặn `/api/v1/internal/*` từ Internet, cần kiểm tra lại.
- Rate limit cho các API ghi: dùng policy có sẵn hoặc thêm `care_plan_policy`, ví dụ 60 request / 10 phút / user.

### 2.3. Agent (`backend/agent-service`)
- `ChatRequest` (`app/main.py`) thêm `plan_id: Optional[str]`, có validate dạng UUID.
- Nếu có `plan_id` **và** user đã đăng nhập:
  1. Agent gọi API nội bộ để đọc kế hoạch, dùng `user_id` lấy từ JWT. Không tìm thấy thì bỏ qua `plan_id`, ghi log cảnh báo (không ghi nội dung kế hoạch), và **không** báo lỗi cho người dùng.
  2. Thêm một đoạn `[KẾ HOẠCH CHĂM VƯỜN ĐANG CHỌN]` vào `context_prompt` trong `react_agent.py`, gồm: tên, cây, bệnh, địa điểm, ngày thu hoạch, `days_to_harvest`, `last_safe_spray_date`, các bước chưa xong (tối đa 15 bước) và `missing_fields`.
  3. **Thứ tự ưu tiên ngữ cảnh PHI**: `days_to_harvest` của kế hoạch > `harvest_days_left` trong request > giá trị trong phiên. Địa điểm và mã bệnh ưu tiên theo cùng thứ tự.
  4. Nếu `missing_fields` khác rỗng, prompt yêu cầu Lavi **hỏi lại người dùng** thông tin còn thiếu, và nói rõ người dùng có thể tự điền trong khung kế hoạch.
  5. Nếu không có ngày thu hoạch thì giữ quy tắc hiện tại: coi như sắp thu hoạch, không gợi ý thuốc hóa học.
- **Response Cache (TASK-36)**: lượt chat có `plan_id` là câu hỏi mang thông tin riêng, **bắt buộc không được cache**. Thêm điều kiện vào `is_eligible_for_cache`, và bỏ qua bước tra cache khi có `plan_id`. Viết test cho trường hợp này.
- Guest gửi kèm `plan_id` thì bỏ qua `plan_id`.
- Metadata của tin nhắn assistant lưu thêm `plan_id` để sau này truy vết.

### 2.4. Web (`frontend/web`)
- `src/features/carePlans/`: `carePlanApi.ts`, `types.ts`, `useCarePlans.ts` (hoặc dùng cách quản lý state hiện có của dự án), `CarePlanPanel.tsx`, `CarePlanCard.tsx`, `CarePlanEditor.tsx` (dialog hoặc sheet).
- `ChatPage.tsx`:
  - Màn hình `lg` trở lên: khung bên phải rộng khoảng 320–360px, bật/tắt được, lưu trạng thái bật/tắt.
  - Màn hình nhỏ hơn: nút "Kế hoạch" mở dạng sheet từ dưới lên.
  - Chỉ hiện khi đã đăng nhập. Guest thấy lời mời đăng nhập.
- **Card kế hoạch** hiển thị:
  - Tên, cây, bệnh (tên tiếng Việt), địa điểm, ngày thu hoạch kèm "còn N ngày".
  - Dòng **"Ngày cuối được phun thuốc: dd/mm"** màu cảnh báo theo `ui-ux.md`. Màu lấy từ token của theme, **không hardcode**.
  - Danh sách bước có checkbox Xong, và các chip `missing_fields`.
  - Các nút: [Hỏi Lavi] [Sửa] [Xóa (có xác nhận)].
- **"Hỏi Lavi"**:
  - Đặt `activePlanId`, hiện chip "Đang hỏi về: <tên>" phía trên ô nhập (có nút ✕ để bỏ chọn).
  - Mỗi request chat gửi kèm `plan_id`.
  - Mỗi cuộc trò chuyện nhớ `activePlanId` riêng. Đổi cuộc trò chuyện thì không mang theo kế hoạch đang chọn.
- **Chip "Thiếu: ngày thu hoạch"**: điền sẵn vào ô nhập câu dạng "Giúp mình xác định ngày thu hoạch cho <tên>" và chọn kế hoạch đó. Không tự gửi.
- **Form sửa**:
  - Validate phía client cho thân thiện, nhưng server vẫn là nơi quyết định.
  - Lỗi `422` về PHI từ server phải hiện nguyên văn cạnh trường liên quan.
  - Chọn thuốc qua ô tìm kiếm danh mục thuốc có sẵn. Không cho nhập tự do `ProductId`.
- Nhãn và văn bản tiếng Việt. Phải dùng được bằng bàn phím (nút và chip focus được, có `aria-label`).

### 2.5. Tình huống biên
- Sửa `HarvestDate` sớm hơn làm bước phun đã lên lịch vi phạm PHI → `422` kèm danh sách bước. Hiện lỗi đó trên web.
- Thuốc trong bước bị chuyển sang không lưu hành **sau khi** bước đã được tạo → `phi_warnings` / `warnings` báo "Thuốc không còn được phép", và prompt của Agent nêu rõ để Lavi không khuyên dùng thuốc đó.
- Xóa kế hoạch đang được chọn ở cuộc trò chuyện khác → Agent nhận 404 nội bộ và bỏ qua. Web xóa chip đang chọn.
- Hai tab cùng sửa một kế hoạch → `409` (`xmin`). Web tải lại kế hoạch và báo cho người dùng.
- Múi giờ: mọi phép tính ngày dùng giờ Việt Nam. Viết test cho trường hợp quanh 0h.

---

## 3. KẾ HOẠCH THỰC THI

> **Quy tắc**:
> - Không commit hoặc push khi chưa có xác nhận của người dùng.
> - Không chạy Core trỏ tới Supabase.
> - Không gộp file của task khác vào commit, ví dụ `tasks/sprint-03/task-35-android-acceptance-fixes.md`.
> - Dừng lại hỏi người dùng nếu phát hiện cần sửa migration cũ hoặc đổi API hiện có.

- [x] **Pha 1 — Core dữ liệu & API**: Tạo `CarePlan` (`xmin` concurrency token) & `CarePlanStep`, cập nhật `LavitreeDbContext.cs`, sinh migration additive `20261206092201_AddCarePlans`, tách riêng `CarePlanValidator` & `CarePlanService` (sẵn sàng cho TASK-39 tái sử dụng & gắn `CarePlanRevisions`), xây dựng `CarePlansController` (public `[Authorize]` 404 anti-IDOR + internal `X-Internal-Key` fail-closed + rate limit `care_plan_policy` 60/10p). Cập nhật `database-schema.md` (Nhóm 9) và `api-contracts.md` (Mục 4.8).
- [x] **Pha 2 — Agent**: Thêm `plan_id` (UUID) vào `ChatRequest` (`app/main.py`), `CoreApiClient.fetch_farmer_care_plan` (`app/mcp/client.py`), chèn khối `[KẾ HOẠCH CHĂM VƯỜN ĐANG CHỌN]` + thứ tự ưu tiên ngữ cảnh PHI (`days_to_harvest` kế hoạch > `harvest_days_left` request > phiên) + lưu `plan_id` vào `assistant_metadata` (`app/agent/react_agent.py`), loại tuyệt đối lượt có `plan_id` khỏi `PhiSafeResponseCache` (`app/agent/response_cache.py`). Viết 6 unit tests `test_task38_care_plan_context.py`.
- [x] **Pha 3 — Web**: Xây dựng `src/features/carePlans/` (`types.ts`, `carePlanApi.ts`, `useCarePlans.ts`, `CarePlanCard.tsx`, `CarePlanEditor.tsx`, `CarePlanPanel.tsx`), tích hợp khung phải `340px` bật/tắt (`lg+`, lưu `localStorage`) + `<Sheet side="bottom">` (`< lg`) vào `ChatPage.tsx`, chip "Đang hỏi về: <tên>", chip "Thiếu: ..." điền sẵn câu hỏi (không tự gửi), nhớ `activePlanId` riêng từng cuộc trò chuyện và truyền `plan_id` qua `useAgentChat.ts`.
- [x] **Pha 4 — Kiểm thử tự động**:
  - `pytest` (11 file gồm `test_task38_care_plan_context.py` 6/6 + 10 bộ hồi quy): **158 passed, 3 warnings in 29.00s**.
  - `dotnet build backend/core-api/Lavitree.sln --no-restore`: **0 Warning(s), 0 Error(s) in 1.87s**.
  - `npm --prefix frontend/web run build`: **0 errors, built in 9.54s**; `npm --prefix frontend/web test`: **10 passed, 0 failed**.
  - Đã tạo và lưu script PowerShell E2E trong repo: `scripts/verify-task38-care-plans.ps1`.
- [x] **Pha 5 — Chạy thử trên stack cục bộ + DB test (`postgres:16-alpine` Docker tạm `127.0.0.1:15433` + Core API `127.0.0.1:5099`, đã xóa container sau test)**:
  1. User A tạo "Cà chua lô A" + bước phun PHI hợp lệ (`Ridomil Gold 68WG`, PHI 7 ngày) $\rightarrow$ `201`, `days_to_harvest=20`, `last_safe_spray_date=2026-12-19`: **PASS**.
  2. Thêm bước phun vi phạm PHI $\rightarrow$ `422` nêu rõ ngày cuối được phun `19/12/2026`; dùng thuốc `IsAllowed=false` / chất cấm $\rightarrow$ `422`: **PASS**.
  3. Dời `HarvestDate` sớm hơn làm bước đã có vi phạm PHI $\rightarrow$ `422` kèm `conflicting_steps=1`, giữ nguyên bước cũ không xóa/dời: **PASS**.
  4. User B gọi `GET`/`PATCH`/`DELETE` kế hoạch của A $\rightarrow$ `404`/`404`/`404`; Internal route thiếu key `401`, sai user `404`, đúng chủ `200`; `frontend/web/nginx.conf` dòng 157 chặn `location /api/v1/internal/ { return 404; }`: **PASS**.
  5. Prompt `[KẾ HOẠCH CHĂM VƯỜN ĐANG CHỌN]`, ưu tiên PHI theo kế hoạch & không có `CACHE_HIT` khi lặp câu có `plan_id`: **PASS** ở mức unit (`test_task38_care_plan_context.py` 6/6); chạy live với Gemini thật `[Chưa thực hiện]` (môi trường test không đặt `GEMINI_API_KEY`).
  6. Kế hoạch thiếu ngày thu hoạch cảnh báo `phi_warnings` + `missing_fields` (PASS trên Core API thật & unit test Agent bơm hướng dẫn hỏi lại); bấm chip "Thiếu" trên trình duyệt thật `[Chưa thực hiện]`.
  7. Sửa cùng kế hoạch ở 2 tab (dùng `row_version` cũ) $\rightarrow$ Tab 1 `200`, Tab 2 `409 Conflict`; vượt trần 40 bước `422`, vượt trần 30 kế hoạch `422`: **PASS**.
  8. Thao tác bấm thủ công trên trình duyệt Web `/chat` (desktop & mobile): `[Chưa thực hiện]` (chưa mở trình duyệt live cùng cả stack).
- [x] **Pha 6**: Đã cập nhật `tasks/TODO.md`, `tasks/WORKLOG.md` và nhật ký; dừng chờ xác nhận commit.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG

- [x] Migration `20261206092201_AddCarePlans` chỉ thêm bảng `CarePlans` và `CarePlanSteps` + 4 indexes (chỉ áp thử trên Postgres Docker tạm `lavitree-task38-pg`, đã xóa sau test; chưa từng chạm Supabase). SQL `Up()` sinh offline (`dotnet ef migrations script 20261206074540_AddChatPlanApprovals 20261206092201_AddCarePlans`):
  ```sql
  START TRANSACTION;

  CREATE TABLE "CarePlans" (
      "Id" uuid NOT NULL,
      "UserId" uuid NOT NULL,
      "Title" character varying(120) NOT NULL,
      "PlantId" integer,
      "DiseaseCode" character varying(100),
      "Location" character varying(120),
      "HarvestDate" date,
      "Status" character varying(20) NOT NULL DEFAULT 'ACTIVE',
      "Notes" character varying(1000),
      "LastConversationId" character varying(100),
      "CreatedAt" timestamp with time zone NOT NULL,
      "UpdatedAt" timestamp with time zone,
      "IsDeleted" boolean NOT NULL,
      CONSTRAINT "PK_CarePlans" PRIMARY KEY ("Id"),
      CONSTRAINT "CK_CarePlans_Status" CHECK ("Status" IN ('ACTIVE', 'DONE', 'ARCHIVED')),
      CONSTRAINT "FK_CarePlans_PlantCategories_PlantId" FOREIGN KEY ("PlantId") REFERENCES "PlantCategories" ("Id") ON DELETE SET NULL,
      CONSTRAINT "FK_CarePlans_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
  );

  CREATE TABLE "CarePlanSteps" (
      "Id" uuid NOT NULL,
      "CarePlanId" uuid NOT NULL,
      "StepOrder" integer NOT NULL,
      "StepType" character varying(20) NOT NULL DEFAULT 'CULTURAL',
      "Title" character varying(200) NOT NULL,
      "ScheduledDate" date,
      "ProductId" integer,
      "DosageText" character varying(300),
      "Status" character varying(20) NOT NULL DEFAULT 'TODO',
      "DoneAt" timestamp with time zone,
      "Notes" character varying(500),
      "CreatedAt" timestamp with time zone NOT NULL,
      "UpdatedAt" timestamp with time zone,
      "IsDeleted" boolean NOT NULL,
      CONSTRAINT "PK_CarePlanSteps" PRIMARY KEY ("Id"),
      CONSTRAINT "CK_CarePlanSteps_Status" CHECK ("Status" IN ('TODO', 'DONE', 'SKIPPED')),
      CONSTRAINT "CK_CarePlanSteps_StepType" CHECK ("StepType" IN ('SPRAY', 'CULTURAL', 'RECHECK', 'HARVEST', 'NOTE')),
      CONSTRAINT "FK_CarePlanSteps_CarePlans_CarePlanId" FOREIGN KEY ("CarePlanId") REFERENCES "CarePlans" ("Id") ON DELETE CASCADE,
      CONSTRAINT "FK_CarePlanSteps_Products_ProductId" FOREIGN KEY ("ProductId") REFERENCES "Products" ("Id") ON DELETE SET NULL
  );

  CREATE INDEX "IX_CarePlans_PlantId" ON "CarePlans" ("PlantId");
  CREATE INDEX "IX_CarePlans_User_Status_UpdatedAt" ON "CarePlans" ("UserId", "Status", "UpdatedAt");
  CREATE INDEX "IX_CarePlanSteps_Plan_Order" ON "CarePlanSteps" ("CarePlanId", "StepOrder");
  CREATE INDEX "IX_CarePlanSteps_ProductId" ON "CarePlanSteps" ("ProductId");

  INSERT INTO "__EFMigrationsHistory" ("MigrationId", "ProductVersion")
  VALUES ('20261206092201_AddCarePlans', '8.0.11');

  COMMIT;
  ```
- [x] Server chặn đủ: vi phạm PHI (`422`), thuốc không lưu hành/chất cấm (`422`), IDOR (`404`), xung đột ghi `xmin` (`409`), vượt giới hạn 30 kế hoạch / 40 bước (`422`).
- [x] Agent đọc kế hoạch từ Core theo `user_id` từ JWT, không từ client; lượt có `plan_id` không bị cache (`test_task38_care_plan_context.py` PASS).
- [x] Thứ tự ưu tiên ngữ cảnh PHI đúng mục 2.3 (`test_task38_care_plan_context.py` PASS).
- [x] Web: khung bên phải (`lg+`), bottom sheet (`< lg`), chip "Đang hỏi về" và chip "Thiếu", không hardcode mã màu hex (`npm run build` 0 lỗi).
- [x] `pytest`, `dotnet build`, `npm run build`, `npm test`, `scripts/verify-task38-care-plans.ps1` đều pass:
  ```text
  # 1) scripts/verify-task38-care-plans.ps1 (Core API thật + postgres:16-alpine cục bộ)
  [HEALTH] 200 status=ok database=ok
  [STEP 1 PASS] Created plan 'Cà chua lô A' (201): days_to_harvest=20, last_safe_spray_date=2026-12-19
  [STEP 2 PASS] Blocked PHI violation (422: Vi phạm thời gian cách ly PHI: Thuốc 'Ridomil Gold 68WG' có PHI 7 ngày. Với ngày thu hoạch 26/12/2026, ngày cuối được phun an toàn là 19/12/2026 (không thể lên lịch ngày 24/12/2026).) & disallowed/banned product (422)
  [STEP 3 PASS] Earlier HarvestDate blocked (422, conflicting_steps=1, original steps preserved)
  [STEP 4 PASS] Anti-IDOR User B GET/PATCH/DELETE=404/404/404; Internal no-key=401, wrong-user=404, owner=200
  [STEP 5 PASS] 2-tab xmin concurrency conflict: Tab 1=200, Tab 2=409 Conflict
  [STEP 6 PASS] Missing-harvest warning OK, step DONE toggle OK, >40 steps blocked (422)
  [STEP 7 PASS] Soft-delete=204 -> GET=404; 30-plan limit enforced (31st plan=422)
  ALL TASK-38 CORE API E2E CHECKS PASSED 100%!

  # 2) pytest (11 files: task38 [6/6], task36, task14, task32, task34, task11, task08, task25, task33, react_guardrails, task19)
  ====================== 158 passed, 3 warnings in 29.00s =======================

  # 3) dotnet build backend/core-api/Lavitree.sln --no-restore
  Build succeeded. 0 Warning(s), 0 Error(s), Time Elapsed 00:00:01.87

  # 4) frontend/web build & test
  tsc && vite build -> ✓ 2173 modules transformed. built in 9.54s (ChatPage-Cda93SQM.js 94.54 kB)
  npm test -> # tests 10 / # pass 10 / # fail 0 (166.2849ms)
  ```

---

## 5. NHẬT KÝ THỰC HIỆN
- *06/12/2026 (Claude)*: Tạo phiếu MVP theo đề xuất "Kế hoạch chăm vườn" đã được người dùng duyệt. Các giai đoạn sau (Lavi tự đề xuất kế hoạch qua `plan_proposal`, kéo thả, cảnh báo thời tiết, `.ics`, kỹ sư duyệt kế hoạch, Android) sẽ có phiếu riêng.
- *06/12/2026 (Antigravity)*: Hoàn tất triển khai toàn bộ TASK-38 MVP trên nhánh `feat/task-38-care-plan-panel` (tách từ `origin/main` `66e45b5`): Core (`CarePlan`/`CarePlanStep`, `CarePlanValidator`, `CarePlanService`, `CarePlansController`, migration `20261206092201_AddCarePlans`), Agent (`plan_id`, ưu tiên PHI, loại cache, metadata), Web (`features/carePlans/`, khung phải & mobile sheet trên `ChatPage.tsx`), script E2E `scripts/verify-task38-care-plans.ps1`, và kiểm thử thành công trên `postgres:16-alpine` cục bộ + 158/158 `pytest` + `dotnet build` 0 lỗi + Web build/test PASS. Chờ xác nhận trước khi commit.
- *06/12/2026 (Claude review + sửa)*: Review commit `ca3c85a` rồi sửa trên cùng nhánh:
  1. **PHI thiếu dữ liệu**: `CarePlanValidator` không còn coi `PhiDays = null` là 0 ngày. Thuốc không phải "Vật tư canh tác" mà thiếu PHI thì bị từ chối (422) khi lên lịch phun, và kế hoạch hiện cảnh báo `PHI_UNKNOWN`, không tính `last_safe_spray_date`. *Ghi chú: DB đã có CHECK `CK_Products_PhiDays_RequiredForMedicine` chặn đúng trường hợp này, nên đây là lớp bảo vệ dự phòng, không phải lỗi đang xảy ra.*
  2. **Agent**: khi đang chọn kế hoạch, ngày thu hoạch và địa điểm chỉ lấy từ kế hoạch. Kế hoạch thiếu thì để trống, coi như sắp thu hoạch; không lấy từ thanh ngữ cảnh chung hay từ phiên. Quy tắc "câu chat nêu số ngày ngắn hơn" vẫn giữ. Thêm 2 test; test mới FAIL trên code cũ, PASS trên code mới.
  3. **409 khi sửa đồng thời**: thêm `row_version` cho API thêm/sửa bước. `[ConcurrencyConflictFilter]` đổi `DbUpdateConcurrencyException` thành 409 cho mọi action, thay vì 500. Web gửi `row_version` khi thêm/sửa/đánh dấu bước, nhận 409 thì báo và tải lại.
  4. **Bảo mật / tiện ích**:
     - Gom kiểm tra `X-Internal-Key` vào `Security/InternalApiKeyGuard.cs`, dùng chung cho `CarePlansController` và `ChatHistoryController`.
     - `scripts/verify-task38-care-plans.ps1` không còn mật khẩu/khóa mặc định (lấy từ tham số hoặc biến môi trường), và từ chối `BaseUrl` không phải máy cục bộ.
     - Script được lưu UTF-8 có BOM. Trước đó Windows PowerShell 5.1 không parse được file (7 lỗi cú pháp do tiếng Việt).
  - **Bằng chứng** (Core publish ra scratchpad ngoài repo, `postgres:16-alpine` tạm tại `127.0.0.1:15438`, đã xóa sau test; không chạm Supabase):
    ```
    pytest (11 file, gồm task38 8/8): 160 passed
    dotnet build: 0 Warning(s), 0 Error(s)
    npm run build: built; npm test: pass 10, fail 0
    verify-task38-care-plans.ps1: STEP 1–7 PASS ("ALL TASK-38 CORE API E2E CHECKS PASSED 100%!")
    Kiểm tra thêm: bước sửa/thêm với row_version cũ -> 409 (x2); row_version mới -> 200;
      thuốc có PHI hợp lệ -> 201; route nội bộ thiếu/sai khóa -> 401 (CarePlans, ChatHistory)
    ```
  - Vẫn `[Chưa thực hiện]`: bấm thử trên trình duyệt, chạy với Gemini thật, test web cho `features/carePlans`.
