# TASK-49: Bộ lập lịch Kế hoạch chăm vườn — Code tính giới hạn, Lavi đề xuất, Người dùng duyệt (Thời tiết, Ngày bận, Tránh trùng thuốc) — Giai đoạn 4
* **Sprint**: Sprint 3 (nối tiếp chuỗi TASK-38/39/40). Sprint 4 chỉ làm bằng chứng, không nhận tính năng mới.
* **Phân hệ**: backend/core-api | backend/agent-service | frontend/web
* **Trạng thái**: `[x] DONE (chờ xác nhận commit)` *(11/12/2026: xong Pha 0–5 trên nhánh `feat/task-49-care-plan-scheduler`; chưa commit, chưa áp migration lên Supabase)*
* **Người phụ trách**: AI Agent (Claude)
* **Độ ưu tiên**: P2 - Cải tiến mở rộng
* **Nhánh Git**: `feat/task-49-care-plan-scheduler` (tách từ `origin/main` mới nhất)
* **Phụ thuộc**:
  - TASK-38/39: `CarePlans`, `CarePlanValidator`, `CarePlanProposals`, thẻ đề xuất.
  - TASK-29/32: `ProductUsageRules` (liều theo cây hoặc bệnh, có `ActionGroup`, `IsVerified`).
  - Cờ `no_season_limit` trong `UsageProfile` ("Không giới hạn lần / vụ" cho vật tư canh tác). Đã merge vào `main` qua PR #95 (cùng TASK-39).
  - TASK-40 Pha 1 (thời tiết theo bước): không bắt buộc. Nếu TASK-40 chưa xong thì dùng thẳng `IWeatherService`.

---

## 1. BỐI CẢNH & MỤC TIÊU

### Hiện trạng (đã kiểm tra code ngày 11/12/2026)
- Chưa có bộ tự xếp lịch nào. Người dùng **tự tạo từng bước** kèm ngày. Lavi chỉ **đề xuất** từng bước rời qua thẻ đề xuất (TASK-39).
- Phiếu liều đã có sẵn các con số `interval_days`, `max_applications_per_season`, `avoid_rain_hours` và `time_of_day`, nhưng **chưa có code nào dùng chúng để tính ngày**. Hiện chúng chỉ được dùng để hiển thị và kiểm tra form.
- `CarePlanValidator` chỉ chặn 2 trường hợp: (1) phun cộng PHI vượt ngày thu hoạch, (2) thuốc cấm hoặc `IsAllowed == false`. Nó **không** kiểm tra khoảng cách giữa 2 lần, số lần tối đa mỗi vụ, hay trùng lịch giữa các kế hoạch.
- TASK-40 chỉ **cảnh báo** mưa và không tự dời ngày.
- Thiết kế đích nằm ở `docs/architecture/treatment-schedule-design.md` mục 4. Phiếu này hiện thực mục đó trên bảng `CarePlans` / `CarePlanSteps` đang có, thay cho các bảng `CareSchedules` / `CareTasks` trong tài liệu thiết kế cũ.

### Mục tiêu
Người dùng bấm **"Gợi ý lịch"** trên một kế hoạch, hoặc nói với Lavi "lên lịch giúp tôi". Hệ thống trả về **bản nháp lịch** gồm từng ngày, buổi, sản phẩm, liều và lý do. Người dùng xem, sửa rồi bấm **[Áp dụng]**. Bản nháp tính đến:
1. Liều, khoảng cách, số lần tối đa và PHI của từng sản phẩm, lấy theo phiếu đã duyệt.
2. **Thời tiết**: tránh ngày có nguy cơ mưa trong khung `avoid_rain_hours`, nếu sản phẩm không chống rửa trôi.
3. **Ngày bận** của người dùng: thứ cố định trong tuần, hoặc ngày cụ thể.
4. **Tránh trùng lịch** với các bước phun hoặc bón đã có ở **mọi kế hoạch ACTIVE** của người dùng.
5. **Luân phiên nhóm thuốc** (`ActionGroup`) để chống kháng thuốc.

