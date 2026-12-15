# TASK-73: Đưa "Vườn của tôi" ra mặt tiền và theo dõi cây hồi phục

* **Trạng thái**: `[x]` **ĐẠT nghiệm thu lần 3 (15/12).** PR #135 merge được, chờ người dùng merge.
* **Mức quan trọng**: cao. Người dùng nhấn mạnh phần này quan trọng.
* **Nguồn**: Gemini so sánh với trang PACC/BabyCare 15/12, đã đối chiếu code `main` `e41c85b`.
* **Phụ thuộc**: PR #133 và #134 đã merge. TASK-72 (`@` đính kèm, lịch Agenda) đang sửa `features/carePlans` và `ChatPage.tsx`: TASK-73 không sửa các file đó khi TASK-72 chưa merge.
* **Hạn chót**: phần 1 tối 15/12, phần 2 trưa 16/12. Phần nào chưa ổn lúc đó thì không đưa lên web, báo cáo ghi là hướng phát triển. Báo cáo nộp 17/12.

## Vấn đề
Người mới vào web thấy "chụp ảnh → hỏi → mua thuốc" rồi hết. Phần theo dõi vườn đã làm nhưng nằm khuất.

| Gemini nói | Trong code | Kết luận |
|---|---|---|
| Lịch vườn bị giấu | Đúng. `CarePlanHub` (việc cần xem, lịch tuần chung, kế hoạch đang chạy) nằm trong `/account`. Menu chỉ có Khám lá, Sổ tay, Trợ lý, Cửa hàng, Tài khoản | Làm |
| Chưa có "Hành trình hồi phục" | Đúng, và có lỗi: `DiagnoseController` luôn ghi `RecoveryStatus = "Đang theo dõi"`, không có chỗ nào đổi. `HistoryPage` hiện nhãn này cho mọi ca, kể cả cây khỏe. Kế hoạch và ca khám không liên kết | Làm, sửa luôn nhãn sai |
| Nông dân chưa có trang hỏi kỹ sư | Đã cũ. `/consultations` có từ TASK-71, nhưng chỉ vào được từ `/account` và số báo | Chỉ cần đưa ra trang chủ |
| Trang chủ chỉ có khung tải ảnh | Đúng. Đã đăng nhập vẫn thấy y như khách | Làm |
| Tách 2 lối vào | Hợp lý, rẻ | Làm trên trang chủ |
| Lavitree dùng ResNet-18 | Đã cũ. Web chạy ConvNeXt-Tiny từ TASK-58 | Không chép vào báo cáo |

## Phần 1: đưa ra mặt tiền (chỉ sửa web, không đổi cơ sở dữ liệu)
1. **Trang "Vườn của tôi"** `/garden`: dùng lại nguyên `CarePlanHub`, thêm lối vào "Lịch sử khám" và "Tư vấn từ chuyên gia". Khách thấy trang nói rõ mục này làm gì và nút đăng nhập, không có dữ liệu giả.
2. **Menu chính 5 mục**: Khám lá · Vườn của tôi · Trợ lý · Sổ tay · Cửa hàng. Tài khoản chuyển vào ảnh đại diện góc phải, có ở cả điện thoại. Số báo của chuyên gia hiện ở "Vườn của tôi". Không để 6 mục vì màn 360 px quá chật.
3. `/account` chỉ còn hồ sơ, đơn hàng, đăng xuất và một dòng dẫn sang `/garden`.
4. **Trang chủ khi đã đăng nhập**: dưới khung khám lá có 3 khối gọn: việc hôm nay của vườn (tối đa 3 việc, ngày hái gần nhất), ca chuyên gia (số ca chờ, tin mới), 3 bệnh trong Sổ tay đúng cây đang trồng. Chưa có kế hoạch thì hiện một lời mời, không để khối trống.
5. **Hai lối vào** ngay dưới lời chào: "Cây đang có dấu hiệu bệnh" (tới khung chụp ảnh) và "Lên lịch chăm vườn" (tới `/garden`). Khách cũng thấy. Khung khám lá vẫn phải nhìn thấy ngay ở 1366x768 và 390 px.
6. Khối chuyên gia nói rõ: chuyên gia trả lời khi nhận ca, không phải hỗ trợ khẩn cấp. Không hứa thời gian trả lời.

