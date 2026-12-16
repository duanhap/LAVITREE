# TASK-76: Trang chi tiết kế hoạch tự sửa được, gộp lịch tuần, thẻ thuốc gọn

* **Trạng thái**: `[x]` Đã làm xong và tự kiểm tra (16/12/2026). Chưa push, chưa mở PR.
* **Nhánh**: `feat/task-76-plan-detail`, dựng từ `main` (`09dfe6d`, đã có TASK-75).
* **Phạm vi**: chỉ sửa web. Không đổi API, không có migration.

## Vì sao
1. Nút "Mở kế hoạch" mở khung chat, giống hệt nút "Hỏi Lavi". Lavi chỉ hỗ trợ lập lịch; người dùng phải tự xem và sửa được kế hoạch của mình.
2. Nút mắt nằm ở mục Kế hoạch nhưng lịch nằm ở mục khác, nên bấm xong không thấy gì đổi.
3. Thẻ thuốc gợi ý in cả đoạn mô tả dài.

## Đã làm
1. Trang `/garden/plans/:id`: xem các bước (cần làm, chưa có ngày, đã xong); thêm, sửa, xóa, đánh dấu xong, bỏ qua từng bước; sửa thông tin; gợi ý lịch; theo dõi bệnh; lịch sử và hoàn tác; xóa kế hoạch. "Hỏi Lavi" là nút riêng.
2. Gộp "Lịch tuần" vào mục "Lịch & kế hoạch": lịch ở trên, danh sách ở dưới, chung bộ lọc địa điểm. `/garden/calendar` tự chuyển sang `/garden/plans`.
3. Thẻ thuốc: ảnh, tên, hoạt chất, giá (giá 0 thì ẩn), số ngày cách ly; bấm vào mở trang chi tiết. Ở trang khám thì mở thẻ mới để không mất kết quả. Luật lọc theo ngày hái giữ nguyên.
4. Tạo kế hoạch xong thì mở luôn trang chi tiết.
5. Sửa lỗi có sẵn: xóa trắng ghi chú của kế hoạch trước đây không lưu được.

## Kiểm tra
- `npm test` 213/213 (thêm 4 bài), kiểm tra kiểu và build đạt.
- Bấm thử trên bản chạy ở máy (1366x768, 820x1100, 390x844, 360x800): không tràn ngang, không lỗi trang.
- Đặt bước phun sát ngày hái bị chặn; kế hoạch bị sửa ở nơi khác thì báo và giữ phần đang nhập; link kế hoạch đã xóa báo không tìm thấy.
- Chưa thử: bấm "Áp dụng" trong hộp "Gợi ý lịch phun, bón". Dữ liệu ở máy chưa có liều được duyệt nên hộp báo không xếp được; phần xem trước chạy đúng.