### Phân vai (bắt buộc giữ đúng)
| Ai | Làm gì | Không được làm |
|---|---|---|
| **Code** (`CareScheduler`, hàm thuần) | Tính mọi con số: ngày, số lần, điểm dừng, PHI, luân phiên, dời vì mưa hoặc ngày bận. Kết quả tất định: cùng đầu vào thì cùng đầu ra. | Gọi LLM |
| **Lavi** | Hỏi người dùng còn thiếu gì (ngày bận, sản phẩm đang có). Gọi tool tạo bản nháp. Giải thích bản nháp bằng lời dễ hiểu. Chuyển yêu cầu sửa của người dùng ("dời sang thứ 7") thành thẻ đề xuất. | Tự đặt ngày, liều hay số lần. Ghi thẳng bước `SPRAY` hoặc `FERTILIZE` (vẫn là nhóm B của TASK-39). |
| **Người dùng** | Khai ngày bận. Chọn sản phẩm. Bấm Áp dụng hoặc Bỏ qua. Sửa tay từng bước. | — |
| **Kỹ sư** | Duyệt kế hoạch sau khi đã áp dụng (TASK-40 Pha 3) | — |

### Ngoài phạm vi
- Tự ghi lịch khi người dùng chưa bấm Áp dụng, **kể cả việc dời vì mưa**. Mưa chỉ sinh thẻ đề xuất "dời bước X".
- Gợi ý **pha chung** nhiều thuốc trong một bình. Hiện chưa có dữ liệu tương thích nên mặc định không pha chung (xem 2.3, mục R8).
- Push notification hoặc nhắc lịch từ server (Android nhắc cục bộ ở TASK-40).
- Lập lịch cho thuốc **chưa có phiếu đã duyệt**.

---

## 2. ĐẶC TẢ KỸ THUẬT

### 2.1. Dữ liệu mới (migration chỉ thêm bảng hoặc cột, chỉ áp lên DB test cục bộ)
- **`CareSchedulePreferences`** (mỗi người dùng 1 dòng):
  | Trường | Kiểu | Ghi chú |
  |---|---|---|
  | `UserId` | Guid PK, FK `Users` | Xóa user thì xóa luôn (cascade) |
  | `BusyWeekdays` | int (bitmask, bit 0 = Thứ 2 … bit 6 = Chủ nhật) | Mặc định 0 |
  | `MaxSpraysPerDay` | int, 1–3 | Mặc định 1, tính trên **mọi kế hoạch** của user |
  | `PreferredTimeOfDay` | string(20)? | `SANG_SOM` / `CHIEU_MAT`. Null thì lấy theo phiếu |
  | `UpdatedAt` | | |
- **`CareScheduleBusyDates`**: `Id`, `UserId`, `Date` (`DateOnly`), `Note` (string 100, có thể null). Mỗi user tối đa 60 ngày tương lai. Ngày đã qua thì bỏ qua khi đọc, không cần job xóa.
- **Cột hoặc giá trị mới trên bảng đã có. Phải hỏi trước khi làm (mục 3):**
  - `CarePlanSteps.StepType` thêm giá trị `FERTILIZE` (bón phân, rắc vật tư). Việc này đổi CHECK constraint của bảng đã có.
  - Cho phép `ProductId` ở bước `FERTILIZE` (hiện chỉ bước `SPRAY` được có `ProductId`).
  - `CarePlanSteps.TimeOfDay` string(20)? (buổi), vì hiện bảng chưa lưu buổi.
- Sinh SQL `Up()` offline và dán vào phiếu này.

### 2.2. Đầu vào của bộ lập lịch
```
ScheduleRequest {
  CarePlan plan;                       // PlantId, DiseaseCode, HarvestDate, Location
  List<int> productIds;                // người dùng chọn, hoặc Lavi gợi ý từ danh sách đã qua guardrail
  DateOnly startDate;                  // ≥ hôm nay (theo múi giờ của validator TASK-38)
  CareSchedulePreferences prefs;       // + danh sách ngày bận
  List<CarePlanStep> existingSteps;    // các bước TODO có ngày, thuộc mọi kế hoạch ACTIVE của user
  WeatherForecast? forecast;           // có thể null hoặc chỉ phủ vài ngày đầu
  DateOnly today;
}
```
- **Chọn phiếu liều** cho từng sản phẩm theo thứ tự trong thiết kế §3.1. Chỉ lấy phiếu có `IsVerified == true`. Nếu không có thì dùng phiếu mặc định `Products.UsageProfile`, và chỉ khi sản phẩm `IsAllowed`:
  1. Phiếu khớp (sản phẩm + bệnh + cây)
  2. Phiếu khớp (sản phẩm + bệnh)
  3. Phiếu khớp (sản phẩm + cây)
  4. Phiếu mặc định của sản phẩm
