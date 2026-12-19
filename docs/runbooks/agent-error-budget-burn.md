# Runbook: `AgentErrorBudgetFastBurn` (critical)

**Triệu chứng:** ngân sách lỗi của SLO (mặc định 98% request "tốt" trong 7 ngày) đang bị đốt **nhanh**:
`burn_rate_1h > 14.4` **và** `burn_rate_6h > 6` (Day 25, burn-rate nhiều cửa sổ). Giữ tốc độ này thì ngân sách cả cửa sổ cạn trong vài giờ.

Request "tốt" = không lỗi (`status != error`, không `error_code`) **và** chữ đầu tiên hiện trong `AGENT_SLO_FIRST_TEXT_MS`. PHI-blocked không bị tính là xấu; offline có `error_code` bị tính là xấu.

## 1. Kiểm tra
1. Thẻ **SLO / error budget**: còn bao nhiêu % ngân sách, burn rate 1h/6h. Nếu có ghi chú `window_truncated`, kho trace chưa phủ đủ 7 ngày nên số liệu chỉ mang tính tham khảo.
2. Xác định request xấu đến từ **lỗi** hay **chậm**: so biểu đồ **Traffic** (phần lỗi/offline) với **Latency** (P95 vượt đường SLO).
3. Đi sâu theo runbook tương ứng: [agent-high-error-rate.md](agent-high-error-rate.md), [agent-offline-fallback.md](agent-offline-fallback.md) hoặc [agent-high-latency.md](agent-high-latency.md).

## 2. Nguyên nhân hay gặp trong dự án này
- Gemini 429 kéo dài (offline + lỗi), Core chậm, RAG reindex, cache tắt (xem các runbook trên).
- Prompt version mới làm tăng độ trễ vượt ngưỡng ở diện rộng.

## 3. Cách khôi phục
- Xử lý nguyên nhân gốc theo runbook con. Ưu tiên thao tác quay lui nhanh: `ACTIVE_PROMPT_VERSION` về bản trước, `AGENT_REAL_STREAMING=false` nếu vừa bật.
- Ngân sách đã âm: tạm dừng thay đổi rủi ro (đổi prompt, bật tính năng mới) tới khi SLI hồi lại; **báo chủ dự án**.
- Cảnh báo tự tắt khi burn rate 1h về dưới 14.4 hoặc 6h về dưới 6.