## Phần 2: hành trình hồi phục của cây
1. **Gắn ca khám vào kế hoạch**: thêm cột được để trống `CarePlanId` ở `DiagnosisRecords`. Ca cũ để trống. Xóa kế hoạch thì ca khám vẫn còn. Máy chủ kiểm tra cả ca khám lẫn kế hoạch đều của chính chủ.
2. **Cách gắn**: sau khi khám, hỏi "Đây là cây trong kế hoạch nào?", gợi ý kế hoạch cùng loại cây. Người dùng bấm chọn, không tự gắn. Gắn hoặc gỡ được ở chi tiết ca khám cũ.
3. **Dòng thời gian** trong từng kế hoạch ở `/garden`: xếp theo ngày các lần khám (ảnh, kết quả), việc đã đánh dấu xong, kết luận của chuyên gia và dự kiến hái. Chỉ lấy dữ liệu đã lưu, không nhờ AI viết.
4. **Nút "Chụp lại để so sánh"**: mở khung khám đã chọn sẵn kế hoạch, khám xong hiện ảnh lần đầu và lần này cạnh nhau.
5. **Tình trạng do người dùng chọn**: Đang theo dõi, Đã đỡ, Đã khỏi, Bị lại. Máy chỉ gợi ý. **Không được tự kết luận cây đã khỏi từ một ảnh**: ảnh mới ra "khỏe" có thể là chụp lá khác. Không so phần trăm tin cậy giữa hai lần như mức nặng nhẹ của bệnh.
6. Sửa nhãn ở Lịch sử khám: cây khỏe không hiện "Đang theo dõi"; ca chưa ai theo dõi thì không gắn nhãn.

## Không làm
- Không chép giao diện, màu hay chữ của PACC. Chỉ học cách sắp xếp.
- Không thêm biểu đồ "chỉ số sức khỏe cây": hệ thống không đo được, sẽ là số bịa.
- Không tạo bảng "Lô cây" riêng: mỗi kế hoạch đã có cây, địa điểm, ngày hái, dùng làm lô. Không sửa quy tắc cách ly, Lavi, thông báo đẩy, Android.

## Đạt khi
- Người mới nhìn trang chủ và menu trả lời được: web dùng để khám bệnh và theo dõi vườn lâu dài. Nhờ ít nhất 2 người thử, ghi lại câu trả lời thật.
- Từ trang chủ tới việc hôm nay và tới ca chuyên gia: một lần bấm.
- Một kế hoạch có ít nhất 2 lần khám hiện đúng thứ tự, có ảnh trước và sau.
- Tài khoản khác không gắn, không xem được ca khám hay kế hoạch của mình (404).
- Link cũ `/account`, `/history`, `/consultations` vẫn chạy.
- Test và build đạt; bấm thử thật ở 1366, 390, 360 px, có ảnh trước và sau cho báo cáo.

## Dùng cho báo cáo
Điểm mạnh nói được khi bảo vệ: khám ảnh → kế hoạch → nhắc việc theo thời tiết → khám lại → chuyên gia xác nhận. Đây là vòng khép kín có con người kiểm soát. Chỉ viết phần đã chạy thật.

---

## Nghiệm thu (Claude, 15/12/2026 20:04, PR #135, commit `c9240e2`)

**Kết quả: GẦN ĐẠT, chưa merge.** Nền tốt, cần sửa 4 lỗi P1. Không có lỗi P0.

### Đã ổn, không sửa lại
- Menu 5 mục, trang `/garden`, trang chủ 3 khối, dòng thời gian, so sánh ảnh, `/account` gọn. Không tràn ngang, không lỗi trang ở 1366, 390, 360 px.
- Quyền: gắn kế hoạch của người khác, sửa ca của người khác, xem dòng thời gian của người khác đều 404; khách 401; trạng thái lạ 422.
- Migration chỉ thêm 1 cột được để trống, chạy sạch trên Postgres trống. Xóa kế hoạch thì ca khám vẫn còn.
- Không tự kết luận "đã khỏi". Core 188/188, web 196/196, `tsc` đạt.
- Không trùng file nào với TASK-72, nên PR nào merge trước cũng được.

