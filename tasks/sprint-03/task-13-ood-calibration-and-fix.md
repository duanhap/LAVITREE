# TASK-13: Hiệu chỉnh ngưỡng OOD và sửa lỗi bộ lọc để lọt ảnh không phải lá

* **Sprint**: Sprint 3 (chuyển từ Sprint 1, mục 6 của phiếu TASK-01)
* **Phân hệ**: backend/ai-service
* **Trạng thái**: `[/] ACTIVE`
* **Độ ưu tiên**: P0. Đang chặn việc đóng TASK-10 (Android).
* **Nhánh Git**: `feat/task-13-ood-calibration`
* **Gộp**: phiếu "Đánh giá định lượng bộ lọc OOD" của Sprint 4 (`tasks/sprint-04/task-42-ood-filter-benchmark.md`). Phiếu đó chỉ đo, không sửa; phiếu này làm cả hai.
* **Tài liệu cho báo cáo**: `docs/evidence/task-13/`

---

## 1. BỐI CẢNH

1. **Lỗi thật:** E2E TASK-35 chụp một căn phòng trong nhà, app trả "Cháy lá sớm" với độ tin cậy 93,4% (`tasks/sprint-03/evidence/task-35/02c-camera-phong-khong-bi-chan-ood.jpg`).
2. **Ngưỡng hiện tại không có căn cứ đủ mạnh:** `OOD_ENERGY_THRESHOLD = -2.5` được chọn ngày 29/10/2026 từ **2 ảnh**: `leaf.jpg` (−0,55) và `hand.jpg` (−4,40).
3. **"Bộ lọc 2 tầng" thực ra chỉ chặn bằng 1 tầng:** trong `OODFilter.evaluate`, `is_ood` chỉ phụ thuộc Energy Score. `vegetation_ratio` (HSV + ExG) chỉ đổi câu cảnh báo, không từ chối ảnh. Báo cáo không được viết là "hai tầng cùng lọc" nếu chưa sửa.
4. **Tập test cũ không độc lập:** code train (`stage1.md`) gọi `random_split` **không đặt seed**, còn code đánh giá (`plan/02_*`) chia lại bằng `seed=42`. PyTorch khởi tạo seed ngẫu nhiên khi không đặt, nên không dựng lại được cách chia gốc. Ảnh trong "tập test" 10.861 ảnh có thể đã được dùng để train (kỳ vọng khoảng 80%).

## 2. CÂU HỎI CẦN TRẢ LỜI
1. Ngưỡng `-2.5` chặn được bao nhiêu ảnh không phải lá, và từ chối nhầm bao nhiêu ảnh lá?
2. Ngưỡng chọn theo phân vị thứ 5 của ảnh lá có đạt mục tiêu không?
3. Việc lẫn ảnh train làm lệch ngưỡng bao nhiêu?
4. Nếu một ngưỡng Energy không đủ, cách nào đạt mà không phải train lại ResNet-18?

## 3. DỮ LIỆU

| Tập | Vai trò | Nguồn | Trạng thái |
|---|---|---|---|
| A | Chọn ngưỡng | Nửa của tập 20% chia bằng seed 42, PlantVillage `color` | Kaggle `abdallahalidev/plantvillage-dataset`, CC-BY-NC-SA-4.0 |
| B | Đo từ chối nhầm ảnh lá | Nửa còn lại, không trùng ảnh với A | như trên |
| C | Đo tỷ lệ chặn ảnh không phải lá | Ảnh phòng, bàn tay, đồ vật, đất, giấy… Chia **C-calib** và **C-test** | Đã có Caltech-101 và Indoor Scenes; chờ ảnh nhóm tự chụp |
| D | Đo từ chối nhầm lá chụp ngoài vườn | PlantDoc | Kaggle `nirmalsankalana/plantdoc-dataset`, CC0-1.0 |

- Không commit ảnh gốc. Chỉ commit script, bảng điểm tổng hợp, biểu đồ, nguồn và giấy phép.
- Kiểm tra trùng ảnh giữa A và B bằng MD5.

## 4. CÁC BƯỚC
- [x] **Pha 1 – Đo ảnh lá:** tính Energy, `vegetation_ratio`, confidence cho toàn bộ PlantVillage bằng đúng code ai-service.
- [x] **Pha 2 – Chọn ngưỡng:** τ = phân vị thứ 5 trên A, báo cáo trên B. So sánh với `-2.5`.
- [x] **Pha 3 – Đo ảnh hưởng của việc lẫn ảnh train:** train lại riêng tầng `fc` (phần duy nhất được train ở Stage 1) trên một cách chia đã biết, so phân bố Energy giữa ảnh đã thấy và chưa thấy. Model này chỉ để đo, không thay model production.
- [x] **Pha 4 – Đo ảnh ngoài miền:** AUROC, FPR@95%TPR và tỷ lệ chặn trên C-test; từ chối nhầm trên D.
- [x] **Pha 5 – Sửa:**
  - Nếu τ mới đạt tiêu chí: đổi mặc định và `.env.example`.
  - Nếu không đạt: so sánh trên C-calib các cách không cần train lại ResNet-18, chọn một, báo cáo trên C-test:
    1. cho `vegetation_ratio` tham gia từ chối;
    2. khoảng cách tới tâm lớp trên vector đặc trưng 512 chiều;
    3. bộ phân loại tuyến tính nhỏ "lá / không phải lá" trên vector đặc trưng.
  - Cập nhật test, `api-contracts.md`, `docs/runbooks/vision-ood-spike.md`.
- [ ] **Pha 6 – Kiểm lại thật:** ảnh căn phòng của TASK-35 phải bị chặn trên app.

## 5. TIÊU CHÍ NGHIỆM THU
- [x] Tập B: từ chối nhầm ảnh lá ≤ 5%.
- [x] C-test: chặn ≥ 80%, có số riêng cho ảnh phòng trong nhà.
- [x] Tập D: **báo cáo** tỷ lệ từ chối nhầm, kể cả khi xấu. Không được giấu.
- [x] Ngưỡng hoặc phương pháp chỉ chọn trên A và C-calib. Kết quả cuối báo trên B, C-test, D.
- [x] Có số của `-2.5` để so sánh trước và sau.
- [x] Chạy lại được bằng script, có ghi phiên bản model, seed, mã băm dữ liệu.
- [ ] Không đổi ngưỡng trên production khi chưa được chủ dự án duyệt.

## 6. NHẬT KÝ THỰC HIỆN
Xem `docs/evidence/task-13/README.md`.

**Kết quả Pha 1–4 (12/12/2026):** Energy không tách được lá ngoài vườn với ảnh không phải lá (AUROC 0,576), đổi ngưỡng không đủ. Đề xuất Pha 5: cách 3, bộ phân loại tuyến tính (chặn 99,3%; từ chối nhầm 0,8% lá phòng thí nghiệm, 11,5% lá ngoài vườn). Pha 5 đã làm: ai-service dùng bộ phân loại lá mặc định, pytest 45 qua, 2 skip có sẵn. Chưa deploy; Pha 6 chờ thử trên app.
