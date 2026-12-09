# TASK-42: Trang Tổng quan Admin có thống kê kinh doanh & biểu đồ (doanh thu, đơn hàng, chẩn đoán)
* **Sprint**: Sprint 3
* **Phân hệ**: backend/core-api | frontend/web
* **Trạng thái**: `[x] XONG, chờ review` (nhánh `feat/task-42-admin-business-dashboard`, chưa push)
* **Người phụ trách**: AI Agent (Claude, phiên phụ)
* **Độ ưu tiên**: P1 - Quan trọng (dùng để demo vận hành trước hội đồng)
* **Nhánh Git**: `feat/task-42-admin-business-dashboard`, tách từ `origin/main` mới nhất:
  ```
  git switch --no-track -c feat/task-42-admin-business-dashboard origin/main
  ```
* **Phụ thuộc**: TASK-16 (tách Admin Dashboard), TASK-23 (trang Đơn hàng)
* **Làm song song được với**: TASK-43. TASK-42 chỉ sửa Core và trang `/admin`, TASK-43 chỉ sửa agent-service và trang `/admin/traces`. **Chỗ đụng nhau duy nhất là `frontend/web/package.json`** (cả hai đều cần Recharts). Xem 2.4.

---

## 1. BỐI CẢNH & MỤC TIÊU

### Hiện trạng (đối chiếu `main` @ `a567de4`)
- `frontend/web/src/pages/AdminOverviewPage.tsx` (trang `/admin`):
  - Chỉ có 3 thẻ số: ca chờ chuyên gia, đoạn tri thức chờ duyệt, thuốc sắp hết. Kèm danh sách lối tắt.
  - Số liệu tính **ở trình duyệt**, bằng cách tải toàn bộ `/knowledge/sources`, `/medicines/search`, `/diagnose/escalations`.
  - Không có doanh thu, không có biểu đồ nào.
- **Web chưa có thư viện biểu đồ** (`package.json` không có recharts hay tương tự).
- **Dữ liệu đã có trong PostgreSQL** (EF Core):
  - `Order`: `TotalAmount`, `Status` (`PENDING | CONFIRMED | SHIPPING | COMPLETED | CANCELLED`), `PaymentMethod` (`COD | VIETQR`), `CreatedAt`, `UpdatedAt`, `IsDeleted`.
  - `OrderItem`: `ProductId`, `Quantity`, `UnitPrice` (giá **tại thời điểm đặt**, phải dùng giá này, không dùng `Product.Price`).
  - `DiagnosisRecord`: `DiseaseId`, `Confidence`, `IsUncertain`, `RequiresExpert`, `ExpertReviewedAt`, `CreatedAt`.
  - `User`: `Role` (`FARMER | ADMIN | EXPERT`), `CreatedAt`.
  - `Product`: `StockQuantity`, `Price`.
- `GET /api/v1/orders/admin` trả **toàn bộ** đơn kèm tên và số điện thoại khách. **Không** dùng API này để tính thống kê trên trình duyệt.
- `Order` **không có** cột `CompletedAt`. Muốn biết lúc đơn chuyển trạng thái chỉ có `UpdatedAt`, mà cột này đổi mỗi lần sửa đơn.

### Mục tiêu
Trang `/admin` thành **bảng điều khiển vận hành** như sản phẩm thật: admin mở là biết tuần này bán được bao nhiêu, đơn kẹt ở khâu nào, thuốc nào bán chạy hoặc sắp hết, nông dân có dùng chẩn đoán nhiều không và có ca nào đang chờ chuyên gia.

### Ngoài phạm vi
- Giám sát agent (P50/P95, token, SLO): thuộc **TASK-43**. Trang này chỉ có **một thẻ tóm tắt** gọi API sẵn có của agent (2.3, mục 6).
- Xuất báo cáo Excel/PDF, gửi email báo cáo định kỳ.
- Đối soát thanh toán VietQR với ngân hàng.
- Thêm bảng hay migration mới. **Không cần migration.** Nếu thấy buộc phải thêm cột thì dừng lại và hỏi chủ dự án trước, vì Core tự chạy migration khi khởi động trên Supabase.

---

## 2. ĐẶC TẢ KỸ THUẬT

### 2.1. Định nghĩa số liệu (BẮT BUỘC theo đúng, ghi chú thích ngay trong code)

