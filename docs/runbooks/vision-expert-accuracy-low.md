# Runbook: `VisionExpertAccuracyLow` (warning)

**Triệu chứng:** trong 30 ngày, chuyên gia kết luận model chỉ đúng dưới 70% (tính `đúng / (đúng + sai)`, bỏ ca "chưa kết luận được"), với ≥ 20 ca đã duyệt. Nông dân có thể đang nhận chẩn đoán và phác đồ sai.

## 1. Kiểm tra
1. Tab **Nhận diện ảnh**, khoảng **30 ngày**: thẻ **Độ chính xác theo chuyên gia** (n ca) và bảng **Độ chính xác theo lớp**: sai tập trung ở vài lớp hay rải đều.
2. **Bảng nhầm lẫn**: cặp (model đoán → chuyên gia kết luận) nhiều nhất. Bấm một cặp để mở **Ca chuyên gia** đã lọc đúng các ca đó, xem ảnh và Grad-CAM.
3. Lưu ý thiên lệch chọn mẫu: chỉ ca nông dân **yêu cầu chuyên gia** mới được duyệt, mà nông dân thường yêu cầu khi kết quả đáng ngờ, nên độ chính xác ở đây thường thấp hơn độ chính xác thật trên toàn bộ lượt dùng.

## 2. Nguyên nhân hay gặp trong dự án này
- Các lớp dễ nhầm đã biết (`confusion_group`, ví dụ đốm vòng và mốc sương cà chua).
- Đổi mùa vụ / bệnh mới (xem [vision-confidence-drift.md](vision-confidence-drift.md)).
- Ảnh chụp thiếu sáng, chụp mặt trên lá khi dấu hiệu ở mặt dưới.
- Chuyên gia dùng "Model sai" cho ca mà bệnh không có trong 38 lớp: khi đó nên chọn "Chưa kết luận được".

## 3. Cách khôi phục
- Bổ sung mẹo chụp cho các lớp hay nhầm (dữ liệu `capture_tip`), cần quyền sửa dữ liệu → **báo chủ dự án**.
- Gom các ca sai làm dữ liệu cho đợt huấn luyện lại (ngoài phạm vi TASK-44).
- Mẫu ít, thẻ báo "mẫu ít": chưa kết luận, chờ thêm ca.