- Hàm thuần đặt ở `Lavitree.Application`: `CareScheduler.Plan(ScheduleRequest) → ScheduleResult`. Hàm **không** đọc DB, **không** gọi HTTP, **không** dùng `DateTime.Now`. Service bên ngoài nạp dữ liệu rồi truyền vào.

### 2.3. Quy tắc (R = ràng buộc cứng, S = ưu tiên mềm)
| Mã | Quy tắc |
|---|---|
| **R1** | Sản phẩm thiếu `interval_days`, hoặc thiếu `max_applications_per_season` mà không có `no_season_limit` → **không lập lịch** cho sản phẩm đó. Kết quả ghi `MISSING_RULE` và gợi ý "Dùng theo nhãn, hỏi kỹ sư". |
| **R2** | Thuốc cấm hoặc `IsAllowed == false` → loại. Dùng lại `CarePlanValidator`, **không** viết bộ kiểm tra thứ hai. |
| **R3** | Lần k+1 ≥ lần k + `interval_days.min`. Không bao giờ phun sớm hơn khoảng tối thiểu. |
| **R4** | Dừng khi đủ `max_applications_per_season`. Số lần **đã làm** (`DONE`) của cùng sản phẩm trong kế hoạch cũng được tính vào. |
| **R5** | Không bước nào có ngày + `PhiDays` > `HarvestDate`. Áp dụng cho cả lần đầu. |
| **R6** | `no_season_limit == true` chỉ có hiệu lực khi `MedicineType == "Vật tư canh tác"`. Gặp cờ này ở thuốc thì xử lý như thiếu dữ liệu (R1). Lịch dừng ở `HarvestDate`. Nếu không có `HarvestDate` thì dừng ở **giới hạn cứng dự phòng** (mục 3, câu b). |
| **R7** | Không xếp vào ngày bận (thứ trong `BusyWeekdays` hoặc ngày trong `CareScheduleBusyDates`). |
| **R8** | Tổng số bước `SPRAY` của user trong một ngày, tính cả các kế hoạch khác, không vượt `MaxSpraysPerDay`. Không gợi ý pha chung (đã ghi ở Ngoài phạm vi). Bước `FERTILIZE` không tính vào giới hạn này nhưng vẫn hiện cảnh báo "cùng ngày với bước phun ở kế hoạch X". |
| **R9** | Cùng một kế hoạch, hai lần phun liên tiếp **không cùng `ActionGroup`** nếu trong danh sách đã chọn có sản phẩm khác nhóm hợp lệ. Không có thì vẫn xếp và ghi cảnh báo `NO_ROTATION`. |
| **S1** | Ưu tiên ngày k + `interval_days.min`. Phải dời (vì R7, R8 hoặc mưa) thì dời **về sau** tới ngày hợp lệ gần nhất. Nếu vượt k + `interval_days.max` thì vẫn xếp, kèm cảnh báo `LATE_INTERVAL`. Dời mà phạm R5 thì **bỏ lần đó** và ghi `DROPPED_PHI`. |
| **S2** | Thời tiết: chỉ xét ngày nằm **trong phạm vi dự báo**. Nếu xác suất mưa ≥ ngưỡng (mục 3, câu c) trong `avoid_rain_hours` sau buổi phun **và** `RainResistant == false` thì dời theo S1, ghi `MOVED_RAIN`. Ngày ngoài phạm vi dự báo **không đoán**, ghi `forecast_available: false`. Dữ liệu mô phỏng (`IsSimulated`) **không** được dùng để dời, chỉ hiện nhãn "Dữ liệu mô phỏng". |
| **S3** | Buổi phun lấy theo `prefs.PreferredTimeOfDay` nếu phiếu cho phép, nếu không thì lấy `time_of_day[0]` của phiếu. |