| Chỉ số | Định nghĩa |
|---|---|
| **Doanh thu** | Tổng `TotalAmount` của đơn `Status = COMPLETED`, `IsDeleted = false`, **gom theo ngày đặt `CreatedAt`** (giờ VN). Vì không có `CompletedAt`, tooltip trên UI phải ghi rõ: "tính theo ngày đặt hàng của đơn đã hoàn thành". |
| **Doanh thu chờ** | Tổng `TotalAmount` của đơn `CONFIRMED` + `SHIPPING`. Hiển thị riêng, **không** cộng vào doanh thu. |
| **Số đơn** | Mọi đơn không xóa, tạo trong kỳ, kể cả `CANCELLED`. |
| **Giá trị TB/đơn (AOV)** | Doanh thu ÷ số đơn `COMPLETED`. Mẫu số = 0 thì trả `null`, **không** trả 0. |
| **Tỷ lệ hủy** | Số đơn `CANCELLED` ÷ số đơn trong kỳ. |
| **Nông dân mới** | `User.Role = FARMER`, `CreatedAt` trong kỳ. |
| **Nông dân hoạt động** | Số `UserId` **khác nhau** có ít nhất 1 trong các hoạt động: đặt đơn, tạo `DiagnosisRecord`, hoặc có `ChatSession` cập nhật trong kỳ. Nếu thiếu trường thời gian thì ghi rõ trong log thực hiện là đã bỏ nguồn nào. |
| **Lượt chẩn đoán** | Số `DiagnosisRecord` không xóa, tạo trong kỳ. Ca OOD không được lưu bản ghi, nên **không** tính. Tooltip phải ghi điều này. |
| **Tỷ lệ cần chuyên gia** | `RequiresExpert = true` ÷ lượt chẩn đoán. |
| **Thời gian chuyên gia xử lý** | Trung vị của `ExpertReviewedAt − CreatedAt` (giờ), chỉ tính ca đã duyệt trong kỳ. |
| **So với kỳ trước** | Cùng độ dài, ngay trước kỳ đang xem. Kỳ trước = 0 thì hiện "—", **không** hiện +∞% hay +100%. |

- **Múi giờ:** mọi phép gom theo ngày phải đổi `CreatedAt` (UTC) sang `Asia/Ho_Chi_Minh` **trong SQL**, dùng `AT TIME ZONE` hoặc tương đương. Biên kỳ `from`/`to` cũng tính theo nửa đêm giờ VN. Nếu không làm vậy, đơn đặt từ 0h đến 7h sáng sẽ bị tính sang ngày hôm trước.
- **Ngày không có dữ liệu** phải có điểm `0` trong chuỗi, không bỏ trống, để biểu đồ không nối thẳng qua chỗ trống.
- **Không được bịa số:** khi DB trống, mọi API trả số 0 hoặc `null` thật. Không có dữ liệu mẫu trong code production.

### 2.2. Backend: Core API

Tạo `AdminStatsController` (hoặc service riêng trong Application/Infrastructure, theo cách tổ chức của các controller hiện có), gắn `[Authorize(Policy = AuthPolicies.AdminOnly)]`.

**`GET /api/v1/admin/stats/overview?from=YYYY-MM-DD&to=YYYY-MM-DD`**
- Mặc định 30 ngày gần nhất tính đến hôm nay (giờ VN). Giới hạn tối đa 366 ngày, quá thì trả 400.
- Kiểm tra `from <= to`, sai định dạng trả 400 kèm thông báo tiếng Việt.
- Response (camelCase giống các API khác):
  ```json
  {
    "range": { "from": "2026-11-11", "to": "2026-12-10", "timezone": "Asia/Ho_Chi_Minh" },
    "kpis": {
      "revenue": 0, "revenuePrev": 0,
      "pendingRevenue": 0,
      "orders": 0, "ordersPrev": 0,
      "completedOrders": 0,
      "aov": null,
      "cancelRatePct": null,
      "newFarmers": 0, "newFarmersPrev": 0,
      "activeFarmers": 0,
      "diagnoses": 0, "diagnosesPrev": 0,
      "expertRequiredPct": null,
      "pendingEscalations": 0,
      "expertMedianHours": null
    },
    "dailyRevenue": [ { "date": "2026-11-11", "codRevenue": 0, "vietqrRevenue": 0, "orders": 0 } ],
    "orderFunnel": [ { "status": "PENDING", "count": 0 } ],
    "topProducts": [ { "productId": 1, "name": "...", "quantity": 0, "revenue": 0, "stockQuantity": 0, "lowStock": false } ],
    "dailyDiagnoses": [ { "date": "2026-11-11", "count": 0, "uncertain": 0, "requiresExpert": 0 } ],
    "topDiseases": [ { "diseaseId": 1, "name": "...", "count": 0 } ]
  }
  ```
- **Hiệu năng:**
  - Tính tổng hợp **trong SQL** (`GroupBy` của EF Core hoặc raw SQL có tham số). **Không** `ToListAsync()` toàn bộ đơn rồi gom bằng LINQ trong RAM.
  - Dùng `AsNoTracking()`.
  - Mục tiêu: dưới 500 ms với 10.000 đơn ở local.
- **Quyền riêng tư:** response **không chứa** tên, email, số điện thoại hay địa chỉ khách.
- `topProducts`: 10 sản phẩm theo doanh thu từ `OrderItem.Quantity × OrderItem.UnitPrice`, chỉ của đơn `COMPLETED` trong kỳ.
  - `lowStock` dùng **cùng quy tắc** với thẻ "Thuốc sắp hết hàng" hiện có trong `AdminOverviewPage.tsx` (bỏ `NOT_SOLD` và giá = 0). Đưa ngưỡng thành **một hằng số dùng chung**, không chép số ở hai nơi.
- `topDiseases`: 8 bệnh theo số lượt chẩn đoán, lấy tên tiếng Việt của bệnh.

