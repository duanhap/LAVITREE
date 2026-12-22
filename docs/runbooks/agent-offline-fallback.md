# Runbook: `AgentHighOfflineFallback` (critical)

**Triệu chứng:** hơn 20% câu trả lời trong 15 phút là **phác đồ dự phòng ngoại tuyến** (offline router), không qua Gemini. Nông dân nhận nội dung IPM chung, kém cá nhân hoá.

## 1. Kiểm tra
1. Tab **Giám sát**: thẻ **Trả lời được** (dòng "lượt dùng câu soạn sẵn"), phần offline trên biểu đồ **Traffic**, bảng **Lỗi theo mã**.
2. Bấm bucket bắt đầu tăng offline → danh sách trace đã lọc khung giờ, chọn bộ lọc **Offline**.
3. Waterfall: pha `Guardrail_circuit_breaker_resilience` (status `DIVERTED_TO_OFFLINE_CACHE`). Mã lỗi của trace cho biết lý do:
   - `CIRCUIT_OPEN_OR_UNAVAILABLE`: circuit đang mở sau nhiều lỗi liên tiếp, hoặc thiếu khoá Gemini.
   - `GEMINI_HTTP_429`: hết lượt gọi. `GEMINI_HTTP_503`: Gemini quá tải. `GEMINI_TIMEOUT`: chờ quá lâu.
   - `GEMINI_UPSTREAM_ERROR`: lỗi không có mã (mất kết nối), hoặc trace cũ trước 22/12/2026.
   - `MCP_<TOOL>_FAILED`: tool lỗi nên agent hạ cấp.

## 2. Nguyên nhân hay gặp trong dự án này
- **Gemini 429 / hết quota** (gói free giới hạn request/phút và /ngày) → circuit mở.
- `GEMINI_API_KEY` hết hạn hoặc bị thu hồi; `GEMINI_MODEL` bị ngừng.
- Core API chậm/không phản hồi làm tool lỗi.

## 3. Cách khôi phục
- 429 / quota: giảm tải (chờ), circuit sẽ thử lại và tự đóng. Quota ngày hết → **báo chủ dự án** xem hạn mức / thanh toán.
- Từ 22/12/2026 Lavi gọi `GEMINI_FALLBACK_MODEL` trước khi rơi về câu soạn sẵn. Trace ghi tên model dự phòng ở `model_name`. Còn cảnh báo này nghĩa là cả hai model đều hỏng.
- Khoá hoặc model sai: **báo chủ dự án** cập nhật biến môi trường (không tự sửa `.env` thật).
- Nếu vừa bật stream thật và lỗi tăng theo: tắt `AGENT_REAL_STREAMING` (về `false`) để quay lui đường cũ, rồi khởi động lại agent (cần quyền → **báo chủ dự án**).
- Response cache bật (`AGENT_RESPONSE_CACHE_ENABLED=true`) giúp câu hỏi kiến thức lặp lại vẫn trả lời được khi Gemini gặp sự cố.
