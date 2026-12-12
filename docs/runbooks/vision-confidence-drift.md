# Runbook: `VisionConfidenceDrift` (warning)

**Triệu chứng:** confidence trung vị 7 ngày qua thấp hơn trung bình 4 tuần trước hơn 0,10 (cần ≥ 50 lượt có dự đoán trong 7 ngày). Nhiều nông dân nhận kết quả "chưa chắc chắn" hơn; model có thể đang kém đi với ảnh thực tế (data drift, Day 24 §3.4).

## 1. Kiểm tra
1. Tab **Nhận diện ảnh**, khoảng **30 ngày**: biểu đồ **Confidence trung vị theo thời gian** so với vùng baseline 4 tuần; điểm giảm bắt đầu từ ngày nào.
2. **Phân bố lớp dự đoán**: lớp nào tăng/giảm mạnh (tô nổi). Điểm `class_shift_score` (Jensen–Shannon, 0..1) cao → cơ cấu bệnh nông dân gửi đã đổi.
3. **Phân bố confidence**: dồn về dưới vạch 0,70 hay chỉ dịch nhẹ.
4. **Độ chính xác theo chuyên gia**: drift có kéo theo độ chính xác giảm không (nếu đủ ca).
5. `model_version` trong KPI: drift trùng lúc đổi model → do model mới, không phải dữ liệu.

## 2. Nguyên nhân hay gặp trong dự án này
- **Đổi mùa vụ**: bệnh mới theo mùa (ví dụ gỉ sắt ngô mùa mưa) vốn ít ảnh huấn luyện.
- Cây / giống mới chưa có trong 38 lớp, model cố xếp vào lớp gần nhất với confidence thấp.
- Ảnh chụp thiếu sáng (mùa mưa, chiều tối), camera điện thoại khác tập PlantVillage.
- Model mới triển khai kém hơn bản trước.

## 3. Cách khôi phục
- Thu thập ảnh các lớp tăng mạnh, nhờ chuyên gia gán nhãn Đúng/Sai trong mục **Ca chuyên gia** để có dữ liệu huấn luyện lại (huấn luyện lại ngoài phạm vi TASK-44).
- Model mới kém: **báo chủ dự án** quay về `MODEL_VERSION` trước.
- Không hạ ngưỡng bất định 0,70 để "giấu" drift.