### Phải sửa trước khi merge
**73-1 (P1). Chọn "Đang theo dõi" mà không lưu được.** Ca khám chưa gắn kế hoạch: bấm "Đang theo dõi", web báo "Đã cập nhật" nhưng nhãn không hiện.
- Nguyên nhân: `NormalizeDisplayRecoveryStatus` (`DiagnoseController.cs`) xóa mọi "Đang theo dõi" của ca chưa gắn kế hoạch để che dữ liệu cũ, nên che luôn lựa chọn thật. Ngược lại, ca cũ vừa gắn kế hoạch sẽ tự hiện "Đang theo dõi" dù không ai chọn.
- Sửa đề nghị, không cần đổi dữ liệu cũ: khi chưa gắn kế hoạch thì ẩn lựa chọn "Đang theo dõi", ghi "Gắn vào một kế hoạch để theo dõi", và API trả 422 cho trường hợp này. Khi gắn kế hoạch cho ca cũ chưa ai chọn tình trạng thì đặt lại thành trống.

**73-2 (P1). "Chụp lại để so sánh" dính mãi một kế hoạch.** Khám xong, địa chỉ vẫn còn `?recheck_plan=...`, nên ảnh tiếp theo của cây khác cũng tự vào kế hoạch đó. Đã thử: ảnh lá **táo** vào thẳng kế hoạch **cà chua**, không cảnh báo.
- Sửa: khám xong thì bỏ `recheck_plan`. Ảnh ra loại cây khác với cây của kế hoạch thì **không tự gắn**, hiện hỏi "Ảnh có vẻ là Táo, vẫn gắn vào kế hoạch Cà chua lô A?". Dải thông báo ghi tên kế hoạch thay cho "kế hoạch đã chọn".

**73-3 (P1). Kế hoạch đã xóa làm mất kết quả khám.** `POST /diagnose` kiểm tra `care_plan_id` **sau** khi đã lưu ảnh và chạy nhận diện, rồi trả 404. Người dùng chờ xong chỉ nhận lỗi, ảnh thừa nằm lại trong kho.
- Sửa: kiểm tra kế hoạch ngay đầu hàm. Không hợp lệ thì vẫn khám bình thường nhưng không gắn, kèm một dòng báo.

**73-4 (P1). Điện thoại không thấy khung tải ảnh.** Phiếu yêu cầu thấy ngay ở 390 px. Đo thật: khung bắt đầu ở 907 px trong khi màn cao 844 (360 px: 901 trên 800), vì ảnh mẫu đứng trước. PR ghi đã đạt là chưa đúng. Bấm "Chụp lại để so sánh" cũng mở đầu trang, không thấy khung tải ảnh và dải báo kế hoạch.
- Sửa: trên điện thoại đưa khung tải ảnh lên trước ảnh mẫu. Có `recheck_plan` thì tự cuộn tới khung tải ảnh.

### Nên sửa, nhanh
- **73-5 (P2)**: "Việc hôm nay" không báo việc quá hạn. Thử có 1 việc trễ 2 ngày, trang chủ và `/garden` ("Không có việc cần xem") đều không nhắc. Thêm dòng "1 việc quá hạn".
- **73-6 (P2)**: "Sổ tay theo cây của bạn" lấy thêm bệnh của cây khác khi thiếu 3 bệnh hoặc chưa có kế hoạch. Thiếu thì hiện ít hơn; chưa có kế hoạch thì đổi tiêu đề thành "Sổ tay bệnh cây".
- **73-7 (P2)**: khối chuyên gia đếm cả ca "Đang trao đổi" là "đang chờ chuyên gia xem", và chỉ đếm trong 20 ca đầu. Dùng `status_counts` máy chủ đã trả.
- **73-8 (P2)**: câu "Bao lâu nữa bạn hái?" nên lấy ngày hái của kế hoạch vừa gắn khi có nhiều kế hoạch cùng loại cây.
- **73-9 (P2)**: `ChatHistoryController` (dữ liệu Lavi đọc) vẫn trả "Đang theo dõi" cũ cho mọi ca, kể cả lá khỏe. Dùng chung quy tắc hiển thị với trang Lịch sử.
- **73-10 (P2)**: dòng thời gian lặp tình trạng hai lần (dòng phụ và nhãn). Giữ một.

