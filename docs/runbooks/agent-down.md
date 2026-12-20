# Runbook: `AgentDown` (critical)

**Triệu chứng:** nông dân mở chat nhưng Lavi không trả lời (Nginx trả 502). Trang admin tự dựng cảnh báo này khi `GET /api/v1/agent/observability/alerts` trả 5xx hoặc quá giờ, vì lúc Lavi chết thì Lavi không tự báo được.

## 1. Kiểm tra
1. Có vừa deploy không: xem lượt chạy **Deploy to AWS EC2** mới nhất trên GitHub. Bước deploy chờ Lavi sống, không lên được thì lượt chạy đỏ và in log cuối của `agent-service`.
2. Không vừa deploy: container có thể đã dừng vì hết RAM.

## 2. Nguyên nhân từng gặp
- 20/12/2026: PR #159 dùng cú pháp f-string chỉ chạy trên Python 3.12, máy chủ chạy 3.11. Nay bước build đã biên dịch thử toàn bộ mã (`compileall`).
- Nạp model embedding khi máy thiếu RAM.

## 3. Cách khôi phục
- Lỗi do bản mới: hoàn tác PR đó rồi deploy lại, **báo chủ dự án**.
- Container dừng hoặc thiếu RAM: cần quyền máy chủ, **báo chủ dự án**.
- Cảnh báo tự tắt trong khoảng 1 đến 2 phút sau khi Lavi trả lời lại.