- Bước ngừng phun: sau lần phun cuối, thêm 1 bước `NOTE` "Ngừng phun thuốc từ ngày … (cách ly)" và giữ bước `HARVEST` nếu có ngày thu hoạch.
- Giới hạn chống nổ: tối đa 40 bước mỗi kế hoạch (theo TASK-38). Bản nháp vượt giới hạn thì cắt bớt và ghi `TRUNCATED`.

### 2.4. Đầu ra
```
ScheduleResult {
  List<ProposedStep> steps;   // StepType, ScheduledDate, TimeOfDay, ProductId, DosageText (chụp từ phiếu), Reasons[]
  List<ScheduleWarning> warnings; // MISSING_RULE, LATE_INTERVAL, DROPPED_PHI, NO_ROTATION, MOVED_RAIN, MOVED_BUSY, MOVED_CONFLICT, TRUNCATED, SIMULATED_WEATHER
  DateOnly? lastSafeSprayDate;
}
```
- `Reasons` là **mã cố định** (VD `MOVED_RAIN:2026-12-14→2026-12-15`). Giao diện và Lavi diễn giải mã này thành lời. Code không tự viết câu tiếng Việt dài trong kết quả.
- Bản nháp được chuyển thành `operations[]` **cùng schema** với `CarePlanProposals` của TASK-39. Khi người dùng bấm Áp dụng, server **kiểm tra lại toàn bộ** R2–R8 trên dữ liệu mới nhất. Lý do: giữa lúc xem và lúc bấm, người dùng có thể đã thêm bước ở kế hoạch khác. Nếu kiểm tra hỏng thì trả `409 SCHEDULE_STALE` để client lấy bản nháp mới.

### 2.5. API Core
| Method | Route | Quyền | Mô tả |
|---|---|---|---|
| GET / PUT | `/api/v1/care-schedule/preferences` | JWT, chính chủ | Đọc hoặc ghi ngày bận, số lần phun mỗi ngày, buổi ưu tiên |
| POST | `/api/v1/care-plans/{id}/schedule-preview` | JWT, chủ kế hoạch | Body `{ product_ids, start_date }` → `ScheduleResult` + `operations[]`. **Không ghi DB.** Giới hạn tần suất 20 lần / 10 phút |
| POST | `/api/v1/care-plans/{id}/schedule-apply` | JWT, chủ kế hoạch | Body `{ operations, base_xmin }` → kiểm tra lại, ghi bước, ghi `CarePlanRevisions` (`ActorType=USER`) |
| POST | `/api/v1/internal/farmers/{userId}/care-plans/{planId}/schedule-proposals` | `X-Internal-Key`, `userId` lấy từ ContextVar | Lavi tạo bản nháp → lưu thành `CarePlanProposals` (nhóm B), trả `proposal_id` |

- Kế hoạch của user khác → `404` (anti-IDOR, như TASK-38). Guest hoặc chế độ Offline → từ chối.
- Bổ sung `CarePlanValidator`: khi **Lavi** đề xuất sửa ngày một bước phun thì phải kiểm tra R3, R4, R7 và R8. Vi phạm thì trả `422` kèm mã để Lavi sửa lại. Khi **người dùng tự sửa tay** thì chỉ **cảnh báo** cho R3, R4, R7, R8 (người dùng là chủ vườn), nhưng R2 và R5 vẫn chặn như cũ.

### 2.6. Agent (Lavi)
- MCP tool mới `suggest_care_schedule(plan_id, product_ids?, start_date?)`. Tool **không** nhận `user_id`, và bị loại khỏi Response Cache như 4 tool của TASK-39.
  - Thiếu `product_ids` thì Lavi phải hỏi người dùng hoặc gợi ý từ `query_pesticide_store`, không tự chọn ngầm.
  - Chưa khai ngày bận thì Lavi **hỏi một lần** ("Tuần này anh/chị bận ngày nào?"). Người dùng bỏ qua thì vẫn lập lịch.