### 2.3. Frontend: trang `/admin`

Sửa `AdminOverviewPage.tsx`, có thể tách component vào `frontend/web/src/features/admin/overview/`. Bố cục từ trên xuống:

1. **Thanh chọn kỳ:** 7 ngày / 30 ngày / 90 ngày / Tùy chọn (hai ô ngày). Lưu lựa chọn vào query string `?range=30d` để F5 vẫn giữ.
2. **Hàng thẻ KPI** (4 thẻ mỗi hàng trên desktop, 2 trên tablet, 1 trên mobile):
   - Doanh thu, Số đơn, Giá trị TB/đơn, Tỷ lệ hủy.
   - Nông dân mới, Nông dân hoạt động, Lượt chẩn đoán, Ca chờ chuyên gia.
   - Mỗi thẻ có **% so với kỳ trước**, mũi tên xanh/đỏ. Với "Tỷ lệ hủy", tăng là **đỏ**.
   - Thẻ "Doanh thu" có dòng nhỏ: `Doanh thu chờ: … đ`.
   - Tiền định dạng `vi-VN`, ví dụ `12.500.000 đ`. Số lớn trên trục rút gọn `12,5 tr`.
3. **Biểu đồ doanh thu theo ngày:** cột chồng COD/VietQR, trục phải là đường số đơn. Tooltip hiện ngày (dd/MM), từng loại, tổng.
4. **Phễu đơn hàng:** thanh ngang theo thứ tự Chờ xác nhận → Đã xác nhận → Đang giao → Hoàn thành, `Đã hủy` tách riêng màu xám. Bấm vào một trạng thái mở `/admin/orders?status=…` (kiểm tra trang Đơn hàng đã đọc query này chưa; chưa thì thêm).
5. **Top thuốc bán chạy:** bảng hoặc thanh ngang, có cột tồn kho, badge đỏ "Sắp hết" khi `lowStock`. Bấm vào tên mở `/admin/inventory/products/:id`.
6. **Chẩn đoán:** biểu đồ vùng lượt chẩn đoán/ngày (lớp phụ: chưa chắc chắn, cần chuyên gia), cạnh đó là top bệnh và thẻ "Thời gian chuyên gia xử lý (trung vị)".
7. **Thẻ "Sức khỏe Agent (24 giờ)":** gọi API **đã có** `GET /agent/observability/summary?hours=24` (giống `AdminObservabilityPage.tsx`), hiện số request, P95, tỷ lệ thành công so với SLO. Bấm vào mở `/admin/traces`. Agent lỗi hoặc không gọi được thì thẻ hiện "Không lấy được số liệu agent", **không** làm hỏng cả trang.
8. **Giữ lại** khối lối tắt và danh sách "thuốc sắp hết" hiện có, đặt xuống cuối trang hoặc gộp vào mục 5.

Yêu cầu chung:
- Dùng React Query như các trang admin khác. Mỗi khối có **skeleton** khi tải, **trạng thái rỗng** ("Chưa có đơn hàng trong kỳ này") và **trạng thái lỗi** riêng, không trắng cả trang.
- Màu theo token theme hiện có, kiểm tra **cả light và dark**. Không mã màu cứng lệch bộ màu.
- Biểu đồ có `aria-label` mô tả và tooltip đọc được bằng bàn phím nếu Recharts hỗ trợ.
- Sau khi có API mới, bỏ việc tải toàn bộ `/knowledge/sources` và `/medicines/search` chỉ để đếm, nếu API mới đã trả số đó. Còn dùng cho danh sách thì giữ.

### 2.4. Thư viện biểu đồ
- Thêm `recharts` vào `frontend/web/package.json` (bản ổn định mới nhất hỗ trợ React của dự án), chạy `npm install` để cập nhật `package-lock.json`.
- **Phối hợp với TASK-43:** nếu nhánh TASK-43 đã merge trước và đã có recharts thì **không** thêm lần hai. Rebase lên `origin/main` rồi dùng luôn.
- Tạo wrapper nhỏ dùng chung `frontend/web/src/components/charts/` (khung `ChartCard`, hàm format tiền/ngày/số). TASK-43 sẽ dùng lại, nên đặt tên tổng quát, không gắn chữ "revenue".
- Lazy-load trang để Recharts không làm nặng bundle trang nông dân. Router đã dùng `Suspense`; kiểm tra `npm run build` và ghi kích thước chunk trước/sau vào log.

---

## 3. KẾ HOẠCH THỰC THI
1. Tạo nhánh từ `origin/main`, đọc lại phiếu này và các file ở mục 1.
2. Core: viết service/controller với 2.1 và 2.2, viết test (mục 4) **trước** khi làm UI.
3. Seed dữ liệu thử **chỉ ở DB local** (script trong `backend/core-api/seed/` hoặc test fixture), gồm:
   - đơn đủ 5 trạng thái, cả COD và VietQR;
   - một đơn tạo lúc 23:30 giờ VN (16:30 UTC) và một đơn lúc 06:30 giờ VN (23:30 UTC hôm trước), để kiểm múi giờ.
   - **Tuyệt đối không chạy seed hay ghi dữ liệu lên Supabase/production.**
