# Runbook: `VisionHighErrorRate` (critical)

**Triệu chứng:** hơn 5% lượt chẩn đoán ảnh trong 30 phút bị lỗi phía hệ thống (`AI_UNAVAILABLE`, `STORAGE_ERROR`, `INTERNAL_ERROR`), nông dân không nhận được kết quả. Chỉ xét khi có ≥ 10 request. Ảnh sai định dạng (`INVALID_IMAGE`) **không** tính ở đây.

## 1. Kiểm tra
1. Tab **Nhận diện ảnh**, khoảng **6h**: biểu đồ **Kết quả theo thời gian**, cột lỗi; KPI **% lỗi**.
2. Phân loại lỗi theo outcome:
   - `AI_UNAVAILABLE` cao → xem thêm runbook [vision-service-down.md](vision-service-down.md).
   - `STORAGE_ERROR` cao → MinIO (lưu ảnh nông dân đã đăng nhập) có vấn đề.
   - `INTERNAL_ERROR` với `ErrorCode = DB_SAVE_FAILED` → Postgres không lưu được `DiagnosisRecord`.
3. Lỗi chỉ ở nông dân đã đăng nhập (KPI **% khách** cao bất thường trong lượt thành công) → thường là MinIO hoặc DB, vì khách không lưu ảnh.

## 2. Nguyên nhân hay gặp trong dự án này
- MinIO đầy ổ / container dừng / sai khóa `MINIO_ACCESS_KEY`.
- Postgres (Supabase) hết kết nối hoặc chậm.
- ai-service trả 500 khi gặp ảnh lạ (xem log ai-service theo thời điểm).

## 3. Cách khôi phục
- MinIO / Postgres / ai-service cần quyền hạ tầng → **báo chủ dự án**, gửi kèm mốc `since` và loại lỗi chiếm đa số.
- Sau khi sửa: theo dõi tỷ lệ lỗi về dưới 5% trong 30 phút; cảnh báo tự tắt.