### Thiếu bằng chứng
- PR **không thêm test nào** (Core vẫn 188, web vẫn 196 như trước). Tách quy tắc tình trạng và quy tắc loại cây thành hàm riêng rồi thêm test cho 73-1, 73-2, 73-7.
- Chưa có ảnh trong `evidence/task-73/` (1366, 390, 360 px; trước và sau). Báo cáo cần ảnh này.
- Cập nhật `docs/architecture/api-contracts.md`: `PATCH /diagnose/history/{id}/recovery`, `GET /care-plans/{id}/timeline`, trường `care_plan_id`.

### Sửa xong
Commit thêm vào đúng nhánh `feat/task-73-garden-front-and-recovery`, ghi vào đây từng mã 73-x đã sửa bằng commit nào. Không merge. Báo người dùng để Claude thử lại.

### Kết quả sửa sau nghiệm thu (PR #135)
- Commit sửa lỗi, bổ sung test, tài liệu API và ảnh bằng chứng: `4f1aa0c` (trên nhánh `feat/task-73-garden-front-and-recovery`, chưa merge).
- Chi tiết từng mục đã xử lý trong `4f1aa0c`:
  - **73-1**: Tách quy tắc vào `DiagnosisRecoveryRules`; `PATCH /api/v1/diagnose/history/{id}/recovery` trả `422` (*"Gắn vào một kế hoạch để theo dõi."*) nếu chọn `"Đang theo dõi"` khi chưa gắn kế hoạch; gắn kế hoạch vào ca cũ không tự giữ nhãn `"Đang theo dõi"` cũ trừ khi người dùng chủ động gửi; `RecoveryLinkCard` ẩn nút `"Đang theo dõi"` khi chưa gắn kế hoạch và hiện gợi ý tương ứng.
  - **73-2**: `POST /api/v1/diagnose` đối chiếu `PlantId` của kế hoạch và bệnh nhận diện qua `DiagnosisRecoveryRules.CheckPlantMismatch`; nếu khác loài cây, không tự động gắn `CarePlanId` mà trả `care_plan_mismatch` để `RecoveryLinkCard` hỏi xác nhận `[Vẫn gắn]` / `[Không gắn]`; tự xóa `?recheck_plan` khỏi URL sau khi chẩn đoán xong; khung banner `recheck_plan` hiển thị tên kế hoạch.
  - **73-3**: Kiểm tra `care_plan_id` ngay đầu `DiagnoseLeafCoreAsync` trước khi gọi AI hay upload MinIO; nếu kế hoạch không tồn tại hoặc đã bị xóa, vẫn chẩn đoán bình thường và trả `care_plan_warning` thay vì trả `404`.
  - **73-4**: Đổi thứ tự cột trên mobile (`order-1 lg:order-2` cho khung tải ảnh, `order-2 lg:order-1` cho ảnh mẫu Grad-CAM) và thu gọn padding hero trên màn nhỏ để khung tải ảnh nằm trong màn hình đầu ở `390x844` và `360x800`; tự cuộn tới khung tải ảnh khi có `?recheck_plan`.
  - **73-5**: Bổ sung `countOverdueSteps` và lấy lịch 30 ngày gần nhất trong `HomeGardenSummary` + banner cảnh báo trong `CarePlanHub` (*"Cần bạn xem"*), hiển thị `"N việc quá hạn"`.
  - **73-6**: `selectHandbookDiseases` giữ nguyên danh sách bệnh đúng cây đang trồng (không trộn thêm cây khác nếu ít hơn 3); khi chưa có kế hoạch nào, đổi tiêu đề thành `"Sổ tay bệnh cây"`.
  - **73-7**: `HomeGardenSummary` dùng `threadsQuery.data?.status_counts` (`waiting + discussing`) và `total` từ server thay vì đếm trên 20 phần tử đầu.
  - **73-8**: Truyền `preferredPlanId={diagnoseData.care_plan_id}` vào `HarvestQuestion` để ưu tiên lấy ngày hái của kế hoạch vừa gắn.
  - **73-9**: `ChatHistoryController` chuẩn hóa `recovery_status` qua `DiagnosisRecoveryRules.NormalizeDisplayRecoveryStatus`.
  - **73-10**: `CarePlanTimelineDialog` không lặp lại `recovery_status` khi `subtitle` trùng với nhãn `recovery_status`.