4. Web: thêm recharts và wrapper, rồi dựng từng khối của 2.3.
5. Chạy thử trên trình duyệt ở local với tài khoản admin: đổi kỳ, light/dark, mobile 375px, agent tắt.
6. Cập nhật `docs/architecture/api-contracts.md` (thêm endpoint mới).
7. Điền mục 5 (nhật ký), **không** tự commit hay push. Báo lại để review.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG

### Test tự động backend (pytest e2e như `test_task_a0x_*.py`, hoặc xUnit nếu dự án đã có)
- [ ] `test_overview_requires_admin`: không token trả 401, token FARMER trả 403.
- [ ] `test_revenue_counts_only_completed`: có đơn đủ 5 trạng thái, `revenue` chỉ bằng tổng đơn COMPLETED, `pendingRevenue` = CONFIRMED + SHIPPING.
- [ ] `test_daily_bucket_uses_vietnam_timezone`: đơn 23:30 UTC ngày D được tính vào ngày **D+1**.
- [ ] `test_empty_days_are_zero_filled`: kỳ 7 ngày luôn trả đủ 7 phần tử `dailyRevenue`.
- [ ] `test_prev_period_zero_returns_null_pct`: kỳ trước không có dữ liệu thì không chia cho 0, trường liên quan là `null`.
- [ ] `test_top_products_use_order_unit_price`: đổi `Product.Price` sau khi đặt, doanh thu vẫn theo `UnitPrice` cũ.
- [ ] `test_response_has_no_pii`: chuỗi JSON response không chứa email, số điện thoại hay địa chỉ của đơn seed.
- [ ] `test_range_validation`: `from > to` hoặc quá 366 ngày trả 400.

### Web
- [ ] `npm run build` qua, `npm test` qua (thêm test cho hàm format tiền và tính % so với kỳ trước, gồm ca chia 0).
- [ ] Ảnh chụp trang `/admin` (light, dark, mobile) đính kèm log, dùng **dữ liệu seed local**.
- [ ] Agent tắt: thẻ Sức khỏe Agent báo lỗi gọn, phần còn lại vẫn hiện.

### Số liệu
- [ ] Thời gian phản hồi `GET /admin/stats/overview?range=90d` ở local, **số đo thật**, ghi kèm số đơn seed. Chưa đo thì ghi `[Chưa thực hiện]`.

---

## 5. NHẬT KÝ THỰC HIỆN

> **Mọi ảnh chụp và số liệu trên giao diện dưới đây dùng DỮ LIỆU GIẢ (seed demo) trong Postgres local**, không phải số kinh doanh thật.

### 5.1. Nhánh & môi trường
- Nhánh `feat/task-42-admin-business-dashboard`, tách từ `origin/main` @ `a567de4`. Làm trong worktree riêng `D:\PTIT Do An\LAVITREE-task42`. Chưa push, chưa mở PR.
- **An toàn CSDL**: Core chạy với biến môi trường `SUPABASE_CONNECTION_STRING=Host=127.0.0.1;Port=55432;Database=lavitree;...` (container `lavi-test-pg`). Worktree không có file `.env`, các thư mục cha cũng không có, nên `DotNetEnv` không đọc được chuỗi Supabase. Xác nhận: sau khi Core khởi động, bảng `__EFMigrationsHistory` của DB local có thêm 2 migration `AddChatPlanApprovals`, `AddCarePlans` (DB local trước đó chậm 2 migration so với `main`) → Core đã kết nối và migrate **DB local**. Nhánh này không thêm migration.
- Tài khoản admin local: đặt lại mật khẩu bằng `FORCE_ADMIN_PASSWORD_RESET=true` + `ADMIN_INITIAL_PASSWORD` sinh ngẫu nhiên (chỉ DB local, không ghi vào repo).

### 5.2. File đã sửa / thêm
**Core**
- `Lavitree.Api/Controllers/AdminStatsController.cs` (mới): `GET /api/v1/admin/stats/overview`, `[Authorize(Policy = AuthPolicies.AdminOnly)]`, kiểm tra tham số, log thời gian tính.
- `Lavitree.Infrastructure/Services/AdminStatsService.cs` (mới): định nghĩa số liệu 2.1 ghi trong chú thích đầu lớp; các câu SQL tổng hợp (raw SQL có tham số qua `Database.SqlQuery<T>` và LINQ `AsNoTracking`), gom ngày bằng `AT TIME ZONE 'Asia/Ho_Chi_Minh'`, biên kỳ là nửa đêm giờ VN đổi sang UTC, điền 0 cho ngày trống, `null` khi mẫu số = 0, trung vị bằng `percentile_cont(0.5)`. Không tải danh sách đơn về RAM.
- `Lavitree.Application/Services/InventoryRules.cs` (mới): **ngưỡng sắp hết dùng chung** (`LowStockThreshold = 10`) và quy tắc (đang bán, không `NOT_SOLD`, giá > 0, tồn < ngưỡng). Web không còn chép số 10: đọc `inventory.lowStockThreshold` từ API.
- `Lavitree.Application/DTOs/AdminStatsDtos.cs` (mới), `Lavitree.Api/Program.cs` (đăng ký service).
- `backend/core-api/test_task42_admin_stats.py` (mới): 8 ca test e2e.
- `backend/core-api/seed/seed_demo_admin_stats.py` (mới): script seed demo (5.5).

