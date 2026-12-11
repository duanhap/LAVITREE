# TASK-40: Kế hoạch chăm vườn — Cảnh báo thời tiết theo bước, Xuất lịch `.ics`, Kỹ sư duyệt kế hoạch, Android — Giai đoạn 3
* **Sprint**: Sprint 3 (có thể dời sang Sprint 4)
* **Phân hệ**: backend/core-api | frontend/web | mobile/android
* **Trạng thái**: `[ ] PENDING` *(chỉ bắt đầu sau khi TASK-39 đã merge vào `main`)*
* **Người phụ trách**: AI Agent (Gemini)
* **Độ ưu tiên**: P2 - Cải tiến mở rộng
* **Nhánh Git**: chia **2 PR**:
  - PR 1 (Pha 1–3): `feat/task-40-care-plan-weather-ics-review`
  - PR 2 (Pha 4): `feat/task-40-care-plan-android`, tách từ `main` sau khi PR 1 đã merge
* **Phụ thuộc**: TASK-38, TASK-39, TASK-36/37 (`ChatPlanApprovals`, HITL), TASK-10/35 (Android)

---

## 1. BỐI CẢNH & MỤC TIÊU
Sau TASK-38/39, người dùng và Lavi đã cùng quản lý được kế hoạch. Giai đoạn 3 bổ sung:
1. **Cảnh báo thời tiết** cho các bước phun sắp tới.
2. **Xuất lịch `.ics`** để thêm vào Google Calendar hoặc lịch của điện thoại.
3. **Kỹ sư duyệt kế hoạch** (HITL cho cả kế hoạch, không chỉ một câu trả lời của Lavi).
4. **Android**: màn hình Kế hoạch, Hỏi Lavi theo kế hoạch, thẻ đề xuất trong chat, nhắc lịch cục bộ.

---

## 2. ĐẶC TẢ KỸ THUẬT

### 2.1. Cảnh báo thời tiết theo bước (Core + Web)
- Dùng lại `IWeatherService` / `WeatherService` hiện có (OpenWeatherMap, cache 1 giờ). **Không gọi thêm nhà cung cấp mới.**
- Thêm endpoint `GET /api/v1/care-plans/{id}/weather` (chỉ chủ sở hữu):
  - Với mỗi bước `SPRAY` chưa xong, có `ScheduledDate` trong **phạm vi dự báo của nhà cung cấp** (ghi rõ phạm vi thực tế trong phiếu, ví dụ 5 ngày), trả: `rain_probability_percent`, `rainfall_mm`, `risk_level`, `recommendation`, `product_rain_resistant` (từ `Product.RainResistant`).
  - Bước nằm ngoài phạm vi dự báo trả `forecast_available: false`, **không đoán**.
  - Thiếu `Location` thì trả `missing_location`.
- **Dữ liệu giả lập**: nếu `WeatherService` trả `IsSimulated = true`, UI phải ghi rõ "Dữ liệu mô phỏng", không hiển thị như dự báo thật.
- Web: badge ☔ trên bước phun có nguy cơ mưa cao, tooltip nêu lý do. Nếu thuốc không chống rửa trôi thì gợi ý "Cân nhắc dời ngày". Thông tin này chỉ là gợi ý, **không tự dời ngày**.
- Không gọi thời tiết khi render từng card. Chỉ gọi khi mở chi tiết kế hoạch, hoặc tối đa một lần mỗi kế hoạch khi tải khung. Tôn trọng cache của server.

### 2.2. Xuất lịch `.ics` (Core + Web)
- `GET /api/v1/care-plans/{id}/calendar.ics` (JWT, chỉ chủ sở hữu), `Content-Type: text/calendar; charset=utf-8`:
  - Mỗi bước có `ScheduledDate` → một `VEVENT` cả ngày.
  - Thêm sự kiện "Ngày cuối được phun thuốc" và "Thu hoạch".
  - `UID` ổn định theo `stepId@lavitree`, để nhập lại thì cập nhật thay vì tạo bản trùng.
  - Escape đúng ký tự đặc biệt theo RFC 5545 (dấu phẩy, chấm phẩy, xuống dòng) và gập dòng dài 75 octet. Có unit test.
  - Phần mô tả **không chứa** số điện thoại, email hay dữ liệu cá nhân khác ngoài nội dung kế hoạch.
- Web: nút [Xuất lịch] trên card, tải file về.
- **Ngoài phạm vi**: URL đăng ký lịch dùng token bí mật (webcal feed). Cần đánh giá bảo mật riêng, sẽ làm ở phiếu khác.