- Thêm vào prompt (tăng phiên bản trong `prompt_registry`): "Ngày, liều, số lần lấy từ kết quả tool. Không tự đặt hoặc làm tròn khác đi. Giải thích lý do dời ngày bằng các mã trong `Reasons`."
- Khi người dùng nói "dời lần 2 sang thứ 7", Lavi tạo thẻ đề xuất sửa bước. Server kiểm tra theo 2.5. Vi phạm R3 thì Lavi nói rõ "sớm hơn khoảng cách tối thiểu X ngày theo nhãn".
- Thời tiết thay đổi sau khi đã áp dụng lịch: khi người dùng mở kế hoạch, hoặc hỏi Lavi về kế hoạch đó, Lavi gọi tool kiểm tra lại các bước trong phạm vi dự báo. Có bước nguy cơ mưa thì tạo **thẻ đề xuất dời**, không tự dời. Không chạy job nền trong phiếu này.

### 2.7. Web
- Card kế hoạch có nút **[Gợi ý lịch]**, mở hộp thoại gồm:
  1. Chọn sản phẩm: chỉ hiện sản phẩm hợp lệ. Sản phẩm thiếu phiếu đã duyệt thì bị khóa, kèm nhãn "Chưa có liều đã duyệt".
  2. Chọn ngày bắt đầu (mặc định hôm nay).
  3. Bảng bản nháp gồm ngày, buổi, việc, liều, và cột **Lý do** có huy hiệu: ☔ dời vì mưa, 📅 ngày bận, 🔁 trùng kế hoạch khác, ⏰ trễ khoảng, 🚫 bỏ vì cách ly.
  4. Nút **[Áp dụng]** và **[Hủy]**. Khi nhận `409 SCHEDULE_STALE` thì tự lấy bản nháp mới và báo người dùng.
- Phần **Cài đặt lịch** (icon bánh răng trong khung Kế hoạch): chip Thứ 2 → Chủ nhật, chọn ngày bận cụ thể, số lần phun tối đa mỗi ngày, buổi ưu tiên.
- Dữ liệu thời tiết mô phỏng phải ghi rõ "Dữ liệu mô phỏng" (giống TASK-40).
- Màu và thành phần UI theo `docs/architecture/ui-ux.md`. Không thêm thư viện lịch mới nếu chưa hỏi.

---

## 3. CÂU HỎI CẦN NHÓM CHỐT TRƯỚC KHI LÀM
Gemini **không tự quyết** các câu dưới đây. Phải ghi câu trả lời vào phiếu trước khi bắt đầu Pha 1.
- **a.** Có đồng ý sửa bảng `CarePlanSteps` không: thêm `FERTILIZE` vào CHECK constraint, cho phép `ProductId` ở bước `FERTILIZE`, thêm cột `TimeOfDay`? Nếu không đồng ý thì bón phân ghi dạng `CULTURAL` + `Notes`, nhưng như vậy không tính được R4 cho phân bón.
- **b.** Giới hạn cứng dự phòng cho `no_season_limit` khi kế hoạch chưa có `HarvestDate`. Đề xuất: **120 ngày kể từ `startDate` hoặc 12 lần, tùy điều kiện nào đến trước**, đồng thời hiện chip "Thiếu ngày thu hoạch".
- **c.** Ngưỡng mưa để dời ngày. Đề xuất: xác suất mưa ≥ 60% **hoặc** lượng mưa ≥ 2 mm trong khung `avoid_rain_hours`. Nếu phiếu không có `avoid_rain_hours` thì dùng 6 giờ.
- **d.** `MaxSpraysPerDay` mặc định là 1 có hợp lý không? Vườn nhiều lô có thể cần 2.
- **e.** Ngày bận lưu theo bảng riêng (mục 2.1), hay đơn giản hơn là một cột jsonb trên `Users`? Đề xuất bảng riêng, vì phương án này không sửa bảng đã có.

