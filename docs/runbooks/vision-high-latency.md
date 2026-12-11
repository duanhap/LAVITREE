# Runbook: `VisionHighLatencyP95` (warning)

**Triệu chứng:** P95 tổng thời gian chẩn đoán (Core đo từ lúc nhận ảnh đến lúc trả kết quả) trong 30 phút vượt `VISION_SLO_LATENCY_MS` (mặc định 5000 ms). Một phần nông dân chờ kết quả quá 5 s. Chỉ xét khi có ≥ 10 request.

## 1. Kiểm tra
1. Biểu đồ **Độ trễ**: đường **P95 tổng thời gian** và **P95 model** so với đường SLO nét đứt.
   - Cả hai cùng tăng → chậm nằm trong ai-service (model / CPU).
   - P95 model bình thường, P95 tổng tăng → chậm nằm ở Core: tải ảnh, xóa metadata, upload MinIO, truy vấn DB, hoặc mạng Core → ai-service.
2. KPI **% khách**: khách không upload MinIO, nên nếu chậm chỉ ở người đã đăng nhập thì nghi MinIO.
3. Kích thước ảnh: ảnh điện thoại 8–10 MB làm upload và Grad-CAM chậm hơn.

## 2. Nguyên nhân hay gặp trong dự án này
- CPU EC2 quá tải (không có GPU; Grad-CAM cần backward pass), nhiều nông dân gửi cùng lúc, `PlantPredictor` khóa từng request.
- MinIO hoặc Postgres chậm.
- Model mới lớn hơn (`model_version` đổi gần thời điểm `since`).

## 3. Cách khôi phục
- Tải tăng đột biến: chờ qua cao điểm; nếu kéo dài → **báo chủ dự án** cân nhắc nâng cấp máy chủ.
- Model mới chậm: **báo chủ dự án** quay về phiên bản model trước.
- MinIO / DB chậm: **báo chủ dự án** kiểm tra hạ tầng.
