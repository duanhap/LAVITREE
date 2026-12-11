# Runbook: `VisionServiceDown` (critical)

**Triệu chứng:** nông dân gửi ảnh nhưng không nhận được kết quả (Core trả 502). Cảnh báo bật khi `GET /health` của ai-service không trả lời trong 3 s, model chưa nạp, **hoặc** có ≥ 3 lượt `AI_UNAVAILABLE` trong 10 phút. Quy tắc này không cần đủ 10 request.

## 1. Kiểm tra
1. `/admin/traces?service=vision`, khoảng **1h**: thẻ **Trạng thái dịch vụ** (model đã nạp xanh/đỏ, `model_version`, ngưỡng OOD).
2. Biểu đồ **Kết quả theo thời gian**: cột lỗi (đỏ) bắt đầu từ bucket nào; so với mốc `since` của cảnh báo.
3. KPI **% lỗi**: lỗi chỉ ở `AI_UNAVAILABLE` hay cả `STORAGE_ERROR` / `INTERNAL_ERROR` (nếu cả hai thì có thể là sự cố chung của máy chủ, không riêng ai-service).
4. Log Core: lọc `ErrorCode` trong `VisionInferenceLogs` của cửa sổ: `AI_TIMEOUT` (chậm quá 30 s), `AI_CONNECTION_FAILED` (container không chạy / sai `AI_SERVICE_URL`), `AI_HTTP_500` (model lỗi khi suy luận).

## 2. Nguyên nhân hay gặp trong dự án này
- Container `ai-service` dừng hoặc khởi động lại liên tục (thiếu RAM khi nạp PyTorch trên EC2 nhỏ).
- Model chưa nạp: thiếu file `models/best_plant_model.pt` hoặc `class_indices.json` sau khi build image.
- CPU EC2 quá tải (nhiều ảnh cùng lúc + Grad-CAM) làm request vượt timeout 30 s → `AI_TIMEOUT`.
- Sai `AI_SERVICE_URL` / `AiService__BaseUrl` sau khi đổi docker-compose.

## 3. Cách khôi phục
- Container dừng / thiếu RAM / sai cấu hình: cần quyền máy chủ → **báo chủ dự án** khởi động lại `ai-service` và xem log container.
- Thiếu file model: **báo chủ dự án** build lại image có file model.
- Theo dõi tab đến khi `/health` xanh và cột lỗi về 0 trong 2–3 bucket liên tiếp. Cảnh báo tự tắt khi điều kiện hết.