**Câu trả lời của nhóm (11/12/2026):**
- **a.** Đồng ý sửa `CarePlanSteps`: thêm `FERTILIZE` vào CHECK, cho phép `ProductId` ở bước `FERTILIZE` (bắt buộc vật tư canh tác còn được phép), thêm cột `TimeOfDay`.
- **b.** Dùng đề xuất: 120 ngày kể từ `startDate` hoặc 12 lần, điều kiện nào đến trước, kèm cảnh báo `NO_LIMIT_CAP`.
- **c.** Dùng đề xuất: xác suất mưa ≥ 60% hoặc lượng mưa ≥ 2 mm trong khung `avoid_rain_hours`, mặc định 6 giờ.
- **d.** `MaxSpraysPerDay` mặc định 1, người dùng chỉnh được 1–3.
- **e.** Bảng riêng `CareSchedulePreferences` + `CareScheduleBusyDates`.

---

## 4. KẾ HOẠCH THỰC THI
> Không commit hoặc push khi chưa có xác nhận. Không chạy Core trỏ tới Supabase (Core tự migrate khi khởi động). Migration chỉ áp lên DB test cục bộ (Postgres 16 Docker). Sửa bảng đã có thì phải hỏi trước (mục 3, câu a).

- [x] **Pha 0**: Ghi câu trả lời mục 3 vào phiếu. Kiểm tra cờ `no_season_limit` đã có trên `main`.
- [x] **Pha 1 — `CareScheduler` (hàm thuần) + unit test**. Đây là phần lõi, phải xong trước mọi phần khác. Test tối thiểu (mục 5).
- [x] **Pha 2 — Dữ liệu và API Core**: migration (2.1), API preferences, `schedule-preview`, `schedule-apply` (kiểm tra lại + `409 SCHEDULE_STALE`), mở rộng `CarePlanValidator` (2.5), anti-IDOR, rate limit. Chạy thử trên DB test.
- [x] **Pha 3 — Agent**: tool `suggest_care_schedule`, endpoint nội bộ tạo proposal, cập nhật prompt và phiên bản, test cho trường hợp tool không nhận `user_id` và cho trường hợp Lavi sửa ngày vi phạm R3 → 422.
- [x] **Pha 4 — Web**: hộp thoại Gợi ý lịch, Cài đặt lịch, huy hiệu lý do, xử lý 409. Kiểm tra thật trên trình duyệt: 0 lỗi console và network.
- [x] **Pha 5**: cập nhật `api-contracts.md`, `database-schema.md`, `treatment-schedule-design.md` (ghi rõ đã hiện thực trên `CarePlans`, bỏ `CareSchedules` / `CareTasks`), `ui-ux.md`, `TODO.md`, `WORKLOG.md`. Dừng chờ xác nhận commit.

---

## 5. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG

### Unit test bắt buộc cho `CareScheduler` (đầu vào cố định, `today` cố định)
| # | Kịch bản | Kỳ vọng |
|---|---|---|
| 1 | Ridomil Gold: cách 7–10 ngày, tối đa 3 lần, PHI 7, thu hoạch sau 30 ngày | Đúng 3 lần phun cách 7 ngày, có bước "ngừng phun", lần cuối + 7 ≤ ngày thu hoạch |
| 2 | Như #1 nhưng còn 12 ngày tới thu hoạch | Chỉ còn số lần thỏa R5, các lần bị bỏ ghi `DROPPED_PHI` |
| 3 | Phân trùn quế: cách 15–40 ngày, `no_season_limit`, vật tư canh tác, thu hoạch sau 90 ngày | Bón đều cách 15 ngày tới trước ngày thu hoạch, không giới hạn theo số lần |
| 4 | Như #3 nhưng không có `HarvestDate` | Dừng ở giới hạn cứng (mục 3, câu b), có cảnh báo |
| 5 | Thuốc hóa học mang cờ `no_season_limit` | Không lập lịch, ghi `MISSING_RULE` (R6) |
| 6 | Thiếu `interval_days` | Không lập lịch, ghi `MISSING_RULE` |
| 7 | Ngày dự kiến rơi vào ngày bận (Chủ nhật) | Dời sang Thứ 2, ghi `MOVED_BUSY`, vẫn ≥ khoảng min |
| 8 | Ngày dự kiến đã có bước phun ở kế hoạch khác, `MaxSpraysPerDay = 1` | Dời, ghi `MOVED_CONFLICT` |
| 9 | Dự báo mưa 80%, thuốc không chống rửa trôi | Dời sang ngày khô gần nhất, ghi `MOVED_RAIN` |
| 10 | Như #9 nhưng `RainResistant = true` | Không dời |
| 11 | Như #9 nhưng dữ liệu mô phỏng | Không dời, ghi `SIMULATED_WEATHER` |
| 12 | Hai thuốc khác `ActionGroup` | Luân phiên A → B → A |
| 13 | Hai thuốc cùng `ActionGroup` | Vẫn xếp, ghi `NO_ROTATION` |
| 14 | Dời liên tiếp làm vượt `interval_days.max` | Ghi `LATE_INTERVAL` |
| 15 | Dời làm phạm PHI | Bỏ lần đó, ghi `DROPPED_PHI` |
| 16 | Đã có 2 lần `DONE` của cùng thuốc (max 3) | Chỉ xếp thêm 1 lần |
| 17 | Chạy 2 lần cùng đầu vào | Kết quả giống hệt nhau (tất định) |

