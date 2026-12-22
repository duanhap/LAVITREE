# Runbook: `AgentHighErrorRate` (critical)

**Triệu chứng:** hơn 2% câu hỏi trong 15 phút có `status = error`. Nông dân nhận câu trả lời dự phòng hoặc lỗi thay vì tư vấn đầy đủ.

> Lưu ý: trong agent hiện tại, lỗi Gemini / tool đều rẽ sang chế độ offline và ghi kèm `error_code`, nên cảnh báo này thường đi cùng `AgentHighOfflineFallback`.

## 1. Kiểm tra
1. Tab **Giám sát**: bảng **Lỗi theo mã** cho biết mã nào chiếm nhiều nhất trong khoảng đang chọn.
   - `GEMINI_HTTP_<mã>` / `GEMINI_TIMEOUT` / `GEMINI_UPSTREAM_ERROR` → Gemini lỗi (429 hết lượt, 503 quá tải, chờ quá lâu, mất kết nối).
   - `CIRCUIT_OPEN_OR_UNAVAILABLE` → circuit breaker đang mở hoặc thiếu `GEMINI_API_KEY`.
   - `MCP_<TOOL>_FAILED` → tool đó lỗi (Core API, OpenWeather...). Đối chiếu cột "lỗi" ở biểu đồ **Độ trễ theo tool**.
   - `UNEXPECTED_ERROR` / `INTERNAL` → lỗi code, xem log agent-service.
2. Biểu đồ **Traffic**: phần đỏ/cam bắt đầu từ bucket nào; bấm vào bucket đó để mở danh sách trace đã lọc khung giờ, chọn bộ lọc **Lỗi**.
3. Mở waterfall vài trace: pha cuối `Guardrail_circuit_breaker_resilience` cho biết đã rẽ sang offline; pha `Tool_<tên>` ngay trước đó cho biết tool nào hỏng.

## 2. Nguyên nhân hay gặp trong dự án này
- Gemini 429 / hết quota, hoặc model bị Google ngừng (`GEMINI_MODEL` cũ).
- Core API không phản hồi → `MCP_QUERY_PESTICIDE_STORE_FAILED`, `MCP_LOOKUP_FARMER_HISTORY_FAILED`.
- Thiếu `OPENWEATHER_API_KEY` hoặc OpenWeather lỗi → `MCP_CHECK_WEATHER_RISK_FAILED`.
- Bản triển khai mới có lỗi code (`UNEXPECTED_ERROR`).

## 3. Cách khôi phục
- Lỗi đến sau khi đổi prompt / bản mới: quay `ACTIVE_PROMPT_VERSION` về bản trước (TASK-11); nếu do code, **báo chủ dự án** để rollback bản triển khai.
- Gemini 429: chờ quota; circuit breaker tự đóng lại sau thời gian hồi. Quota hết hẳn → **báo chủ dự án**.
- Tool / Core lỗi: kiểm tra Core API và DB; cần quyền hạ tầng → **báo chủ dự án**.
- Theo dõi lại 15 phút sau: tỷ lệ lỗi phải về dưới 2% và cảnh báo tự tắt (không cần bấm xác nhận).