**Web**
- `package.json`, `package-lock.json`: thêm `recharts@^3.11.3` (hỗ trợ React 18). `vite.config.ts`: tách chunk `vendor-charts`.
- `src/components/charts/` (mới, dùng chung cho TASK-43): `ChartCard` (tiêu đề, (i) giải thích cách tính, skeleton, trạng thái rỗng, lỗi riêng có nút Thử lại, nút "Xem dạng bảng"), `ChartTooltipBox`/`ChartLegend`, `chartTheme` (màu theo token CSS), `format.ts` (tiền `12.500.000 đ`, trục `12,5 tr`, %, % so kỳ trước có xử lý chia 0, ngày dd/MM). Test: `__tests__/format.test.mjs`.
- `src/features/admin/overview/` (mới): `hooks.ts` (React Query; kỳ lưu ở query string `?range=30d` hoặc `?range=custom&from=&to=`), `RangeSelector`, `KpiGrid`, `RevenueChart`, `OrderFunnel`, `TopProducts`, `DiagnosisPanel`, `AgentHealthCard`, `types.ts`.
- `src/pages/AdminOverviewPage.tsx`: viết lại theo bố cục 2.3.
- `src/pages/admin/AdminOrdersPage.tsx`: đọc `?status=` (trước đó chưa đọc) để phễu mở đúng bộ lọc.
- `src/styles/globals.css`: token màu biểu đồ và bộ token giao diện tối `.dark`. `src/app/useAdminTheme.ts` (mới) và nút sáng/tối trong `AdminShell.tsx`.
- `docs/architecture/api-contracts.md`: thêm mục 3.15.

### 5.3. Kết quả test
- **Backend** `python test_task42_admin_stats.py` (Core local + DB local, DB có sẵn dữ liệu seed): **48 kiểm tra đạt, 0 lỗi**, đủ 8 ca của mục 4:
  - `test_overview_requires_admin`: không token 401, token FARMER 403.
  - `test_revenue_counts_only_completed`: revenue 1.100.000 (chỉ COMPLETED), pendingRevenue 500.000 (CONFIRMED + SHIPPING), AOV 275.000, tỷ lệ hủy 12,5%.
  - `test_daily_bucket_uses_vietnam_timezone`: đơn 23:30 UTC ngày 03/03 nằm ở 04/03; ngày 03/03 = 0 đơn.
  - `test_empty_days_are_zero_filled`: kỳ 7 ngày luôn 7 phần tử, kể cả kỳ trống.
  - `test_prev_period_zero_returns_null_pct`: kỳ trước trống → `revenuePrev = 0`, `aovPrev`/`cancelRatePctPrev` = null; kỳ trống → `aov`, `cancelRatePct`, `expertRequiredPct`, `expertMedianHours` = null.
  - `test_top_products_use_order_unit_price`: đổi `Product.Price` thành 999.999 sau khi đặt, doanh thu vẫn 1.100.000 theo `UnitPrice`.
  - `test_response_has_no_pii`: không có email, tên, SĐT, địa chỉ, người nhận.
  - `test_range_validation`: `from > to`, 367 ngày, sai định dạng, thiếu `to`, `range=abc`, `range=400d` → 400 kèm `detail`; 366 ngày và `range=90d` → 200.
  - Test ghi dữ liệu thẳng vào Postgres local (khoảng ngày năm 2001, dấu `t42-test`), xóa sạch ở cuối, và từ chối chạy nếu `TEST_DB_DSN` không phải localhost.
- **Web**: `npm run build` qua; `npm test` **19/19 đạt** (thêm 6 test `format.test.mjs`: tiền vi-VN, rút gọn trục, `percentChange` với kỳ trước = 0 / null → null, `formatChange` hiện "—", tỷ lệ hủy tăng = màu xấu).

### 5.4. Số đo (đo thật: Core local chế độ Development + Postgres trong Docker, Windows 11)
`GET /api/v1/admin/stats/overview`, mỗi kỳ gọi 20 lần sau 1 lần khởi động, đo từ client Python:

| Dữ liệu | Kỳ | Trung vị | P95 | Max |
|---|---|---|---|---|
| 547 đơn seed (+423 chẩn đoán) | `range=90d` | 27,3 ms | 47,7 ms | 49,2 ms |
| 547 đơn seed | `range=30d` | 18,8 ms | 31,1 ms | 38,7 ms |
| 547 đơn seed | `range=7d` | 19,9 ms | 36,8 ms | 59,3 ms |
| **10.547 đơn** (thêm tạm 10.000 đơn trong 90 ngày, đo xong đã xóa) | `range=90d` | **59,1 ms** | 88,6 ms | 92,3 ms |
| 10.547 đơn | `range=30d` | 33,3 ms | 88,3 ms | 97,0 ms |