### Kiểm thử tích hợp (DB test cục bộ)
- [x] Preview không ghi DB. Apply ghi đủ bước + `CarePlanRevisions`.
- [x] Thêm bước ở kế hoạch khác giữa lúc preview và lúc apply → `409 SCHEDULE_STALE`.
- [x] User B gọi preview hoặc apply trên kế hoạch của user A → `404`.
- [x] Lavi đề xuất dời một bước sớm hơn khoảng min → `422`. Người dùng tự sửa tay cùng thay đổi đó → lưu được, kèm cảnh báo.
- [x] Thuốc bị gỡ phép sau lúc preview → apply bị chặn (R2).

### Bằng chứng
- [x] `dotnet test`, `pytest`, `npm run build`, `npm test`: dán stdout thật.
- [x] Ảnh chụp hộp thoại Gợi ý lịch có ít nhất 3 loại huy hiệu lý do.
- [ ] **Cấm ghi PASS khi chưa chạy.** Chưa làm thì ghi `[Chưa thực hiện]`.
  ```bash
  # Core (.NET 8)
  $ dotnet build Lavitree.sln            ->  0 Error(s), 1 Warning(s) (cảnh báo có sẵn, không thuộc TASK-49)
  $ dotnet test tests/Lavitree.Application.Tests
  Passed!  - Failed: 0, Passed: 19, Skipped: 0, Total: 19 - Lavitree.Application.Tests.dll (net8.0)
           (17 kịch bản bắt buộc ở bảng trên + Capacity_TruncatesAndWarns + NotAllowedOrUnknownPhi_AreExcluded)

  # Agent (Python)
  $ python -m pytest -q --deselect test_task34_eval_contracts.py::TestDatasetValidation::test_draft_datasets_pass_schema_and_approved_urls
  272 passed, 5 skipped, 1 deselected
    (test bị bỏ qua cần Core thật cho approved_url_pool, đã lỗi sẵn trước TASK-49;
     test mới: test_task49_care_schedule.py 11 test; test_mcp_tools.py cập nhật thành 10 tool)

  # Web
  $ npx tsc --noEmit -p tsconfig.json    ->  exit 0
  $ npm run build                        ->  ✓ built in 20.48s
  $ npm test                             ->  # tests 39  # pass 39  # fail 0  (thêm scheduleText.test.mjs)

  # Tích hợp: Core publish ra thư mục tạm + Postgres 16 Docker cô lập 127.0.0.1:55435 (đã xóa container sau test)
  # Migration 20261211131827_AddCareScheduler tự áp khi Core khởi động (chỉ DB test). Không đụng Supabase.
  $ python e2e_task49.py                 ->  37/37 PASS
    - preview 200, không ghi DB; MISSING_RULE (thuốc chưa có liều), NOT_ALLOWED (thuốc cấm)
    - Ridomil / Antracol luân phiên cách 7 ngày, lần cuối ≤ hạn PHI, DROPPED_PHI cho lần quá hạn; bón 14 ngày / lần; có HARVEST
    - user B → 404; đổi ngày bận sau preview → 409 SCHEDULE_STALE kèm bản mới (MOVED_BUSY); apply bản mới 200,
      số bước khớp, revision ADD_STEP actor USER, có time_of_day, FERTILIZE có product
    - Lavi dời lần phun sát lần trước → 422 SCHEDULE_RULE_VIOLATION; Lavi xếp 2 lần phun cùng ngày → 422
    - người dùng tự dời cùng thay đổi → 200 + schedule_warnings INTERVAL_TOO_SHORT
    - schedule-proposals (internal) 201, lô B không trùng ngày phun lô A, tránh extra_busy_dates, Apply đề xuất 200; sai key → 401/403
    - thuốc bị gỡ phép sau preview → apply 409, không ghi bước
    - thời tiết mô phỏng: is_simulated=true, không có MOVED_RAIN
    - bận cả 7 ngày / max 5 lần / không chọn sản phẩm / ngày quá khứ → 422; không đăng nhập → 401
  # Gọi thật tool Agent suggest_care_schedule → Core cục bộ: PROPOSED, preview có MOVED_CONFLICT + MOVED_BUSY, MISSING_RULE, DROPPED_PHI

  # Trình duyệt (Vite dev → Core cục bộ, viewport 1440x900): mở Gợi ý lịch, xem trước, Áp dụng 10 bước, tab Ngày bận & cài đặt
    Network: login, care-plans, schedule-preview ×2, schedule-apply đều 200. Console: 0 lỗi.
  ```
  Ảnh: `evidence/task-49/01-goi-y-lich-huy-hieu-ly-do.jpg` (huy hiệu "Dời vì trùng lịch phun", "Dời vì ngày bận", "Cùng ngày với lần phun", nhãn "Dữ liệu mô phỏng"), `02-the-ke-hoach-bon-phan-buoi.png`, `03-ngay-ban-cai-dat.jpg`.