- **Unit test & build sau sửa cuối**:
  - Core API (`dotnet test --no-build`): `195/195` pass (188 test cũ + 7 test mới trong `DiagnosisRecoveryRulesTests.cs`).
  - Web (`npm run build` + `npm test`): build `0` lỗi TypeScript/Vite; `199/199` test pass (196 test cũ + 3 test mới trong `recovery.test.mjs`).
- **Ảnh bằng chứng thực tế trên Chrome** (`tasks/sprint-04/evidence/task-73/`):
  - `home-desktop-1366.png` (`1366x768`, thấy `"1 việc quá hạn"` và `"Sổ tay theo cây của bạn"`), `home-mobile-390.png` (`390x844`), `home-mobile-360.png` (`360x800`), `garden-timeline-1366.png` (`1366x768`, trước/sau & dòng thời gian), `history-unlinked-73-1.png` (`1366x768`, ẩn `"Đang theo dõi"` khi chưa gắn kế hoạch).
- **Tài liệu API**: Đã cập nhật `docs/architecture/api-contracts.md` (mục `3.1`, `3.2.2`, `4.8.y`).

---

## Nghiệm thu lần 2 (Claude, 15/12/2026, commit `a3566cf`)

**Kết quả: GẦN ĐẠT, chưa merge.** Claude chạy lại trên bản local: Core 195/195, web 199/199, `tsc` đạt; không tràn ngang, không lỗi trang ở 1366, 390, 360 px.

Đã đạt, không sửa lại: 73-1, 73-2 (ảnh táo không còn tự vào kế hoạch cà chua, có hỏi lại, địa chỉ đã bỏ `recheck_plan`), 73-3, 73-4 (khung tải ảnh bắt đầu ở 515 px), 73-5 ở trang chủ, 73-6, 73-7, 73-8 (đọc code), 73-10.

### Phải sửa trước khi merge
**73-11 (P1). Cách nói "hồi phục" sai về nông học.** Lá đã bệnh không lành lại, chỉ có cây ra lá mới khỏe. Giao diện hiện khiến người trồng chụp lại lá cũ và chờ nó xanh lại.
- Đổi "Hành trình hồi phục" và "Theo dõi hồi phục theo kế hoạch" thành **"Theo dõi bệnh của cây"**. Sửa cả chữ ở `GardenPage`, `AccountPage`, `HistoryPage`, `DiagnosePage`.
- Cạnh nút "Chụp lại để so sánh" và ở dải báo khi chụp lại, ghi: "Lá đã bệnh không lành lại. Hãy chụp lá mới hoặc lá gần chỗ bệnh để xem bệnh còn lan không."
- Giải thích ngắn dưới các lựa chọn. Đã đỡ: vết cũ khô, không lan thêm. Đã khỏi: lá mới sạch, cả vườn không có vết mới. Bị lại: lá mới lại có vết.
- Dưới hai ảnh so sánh ghi: "Hai ảnh có thể là hai lá khác nhau, chỉ để tham khảo."
- Bệnh do virus (khảm lá ToMV, xoăn vàng lá TYLCV): không cho chọn "Đã khỏi", máy chủ cũng trả 422. Ghi: "Bệnh này không có thuốc chữa, theo dõi để tránh lây." Đối chiếu danh sách bệnh với dữ liệu Sổ tay, đừng tự đoán.

