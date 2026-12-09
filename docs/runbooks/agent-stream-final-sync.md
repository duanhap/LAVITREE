# Runbook: `AgentStreamFinalSyncHigh` (info)

**Triệu chứng:** khi stream thật đang bật (`AGENT_REAL_STREAMING=true`, TASK-41), hơn 50% câu trả lời trong 1 giờ có `stream_final_mismatch = 1`: nội dung đã stream khác bản cuối sau guardrail, nên giao diện thay chữ người dùng đang đọc.

## 1. Kiểm tra
1. Thẻ **Đồng bộ stream** (tỷ lệ khớp) trên tab Giám sát; khoảng 1h / 6h.
2. Mở vài trace trong khung giờ đó, xem `stream_final_mismatch` và các bước guardrail trong waterfall (guardrail nào sửa câu trả lời).

## 2. Nguyên nhân hay gặp trong dự án này
- Guardrail PHI / thuốc cấm sửa nội dung sau khi đã stream (đúng thiết kế, nhưng tỷ lệ cao là dấu hiệu prompt sinh nhiều nội dung bị chặn).
- Prompt version mới gợi ý thuốc hoá học nhiều hơn.

## 3. Cách khôi phục
- Quay `ACTIVE_PROMPT_VERSION` về bản trước nếu tăng sau khi đổi prompt.
- Tắt `AGENT_REAL_STREAMING` (về `false`) để dùng lại đường replay an toàn; cần quyền cấu hình → **báo chủ dự án**.
