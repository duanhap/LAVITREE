# Runbook: `VisionOodSpike` (warning)

**Triệu chứng:** hơn 30% ảnh nông dân gửi trong 30 phút bị từ chối vì không nhận ra lá cây (OOD). Nông dân thấy thông báo "Ảnh nằm ngoài phạm vi 38 lớp cây trồng". Chỉ xét khi có ≥ 10 request.

## 1. Kiểm tra
1. Tab **Nhận diện ảnh**: KPI **% OOD** và **% ảnh ít lá** (vegetation < 0,05). Ảnh ít lá tăng cùng lúc → người dùng chụp sai cách (xa, tối, không có lá).
2. Biểu đồ **Kết quả theo thời gian**: OOD tăng từ khi nào; có trùng lúc phát hành bản app/web mới, đổi `model_version` hay đổi ngưỡng OOD (thẻ trạng thái dịch vụ) không.
3. Thẻ trạng thái: **Ngưỡng OOD** đang dùng. Bình thường là **0,34** (bộ phân loại lá, học lại ở TASK-58). Nếu thấy **−2,50** thì dịch vụ đang chạy dự phòng bằng Energy Score: gọi `GET /health` xem `ood_method`, rồi tìm dòng ERROR "bộ phân loại lá" trong log.

## 2. Nguyên nhân hay gặp trong dự án này
- Ảnh chụp thiếu sáng, chụp ban đêm, chụp cả cây từ xa thay vì cận lá.
- Cây mới chưa có trong 38 lớp (ví dụ lúa, sầu riêng) được nông dân thử.
- Đổi `best_plant_model.pt` mà không học lại `leaf_gate.json`: dịch vụ tự quay về Energy Score, với model TASK-58 cách này gần như không chặn gì (1% ảnh không phải lá).
- Đặt nhầm `OOD_METHOD=energy` hoặc sai `OOD_ENERGY_THRESHOLD`.
- Lá cắt rời chụp trên nền trắng hoặc đen: hay bị từ chối nhầm.
- Bản app mới nén ảnh quá mạnh / cắt sai khung.

## 3. Cách khôi phục
- Lỗi cách chụp: cập nhật hướng dẫn chụp trong app (mẹo khung ngắm 15–20 cm), không cần đổi hệ thống.
- Cây ngoài phạm vi: ghi nhận nhu cầu cho đợt huấn luyện lại (ngoài phạm vi TASK-44).
- Ngưỡng sai: **báo chủ dự án** bỏ `OOD_METHOD=energy`, hoặc học lại `leaf_gate.json` theo `docs/evidence/task-58/README.md`, mục 5 và 7. Không tự đổi ngưỡng trên production.