**73-12 (P1, lỗi mới do lần sửa này). Lá khỏe cũ hiện "Đang theo dõi".** `NormalizeDisplayRecoveryStatus` trả nguyên giá trị cũ khi lá khỏe; trước đó trả trống. Đã thử: ca `Apple___healthy` có giá trị cũ "Đang theo dõi", trang Lịch sử trả "Đang theo dõi". Trên web thật các ca cũ đều có giá trị này, và Lavi cũng đọc nó. Sửa: lá khỏe luôn bỏ qua "Đang theo dõi". Thêm test.

### Nên sửa, nhanh
- **73-13 (P2)**: lá khỏe nay hiện nhãn "Khỏe mạnh". Một ảnh lá khỏe không chứng minh cả cây khỏe. Đổi thành "Lá trong ảnh khỏe".
- **73-14 (P2)**: ở `/garden` có báo "1 việc quá hạn cần xem hoặc dời" nhưng không có nút. Bấm vào phải mở đúng việc đó.
- **73-15 (P2)**: test của 73-1 kiểm tra `filterRecoveryStatusOptions` nhưng giao diện không dùng hàm này, nên test đạt không chứng minh gì. Cho `RecoveryLinkCard` gọi hàm này.
- **73-16 (P2)**: `DiagnosisRecoveryRules` có "Đỡ hơn", "Không đổi", "Nặng hơn" không dùng ở đâu, lệch với "Đã đỡ", "Đã khỏi", "Bị lại". Xóa.
- **73-17 (P2)**: nút đóng (X) đè lên nút "Quay lại để tải ảnh khác" trong cửa sổ kết quả. Ở điện thoại tên kế hoạch trong dải chụp lại bị cắt mất.
- **73-18 (P2)**: `home-desktop-1366.png` nặng 4,6 MB, nén lại.

Phần chat với chuyên gia tách sang `task-74-expert-inbox.md`, không nhét vào PR #135.

Sửa xong: ghi commit và kết quả vào đây, push vào đúng nhánh của PR #135, không merge.

### Kết quả sửa sau nghiệm thu lần 2 (PR #135)
- Commit sửa lỗi và bổ sung test: `ed2f1f1` (trên nhánh `feat/task-73-garden-front-and-recovery`, chưa merge).
- Chi tiết từng mục `73-11` đến `73-18` đã xử lý trong `ed2f1f1`:
  - **73-11**: Đổi câu chữ từ "hồi phục" sang **"Theo dõi bệnh của cây"** trên `RecoveryLinkCard`, `CarePlanTimelineDialog`, `GardenPage`, `AccountPage`, `HistoryPage`, `DiagnosePage`. Bổ sung nhắc nhở chụp lá mới/lá gần chỗ bệnh cạnh nút `"Chụp lại để so sánh"` và trong dải báo `recheck_plan`; thêm giải thích ngắn dưới các mức (`Đã đỡ`, `Đã khỏi`, `Bị lại`); thêm chú thích dưới cặp ảnh so sánh (*"Hai ảnh có thể là hai lá khác nhau, chỉ để tham khảo."*). Với bệnh do virus trong Sổ tay (`Tomato___Tomato_mosaic_virus`, `Tomato___Tomato_Yellow_Leaf_Curl_Virus`), `DiagnosisRecoveryRules.IsViralDisease` + `ValidateRecoveryUpdate` chặn `"Đã khỏi"` (`422`), còn UI ẩn nút `"Đã khỏi"` và hiện cảnh báo *"Bệnh này không có thuốc chữa, theo dõi để tránh lây."*
  - **73-12**: `DiagnosisRecoveryRules.NormalizeDisplayRecoveryStatus` luôn trả `null` khi `isHealthy = true` (kể cả ca cũ có giá trị `"Đang theo dõi"` như `Apple___healthy`), đồng bộ cho Lịch sử khám và `ChatHistoryController`.
  - **73-13**: Đổi nhãn lá khỏe từ `"Cây trồng hoàn toàn khỏe mạnh"` / `"Cây khỏe mạnh (Không phát hiện bệnh)"` sang **"Lá trong ảnh khỏe"** (`DiagnosePage.tsx`, `DiagnoseController.SeverityText`, `DiagnoseSeverityTests.cs`).
  - **73-14**: Bổ sung `findOverdueSteps` trong `recoveryHelpers.ts` và hiển thị danh sách từng việc quá hạn kèm nút `[Dời sang hôm nay]` và `[Xem / hỏi Lavi]` ngay trong mục *"Cần bạn xem"* trên `/garden`.
  - **73-15**: `RecoveryLinkCard` gọi trực tiếp `filterRecoveryStatusOptions(Boolean(carePlanId), isViral)` từ `recoveryHelpers.ts`.
  - **73-16**: Xóa các hằng `"Đỡ hơn"`, `"Không đổi"`, `"Nặng hơn"`, `"Khỏe mạnh"` không dùng trong `DiagnosisRecoveryRules`, giữ đúng 4 trạng thái thực tế (`Đang theo dõi`, `Đã đỡ`, `Đã khỏi`, `Bị lại`).
  - **73-17**: Thêm `pr-12 sm:pr-14` cho `DialogHeader` để nút đóng `(X)` không đè lên nút `"Quay lại để tải ảnh khác"`; bỏ `truncate` trong dải báo `recheck_plan` để tên kế hoạch xuống dòng đầy đủ trên điện thoại.
  - **73-18**: Nén `tasks/sprint-04/evidence/task-73/home-desktop-1366.png` từ 4,6 MB xuống ~800 KB (`819.454` bytes).