Lần gọi đầu sau khi Core khởi động: 203 ms (JIT, mở pool kết nối). Mục tiêu < 500 ms với 10.000 đơn: **đạt**. Response 90 ngày khoảng 15,8 KB.

**Kích thước chunk** (`vite build`; "trước" = `origin/main` @ `a567de4`):

| Chunk | Trước | Sau |
|---|---|---|
| `index` (entry chính) | 328,97 kB (gzip 104,18) | 329,12 kB (gzip 104,25) |
| `AdminOverviewPage` (lazy) | 7,86 kB | 45,95 kB (gzip 13,82) |
| `vendor-charts` (Recharts, mới, lazy) | — | 475,14 kB (gzip 135,02) |
| `vendor-ui` | 88,86 kB | 92,59 kB (thêm icon) |

`vendor-charts` không có trong `index.html` (không tải sẵn), chỉ tải khi mở trang Admin có biểu đồ, nên trang nông dân không nặng thêm.

### 5.5. Dữ liệu demo (seed), chỉ DB local
- Lệnh (thư mục `backend/core-api`):
  ```
  python seed/seed_demo_admin_stats.py seed  --dsn "host=127.0.0.1 port=55432 dbname=lavitree user=postgres password=<mật khẩu local>"
  python seed/seed_demo_admin_stats.py clean --dsn "..."     # DỌN SẠCH dữ liệu seed
  python seed/seed_demo_admin_stats.py reset --dsn "..."     # dọn rồi seed lại
  ```
- Đã tạo trong `lavi-test-pg` (đang **giữ lại** để demo): 48 nông dân (`seed-demo+N@lavitree.local`, không đăng nhập được), 10 sản phẩm demo tên chung chung (`InfoSourceUrl = 'seed-demo://product'`, 2 sản phẩm tồn thấp), **547 đơn** (812 dòng hàng; đủ 5 trạng thái; COD và VietQR, tỷ lệ VietQR tăng dần; ghi chú `[seed-demo] ...`), **423 lượt chẩn đoán** nhiều bệnh (ghi chú `[seed-demo]`; 69 ca cần chuyên gia, 5 ca còn chờ). Kỳ 12/09/2026 → 10/12/2026, xu hướng tăng nhẹ, cao hơn vào thứ 6 tới chủ nhật.
- Chốt an toàn đã thử: từ chối khi chuỗi có `supabase`, khi host là IP khác (`10.0.0.5`), khi đọc `SUPABASE_CONNECTION_STRING` trỏ tới pooler Supabase, và khi có `hostaddr`. Không có cờ bỏ qua.
- Đã thử vòng: `seed` → `seed` lần 2 (từ chối vì đã có) → `clean` (đếm lại 0/0/0/0) → `reset`.

### 5.6. Ảnh chụp (dữ liệu seed local), thư mục `tasks/sprint-03/evidence/task-42/`
- `01-admin-light-desktop-30d.jpg`: toàn trang, light, 1440px, kỳ 30 ngày.
- `02-admin-dark-desktop-30d.jpg`: toàn trang, giao diện tối.
- `03-tooltip-doanh-thu-dark.png`: tooltip ngày 29/11 (COD, VietQR, tổng, số đơn), đồng bộ giữa 2 biểu đồ.
- `04-admin-mobile-375-light.jpg`: mobile 375px, không tràn ngang (`scrollWidth = 375`).
- `05-agent-tat-7d-light.jpg`: **agent tắt** (agent-service không chạy, proxy trả 500): thẻ "Sức khỏe Agent" hiện "Không lấy được số liệu agent", phần còn lại vẫn đủ.
- `06-ky-trong-tuy-chon.jpg`: kỳ tùy chọn 01–07/06/2001 không có dữ liệu: KPI 0 hoặc "—", mọi khối hiện trạng thái rỗng.
- Kiểm tra thêm: bấm phễu mở `/admin/orders?status=CANCELLED` đúng tab "Đã hủy"; console không có lỗi JS (chỉ 500/503 từ agent và reindex vì hai dịch vụ này không chạy).

