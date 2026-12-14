# loi-code/05: nút "Nhờ chuyên gia thẩm định" trên trang kết quả (local Docker, 14/12/2026)

Ảnh thử: Tomato leaf late blight (ra kết quả chưa chắc chắn), tài khoản nongdan59.

- 390px: bấm nút, nhập mô tả, bấm đúp "Gửi cho chuyên gia": 1 yêu cầu; hàng chờ của admin 0 → 1 ca; mô tả nối 1 lần; nút đổi thành "Đã gửi cho chuyên gia" và bị khóa.
- 1366px: như trên (1 yêu cầu, 0 → 1 ca, mô tả 1 lần, nút khóa).
- Gọi lại API cùng mô tả: 200, already_sent=true, mô tả vẫn chỉ nối 1 lần.
- Tài khoản khác gửi ca không phải của mình: 403.
- Admin mở "Ca chuyên gia" (/admin/escalations): thấy 2 ca vừa gửi kèm mô tả (ảnh 05-admin-hang-cho-1366.png).
- Khách: bấm nút thì hộp thoại giải thích ảnh chưa được lưu, mời đăng nhập rồi khám lại (ảnh 05-khach-390.png).

Kết quả: ĐẠT