- **Chưa thực hiện**: áp migration lên Supabase; chạy Lavi với Gemini thật (prompt v1.4 mới kiểm bằng test mock); kiểm tra trên Android.

---

## 6. NHẬT KÝ THỰC HIỆN
- *11/12/2026 (Claude)*: Tạo phiếu sau khi rà code. Chưa có bộ lập lịch. Các số trong phiếu liều chưa được dùng để tính ngày. `CarePlanValidator` chưa kiểm tra khoảng cách, số lần tối đa hay trùng lịch. Mô hình chốt: code tính giới hạn, Lavi đề xuất và giải thích, người dùng duyệt. Bổ sung ngày bận và tránh trùng lịch giữa các kế hoạch (thiết kế cũ chưa có). Còn 5 câu hỏi ở mục 3 chờ nhóm chốt.
- *11/12/2026 (Claude)*: Nhóm trả lời mục 3 (ghi ở trên). Làm đủ Pha 0–5 trên nhánh `feat/task-49-care-plan-scheduler`:
  - **Core**: `CareScheduler` (hàm thuần, tất định) + `ScheduleRuleChecker`; migration `20261211131827_AddCareScheduler` (2 bảng mới, cột `TimeOfDay`, `FERTILIZE`); API preferences / `schedule-preview` / `schedule-apply` (fingerprint, `409 SCHEDULE_STALE`) / internal `schedule-proposals`; `IWeatherService.GetForecastSlotsAsync` (OWM 3 giờ, mô phỏng chỉ khi được phép); đề xuất của Lavi vi phạm R3/R4/R7/R8 → `422 SCHEDULE_RULE_VIOLATION` (kiểm lúc tạo và lúc Áp dụng); bước người dùng tự sửa → `schedule_warnings`.
  - **Agent**: tool `suggest_care_schedule` (không nhận `user_id`, không cache, phát `plan_proposal`), prompt `v1.4` (Quy tắc 14), docker-compose mặc định `v1.4`.
  - **Web**: hộp thoại Gợi ý lịch (chọn sản phẩm, xem trước, huy hiệu lý do, xử lý 409), tab Ngày bận & cài đặt, loại bước Bón phân, buổi làm, cảnh báo lịch trên thẻ.
  - Trong lúc kiểm tra tích hợp đã sửa: tóm tắt đề xuất lấy khoảng ngày từ các lần phun / bón (trước đây tính cả ngày thu hoạch); FE `formatDateDdMm` bỏ phần giờ của `forecast_until`.
  - Còn lại: chờ xác nhận commit. Migration Supabase cần nhóm duyệt riêng.