### 5.7. Sai lệch so với phiếu và lý do
1. **Biểu đồ doanh thu không dùng trục phải cho số đơn.** Hai thang đo trên một biểu đồ dễ đọc sai (đường số đơn cắt cột doanh thu ở những điểm không có ý nghĩa). Thay bằng biểu đồ nhỏ "Số đơn đặt mỗi ngày" ngay bên dưới, chung trục ngày, tooltip đồng bộ. Nếu chủ dự án vẫn muốn trục phải thì đổi lại được trong `RevenueChart.tsx`.
2. **Web chưa có giao diện tối** (`globals.css` ghi rõ). Để kiểm tra light/dark, đã thêm bộ token `.dark` và nút sáng/tối **chỉ trong khu Admin** (`useAdminTheme`; rời Admin thì gỡ class `.dark`, trang nông dân vẫn sáng). Màu biểu đồ đã chạy bộ kiểm tra mù màu cho cả hai chế độ (đạt). Hai màu dưới 3:1 trên nền trắng nên mọi biểu đồ có chú thích và nút "Xem dạng bảng".
3. **Response có thêm trường ngoài mẫu**: `range.prevFrom/prevTo/days`, `kpis.aovPrev`, `cancelRatePctPrev`, `cancelledOrders(+Prev)`, `activeFarmersPrev`, `pendingKnowledgeSources`, `inventory{lowStockThreshold, lowStockCount, lowStockItems}`, `topDiseases[].plantName` (nhiều lớp trùng tên "Cây khỏe mạnh"). Nhờ vậy trang `/admin` **bỏ hẳn** việc tải toàn bộ `/knowledge/sources`, `/medicines/search`, `/diagnose/escalations`; chỉ còn 3 request: overview, agent summary, reindex-status. Hỗ trợ thêm `?range=Nd` bên cạnh `from/to`.
4. **Doanh thu chờ** chỉ tính đơn CONFIRMED + SHIPPING **đặt trong kỳ** (thống nhất với các số khác, test cô lập được). Phiếu không nói rõ là trong kỳ hay toàn bộ.
5. **Nông dân hoạt động**: nguồn `ChatSession` dùng `LastMessageAt`; phiên kéo dài qua nhiều kỳ chỉ được tính ở kỳ có tin nhắn cuối. Không bỏ nguồn nào.
6. **Bỏ danh sách "Ca chờ chuyên gia gần đây"** của trang cũ (thay bằng thẻ KPI có liên kết `/admin/escalations` và thẻ thời gian xử lý). Giữ "Thao tác nhanh", "Sắp hết hàng" và trạng thái chỉ mục tri thức (gộp vào khối "Việc cần làm").
7. **Phễu đơn hàng và Top thuốc** dựng bằng HTML (thanh tỉ lệ) thay vì Recharts, để mỗi dòng là liên kết bấm được bằng bàn phím. Trên mobile, bảng Top thuốc ẩn cột "#"/"Đã bán" và rút gọn tiền (`20,7 tr`).
8. **Test backend là Python e2e** (dự án chưa có xUnit), ghi trực tiếp vào Postgres local vì API không cho đặt `CreatedAt`.
9. **Chưa thấy thẻ agent ở trạng thái có số liệu**: agent-service không chạy ở local (cần khóa Gemini). Thẻ dùng đúng API và kiểu dữ liệu của `AdminObservabilityPage`, nhưng phần hiển thị số liệu chưa được nhìn trên trình duyệt.

### 5.8. Vòng 2 (sau review): chế độ tối cho toàn khu Admin + phễu mang kỳ sang Đơn hàng
Chủ dự án quyết định **giữ** nút sáng/tối cho toàn khu Admin.

**Cách sửa màu.** Chỉ **thêm** lớp `dark:` cạnh lớp màu mã cứng (không sửa, không xóa lớp cũ), nên giao diện sáng giữ nguyên. Đã kiểm bằng script: bỏ hết lớp `dark:` khỏi 290 dòng bị đổi thì khớp từng ký tự với dòng gốc. Ánh xạ:
- `bg-white` → `dark:bg-card`
- nền xám 50–200 → `dark:bg-muted`
- chữ xám 700+ → `dark:text-foreground`; chữ xám 500–600 → `dark:text-muted-foreground`
- viền xám → `dark:border-border`
- badge màu nhạt `bg-{màu}-50/100` → `dark:bg-{màu}-950/40`; chữ `-700/800/900` → `dark:text-{màu}-300`; chữ `-600` → `dark:text-{màu}-400`; viền `-200/300` → `dark:border-{màu}-800/60`
- Không đổi: nút nền đậm chữ trắng (`bg-emerald-700 text-white`, đạt tương phản ở cả hai chế độ) và chữ tối trên nền vàng đậm.

**Tương phản.** Đo tự động trong trình duyệt (màu chữ so với nền thực, có trộn alpha) trên 14 màn hình ở chế độ tối: không còn chữ dưới 4,5:1 (chữ lớn 3:1). Chỉ còn dấu `|` trang trí (1,33:1), không phải chữ nội dung.

