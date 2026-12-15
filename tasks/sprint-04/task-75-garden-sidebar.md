# TASK-75: "Vườn của tôi" có menu trái, chia thành 6 mục

* **Trạng thái**: `[x]` Đã làm xong và tự kiểm tra (16/12/2026). Chưa push, chưa mở PR.
* **Nhánh**: `feat/task-75-garden-sidebar`, dựng từ `main` (`dc01051`, đã có TASK-74).
* **Phạm vi**: chỉ sửa web. Không đổi API, không có migration.

## Vì sao
Trang `/garden` dồn mọi thứ vào một cột dài. Lịch sử khám và Chat chuyên gia là hai trang rời, vào rồi không có lối chuyển sang mục khác của vườn.

## Phải làm
| Mục | Địa chỉ | Nội dung |
|---|---|---|
| Hôm nay | `/garden` | Việc hôm nay (đánh dấu xong được), số thông báo cần xem, việc 7 ngày tới, dự báo mưa hôm nay |
| Lịch tuần | `/garden/calendar` | Lịch chung, lọc theo địa điểm |
| Kế hoạch | `/garden/plans` | Kế hoạch đang chạy, nút tạo mới |
| Lịch sử khám | `/history` (giữ nguyên) | Các lần khám lá |
| Thông báo | `/garden/alerts` | Chuyên gia trả lời, dời lịch vì mưa, việc quá hạn, đề xuất của Lavi |
| Chat chuyên gia | `/consultations` (giữ nguyên) | Trang chat của TASK-74 |

1. Máy tính (từ 1024 px): menu trái kiểu admin, thu nhỏ được và nhớ lựa chọn. Ở mục Chat, menu mặc định thu nhỏ.
2. Màn hẹp hơn: thanh tab ngang vuốt được; ẩn khi đang mở một đoạn chat trên điện thoại.
3. Số đỏ ở Thông báo và Chat chuyên gia. Xử lý xong thì số tự giảm.
4. Menu trên cùng vẫn sáng "Vườn của tôi" khi ở `/history` và `/consultations`.
5. Khách chưa đăng nhập vào `/garden/...` thấy lời mời đăng nhập, đăng nhập xong về đúng mục đó.
6. Thông báo gom từ dữ liệu đang có, nên chưa có "đánh dấu đã đọc" từng thông báo.

## Không làm
- Không đưa chat với Lavi vào menu này: trang Trợ lý đã có cột lịch sử chat riêng.
- Không tạo bảng thông báo mới trong cơ sở dữ liệu.

## Đạt khi
- Chuyển qua đủ 6 mục, nút Back quay lại đúng mục trước, link cũ vẫn chạy.
- Không tràn ngang ở 1366x768, 390x844, 360x800; ô nhập chat vẫn thấy trọn.
- `npm test`, `tsc`, build đạt.

---

## Kết quả (Claude, 16/12/2026)
- Làm đủ 6 mục theo bảng trên. Menu trái từ 1024 px, thanh tab ngang ở màn hẹp hơn.
- Nút "Tạo kế hoạch" mở hộp soạn ngay trong trang, dùng lại hộp của khung chat. Trước đây phải sang trang Trợ lý.
- Trong "Vườn của tôi" (đã đăng nhập) không hiện chân trang.
- Trên điện thoại, link trong đầu đoạn chat rút còn "Hồ sơ" để tên ca hiện dài hơn.
- Kiểm tra: web 209/209 (3 test mới), `tsc` và build đạt. Chạy thử trên bản local ở 1366x768, 820x1100, 390x844, 360x800: không tràn ngang, không lỗi trang, Back đúng mục trước, đánh dấu xong việc, tạo kế hoạch, dời việc quá hạn thì số đỏ giảm, menu nhớ trạng thái thu nhỏ, link `/history/<id>` cũ vẫn mở đúng ca, khách đăng nhập xong về đúng mục.
- Chưa thử với dữ liệu thật: thông báo "dời lịch vì mưa" và đề xuất của Lavi. Dữ liệu thử không có hai loại này; phần hiển thị dùng lại nguyên khối cũ.
- Thấy thêm, có từ trước, chưa sửa: thẻ ở Lịch sử khám hiện mã thô "Nhóm nghi vấn: TOMATO_LEAF_SPOT".
