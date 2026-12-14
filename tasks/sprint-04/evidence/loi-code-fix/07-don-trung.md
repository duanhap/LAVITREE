# loi-code/07: kiểm tra chống trùng đơn (local Docker, Core 127.0.0.1:5000)

Sản phẩm: Ridomil Gold 68WG (id 1)

- Gửi lần lượt 2 lần cùng khóa: 201 ord-2f8cc7c4 / 200 ord-2f8cc7c4; số đơn +1; kho -1
- Gửi cùng lúc 5 yêu cầu cùng khóa: mã trả về [200, 200, 200, 200, 201]; mã đơn khác nhau 1; số đơn +1; kho -1
- Người khác dùng lại khóa của người thứ nhất: 201, mã đơn ord-1b9d8581 (khác đơn của người 1: True); đơn của người 2 +1
- Không gửi khóa (client cũ): 2 lần tạo 2 đơn, như trước
- Khóa sai định dạng: 400

Kết quả: ĐẠT (True, True, True, True)

## Trên web (local Docker, tài khoản nongdan59)

- 1366px, bấm đúp: 1 yêu cầu gửi đi, khóa chống trùng giống nhau: True; số đơn +1
- 390px, mạng rớt rồi bấm lại: 2 yêu cầu gửi đi, khóa chống trùng giống nhau: True; số đơn +1

Kết quả trên web: ĐẠT