| Trang | Tình trạng tối trước khi sửa | Đã sửa gì |
|---|---|---|
| Tổng quan `/admin` | Đạt (làm ở vòng 1) | KPI Doanh thu / Số đơn / Tỷ lệ hủy và phễu mang `from`/`to` của kỳ đang xem |
| Nhập bài báo `/admin/ingest` (cả chế độ sửa bài, đoạn trích, trình soạn bài `ArticleEditor`, `FormattedSnippet`) | Nhiều khối nền trắng/xanh nhạt, badge nhạt, chữ xanh đậm khó đọc | 267 lớp `dark:` trong trang, 34 trong `ArticleEditor`, 1 trong `FormattedSnippet` |
| Duyệt tri thức `/admin/knowledge` | Badge phạm vi/trạng thái và dòng chọn nền nhạt | 49 lớp `dark:` (badge Quốc tế/Việt Nam, Chưa duyệt/Duyệt một phần, Nguyên văn, dòng được chọn) |
| Danh mục bệnh `/admin/diseases` | Đạt (đã dùng token) | Không sửa |
| Ảnh triệu chứng `/admin/images` | Nút `bg-primary text-white`: ở chế độ tối nền primary là xanh sáng nên chữ trắng chỉ ~2,3:1 | 2 lớp màu + chữ nút primary → `dark:text-primary-foreground` (6 nút) |
| Ca chuyên gia `/admin/escalations` (+ hộp thoại thẩm định) | Ô ghi chú vàng/xanh nhạt, badge loại cây | 30 lớp `dark:` |
| Kho vật tư & thuốc `/admin/inventory` (+ tab Chất cấm `BannedSubstancesTab`) | Badge phân loại, căn cứ, PHI và tình trạng bán còn nền nhạt (trang đã có sẵn 103 lớp `dark:`) | 87 lớp `dark:` trong trang, 4 trong `BannedSubstancesTab`, nút primary như trên |
| Chi tiết sản phẩm `/admin/inventory/products/:id` (form sửa, tab Bệnh điều trị, hộp thoại Thêm bệnh) | Gần đạt; một badge trong `UsageProfileEditor` | 1 lớp `dark:` trong `UsageProfileEditor` |
| Đơn hàng `/admin/orders` (+ menu thao tác, hộp thoại hóa đơn) | Thông báo thành công và lỗi nền nhạt | 18 lớp `dark:`; thêm chip kỳ (xem dưới) |
| Quan sát AI `/admin/traces` | Trang đạt trên nhánh này. **Không sửa** vì phiên TASK-43 đang sửa `AdminObservabilityPage` | Ghi nhận: chưa xem được `TraceDetailView` có dữ liệu vì agent-service không chạy ở local (không có trace) |
| Người dùng & Quyền `/admin/users` | Trang "sắp có" dùng `EmptyState`; nút primary chữ trắng ~2,3:1 | `EmptyState` (dùng chung) thêm `dark:text-primary-foreground`; `ForbiddenPage`/`NotFoundPage` sửa cùng kiểu |
| Toast (sonner) | Cố định `theme="light"`: toast lỗi hồng nhạt sáng chói trên nền tối | `Toaster` theo class `dark` của `<html>`; ngoài Admin vẫn sáng. Đo toast lỗi: chữ `rgb(255,158,161)` trên `rgb(45,6,7)` |
| Dialog, sheet, dropdown, input, select gốc | Đạt (dùng token; `.dark` có `color-scheme: dark` cho select/scrollbar) | Không sửa |

**Phễu và KPI → Đơn hàng.**
- Liên kết thành `/admin/orders?status=…&from=…&to=…`, dùng hàm chung `adminOrdersHref` trong `features/admin/overview/types.ts`.
- Trang Đơn hàng đọc `from`/`to`, gửi lên API (lọc ở server) và hiện chip "Đang lọc đơn đặt trong kỳ: 11/11/2026 – 10/12/2026 ×". Nút × và "Xóa bộ lọc" bỏ kỳ nhưng giữ `status`.
- Thử thật: bấm "Đang giao: 11 đơn" ở phễu thì danh sách ra đúng 11 dòng. Không tràn ngang ở 1440px (`scrollWidth = 1425`).

**API.**
- `GET /api/v1/orders/admin` thêm `from`/`to` (YYYY-MM-DD, giờ Việt Nam, bao gồm hai đầu). Dùng lại `AdminStatsService.TryResolvePeriod` và `VietnamMidnightUtc`.
- Sai định dạng, thiếu một đầu, `from > to` hoặc quá 366 ngày trả `400 {detail}`.
- `api-contracts.md` mục 3.6.3 đã cập nhật.

**Test vòng 2.**
- Backend: thêm `test_admin_orders_period_filter` (ca thứ 9). Tổng **57 kiểm tra đạt, 0 lỗi**. Ca này kiểm:
  - biên ngày theo giờ VN: đơn 23:30 UTC ngày 03/03 thuộc 04/03;
  - cả kỳ ra 8 đơn;
  - số đơn PENDING/COMPLETED/CANCELLED khớp phễu cùng kỳ;
  - 3 ca trả 400.
- Web: `npm test` 19/19 đạt, `npm run build` qua.

**Ảnh** (`tasks/sprint-03/evidence/task-42/dark/`):
- Chế độ tối: `01` tổng quan, `02`–`02d` nhập bài (sửa bài, đoạn trích, trình soạn bài), `03` duyệt tri thức, `04` danh mục bệnh, `05` ảnh triệu chứng, `06`/`06b` ca chuyên gia và hộp thoại, `07` kho, `08` đơn hàng có chip kỳ, `09a`–`09d` chi tiết sản phẩm (form sửa, liều lượng, hộp thoại), `10` quan sát AI, `11` người dùng.
- Chế độ sáng, cho các trang đã đổi màu: `*-light.jpg` (02c, 03, 05, 06, 07, 08).

**Ghi nhận, chưa sửa (ngoài phạm vi):**
- Trang Đơn hàng: nút "Đang giao (N)" và thẻ "Đang giao hàng" đếm cả CONFIRMED + SHIPPING, nhưng bộ lọc "Đang giao" chỉ lấy SHIPPING. Ví dụ kỳ 30 ngày: nút ghi 15, bảng ra 11. Lỗi này có từ trước TASK-42.