### 2.3. Kỹ sư duyệt kế hoạch (Core + Web)
- Mở rộng luồng HITL của TASK-36/37 cho kế hoạch:
  - Thêm bảng `CarePlanReviews` (migration chỉ thêm bảng), **hoặc** thêm cột `CarePlanId?` và `SnapshotJson` vào `ChatPlanApprovals`. Gemini chọn một phương án, ghi lý do vào phiếu, và **hỏi người dùng trước khi sửa bảng đã có**.
  - Người dùng bấm [Gửi kỹ sư duyệt] → server **tự chụp ảnh** (snapshot) kế hoạch hiện tại từ DB, không nhận nội dung từ client (bài học BUG-301).
  - Kỹ sư xem snapshot ở `/admin/escalations` (tab mới hoặc gộp vào tab HITL), rồi chọn `APPROVED` / `MODIFIED` (sửa trực tiếp các bước, mỗi thay đổi ghi `CarePlanRevisions` với `ActorType=ENGINEER`) / `REJECTED` kèm lý do. Áp dụng quy tắc `PENDING`, 409 và `xmin` như NIT-304.
  - Card kế hoạch hiện huy hiệu "Đã được kỹ sư duyệt (ngày)". Người dùng hoặc Lavi **sửa kế hoạch sau khi đã duyệt** thì huy hiệu chuyển thành "Đã thay đổi sau khi duyệt — cần duyệt lại". Không tự xóa lịch sử duyệt.
  - Giới hạn tần suất gửi duyệt giống `plan_approval_policy`.

### 2.4. Android (PR riêng)
- Màn hình **Kế hoạch**:
  - Từ tab Tài khoản hoặc từ nút trên khung Chat.
  - Có danh sách, chi tiết và form sửa. Gọi API của TASK-38/39.
  - Có ngày cuối được phun, chip thiếu thông tin, badge thời tiết (2.1) và nút xuất `.ics` (mở bằng Intent `ACTION_VIEW` với `text/calendar`).
- **Chat**:
  - Chọn kế hoạch thì hiện chip "Đang hỏi về…" và gửi `plan_id`.
  - Hiển thị sự kiện SSE `plan_update` (kèm Hoàn tác) và `plan_proposal` (kèm Áp dụng / Bỏ qua).
  - **Không kéo thả**. Thay bằng nút "Hỏi Lavi về kế hoạch/bước này".
- **Nhắc lịch cục bộ**:
  - Dùng WorkManager, nhắc lúc 7h sáng (giờ máy) vào ngày có bước chưa xong.
  - Xin quyền `POST_NOTIFICATIONS` (Android 13+) **đúng lúc người dùng bật nhắc**, không xin khi mở app.
  - Có nút tắt nhắc cho từng kế hoạch. Đăng xuất thì hủy toàn bộ lịch nhắc.
  - **Không dùng push từ server** trong phiếu này.
- Giữ nguyên các quy tắc bảo mật của TASK-10: JWT, không ghi log token, màu lấy từ theme.
- Unit test cho: format ngày, tính ngày cuối được phun phía client (chỉ để hiển thị), parse sự kiện `plan_update` / `plan_proposal`.

---

## 3. KẾ HOẠCH THỰC THI
> Không commit hoặc push khi chưa có xác nhận. Không chạy Core trỏ tới Supabase. Mọi migration chỉ thêm bảng hoặc cột và chỉ áp lên DB test cục bộ. Muốn sửa bảng đã có thì phải hỏi trước.

- [ ] **Pha 1**: Cảnh báo thời tiết theo bước (Core + Web), kèm test xử lý dữ liệu mô phỏng và ngoài phạm vi dự báo.
- [ ] **Pha 2**: Xuất `.ics` (Core + Web), kèm unit test escape và gập dòng. Nhập thử file vào Google Calendar hoặc lịch điện thoại và ghi kết quả thật.
- [ ] **Pha 3**: Kỹ sư duyệt kế hoạch (Core + Web Admin + huy hiệu), kèm chạy thử trên DB test:
  - Gửi duyệt, kỹ sư `MODIFIED`, người dùng thấy thay đổi.
  - Sửa sau khi đã duyệt → huy hiệu "cần duyệt lại".
  - Duyệt lần 2 → 409.
  - User B → 404.
- [ ] **Pha 4 (PR 2)**: Android (màn hình Kế hoạch, chat theo kế hoạch, thẻ đề xuất, nhắc lịch). Chạy `./gradlew testDebugUnitTest assembleDebug assembleRelease`. Chạy thử trên Emulator với DB test, theo quy trình của TASK-35.
- [ ] **Pha 5**: cập nhật `api-contracts.md`, `database-schema.md`, `ui-ux.md` (nếu có thành phần mới), `TODO.md`, `WORKLOG.md`. Dừng chờ xác nhận commit.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG
- [ ] Thời tiết: chỉ hiện trong phạm vi dự báo. Dữ liệu mô phỏng được ghi rõ. Không tự dời ngày.
- [ ] `.ics` hợp lệ (unit test). Nhập vào ít nhất 1 ứng dụng lịch thành công (bằng chứng thật, hoặc ghi `[Chưa thực hiện]`).
- [ ] Kỹ sư duyệt: snapshot lấy từ DB, có audit, có 409 / 404, huy hiệu "cần duyệt lại" hoạt động.
- [ ] Android: build và test pass. Chạy thử trên Emulator, hoặc ghi rõ `[Chưa thực hiện]`. Thông báo chỉ xin quyền khi người dùng bật nhắc.
- [ ] Mọi bằng chứng là stdout hoặc ảnh chụp thật. **Cấm ghi PASS khi chưa chạy.**
- Bằng chứng:
  ```bash
  # Dán stdout thật tại đây
  ```

---

## 5. NHẬT KÝ THỰC HIỆN
- *06/12/2026 (Claude)*: Tạo phiếu Giai đoạn 3, gồm thời tiết, `.ics`, kỹ sư duyệt kế hoạch và Android. Chia 2 PR để review dễ hơn.