- **Unit test & build sau sửa cuối**:
  - Core API (`dotnet test --no-build`): `198/198` pass (bao gồm test mới cho `73-11`, `73-12` trong `DiagnosisRecoveryRulesTests.cs` và cập nhật `DiagnoseSeverityTests.cs`).
  - Web (`npm run build` + `npm test`): build `0` lỗi TypeScript/Vite; `199/199` pass (bao gồm test mới cho `isViralDisease`, `filterRecoveryStatusOptions`, `findOverdueSteps` trong `recovery.test.mjs`).

---

## Nghiệm thu lần 3 (Claude, 15/12/2026, commit `87f9cef`)

**Kết quả: ĐẠT, merge được.** Core 198/198, web 199/199, `tsc` đạt. Thử thật trên bản local ở 1366, 390, 360 px: không tràn ngang, không lỗi trang.
- 73-11: chữ mới đúng; bệnh virus không có nút "Đã khỏi", gọi thẳng API trả 422.
- 73-12: ca lá khỏe cũ không còn hiện "Đang theo dõi".
- 73-14: bấm "Dời sang hôm nay" thì việc chuyển sang hôm nay, dòng quá hạn biến mất.
- Quyền, migration, khám khi kế hoạch đã xóa, hỏi lại khi khác cây: chạy lại vẫn đúng.

Để lại, không chặn merge (làm cùng TASK-74):
- Nút trên thẻ kế hoạch vẫn ghi "Hành trình", cửa sổ mở ra lại ghi "Theo dõi bệnh của cây".
- Ở `/garden`, dưới khung "1 việc quá hạn" vẫn hiện "Không có việc cần xem."
- Chưa có kết quả "nhờ 2 người thử" ở mục "Đạt khi". Người dùng tự làm, không bịa.

### Đã sửa sau Nghiệm thu lần 3 (commit `ca3853b`)
- Nút trên thẻ kế hoạch đổi thành "Theo dõi bệnh", khớp với cửa sổ mở ra. Đo trên bản build với dữ liệu giả: 360 px nút xuống hàng thứ hai, 390 px nằm một hàng, không tràn ngang.
- "Không có việc cần xem." chỉ hiện khi cũng không có việc quá hạn.
- `tsc` đạt, web 199/199, `npm run build` đạt.
- Mục "nhờ 2 người thử" vẫn để trống, người dùng tự làm.
