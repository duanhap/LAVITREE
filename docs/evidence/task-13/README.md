# TASK-13: Hiệu chỉnh và đánh giá bộ lọc ảnh ngoài miền (OOD)

Ngày đo: 12/12/2026. Mã nguồn: nhánh `feat/task-13-ood-calibration`, tách từ `main` `7cec1b8`.
Model: ResNet-18, 38 lớp, `best_plant_model.pt`, SHA-256 bắt đầu `3c3041bbeff0`. Chạy CPU, PyTorch 2.3.1.

## 1. Kết luận

1. **Energy Score không tách được ảnh lá ngoài vườn với ảnh không phải lá**, dù đặt ngưỡng nào (AUROC 0,576; đoán ngẫu nhiên là 0,5). Đổi ngưỡng không sửa được lỗi.
2. **Ngưỡng `-2,5` đang chạy chỉ chặn 33,2% ảnh không phải lá**, và từ chối nhầm 25,4% ảnh lá ngoài vườn.
3. **Bộ phân loại tuyến tính "lá / không phải lá"** trên vector đặc trưng 512 chiều của chính model hiện tại chặn **99,3%**, từ chối nhầm 0,8% lá phòng thí nghiệm và 11,5% lá ngoài vườn. Không phải train lại ResNet-18.
4. **Chặn được ảnh sai không làm chẩn đoán ngoài vườn đúng hơn.** Trên 212 ảnh PlantDoc có nhãn tương ứng, model chỉ đúng 19,8%. Đây là giới hạn của model, cần nêu riêng trong báo cáo.

## 2. Dữ liệu

| Tập | Số ảnh | Nguồn (Kaggle) | Giấy phép ghi trên Kaggle |
|---|---:|---|---|
| A: chọn ngưỡng | 5.420 | `abdallahalidev/plantvillage-dataset`, thư mục `color` | CC-BY-NC-SA-4.0 |
| B: kiểm tra lá phòng thí nghiệm | 5.440 | như trên | như trên |
| D-calib: lá ngoài vườn | 597 | `nirmalsankalana/plantdoc-dataset`, mẫu từ `train` | CC0-1.0 |
| D-test: lá ngoài vườn | 252 | như trên, toàn bộ `test` | CC0-1.0 |
| C-calib: không phải lá | 1.104 | `imbikramsaha/caltech-101`, `itsahmad/indoor-scenes-cvpr-2019` | CC0-1.0, DbCL-1.0 |
| C-test: không phải lá | 1.116 | như trên: 720 ảnh đồ vật, con vật, người; 396 ảnh phòng | như trên |
| Gần thực vật (hoa, bonsai, nhà kính) | 114 | như trên, báo cáo riêng | như trên |

Cách chia:
- PlantVillage: lấy 20% bằng `seed=42` như lần đánh giá cũ (10.861 ảnh), chia đôi theo từng lớp thành A và B. Bỏ ảnh trùng MD5 giữa A và B (1 ảnh).
- Ảnh không phải lá: lấy mẫu tối đa 15 ảnh/loại (Caltech-101) và 12 ảnh/loại (Indoor), `seed=13`. C-calib và C-test chia **theo loại**: loại đã dùng để học không xuất hiện khi kiểm tra.
- PlantDoc: bỏ khỏi D-calib các ảnh trùng MD5 với D-test.

## 3. Quy trình

1. Tính Energy Score, confidence, tỷ lệ màu lá và vector đặc trưng cho từng ảnh bằng đúng code của ai-service.
2. Kiểm tra tái lập: độ chính xác trên tập 20% là **97,19%**, khớp báo cáo cũ. Như vậy thứ tự ảnh, tiền xử lý và model đều đúng.
3. Chọn ngưỡng sao cho từ chối nhầm khoảng 5%. Với cách "A và D-calib", lấy ngưỡng thấp hơn trong hai ngưỡng.
4. Với phương pháp có học, dùng nửa A và nửa D-calib để học, nửa còn lại để chọn ngưỡng.
5. Chỉ báo cáo kết quả trên B, C-test và D-test.

## 4. Kết quả

### 4.1. Chọn ngưỡng Energy chỉ bằng ảnh lá phòng thí nghiệm (cách làm dự kiến ban đầu)

| Cách chọn | Ngưỡng | Từ chối nhầm B (khoảng tin cậy 95%) |
|---|---:|---|
| Đang chạy, chọn từ 2 ảnh | −2,50 | 0,64% (0,46–0,89) |
| Phân vị 1 của A | −2,16 | 0,99% (0,76–1,29) |
| Phân vị 5 của A | −0,43 | 5,07% (4,52–5,69) |

Khoảng tin cậy 95% (bootstrap) của ngưỡng phân vị 5: −0,58 đến −0,32.

![Hình 1](hinh_1_energy_anh_la.png)

Ngưỡng −0,43 trông đạt trên ảnh phòng thí nghiệm, nhưng **từ chối nhầm 63,1% ảnh lá ngoài vườn**, nên không dùng được.
Từ chối nhầm cũng không đều giữa các lớp: đốm lá Septoria cà chua 28,7%, đốm vòng cà chua 26,9% (`bang_tu_choi_nham_theo_lop.csv`).

### 4.2. Vì sao Energy không đủ

![Hình 2](hinh_2_energy_la_va_khong_phai_la.png)

Điểm của ảnh lá ngoài vườn nằm chồng lên điểm của phòng và đồ vật. Không có đường cắt nào tách được chúng.

### 4.3. So sánh phương pháp

Ngưỡng chọn bằng A và D-calib, trừ dòng đầu. Bảng đủ kèm khoảng tin cậy ở `bang_so_sanh_phuong_phap.csv`.

| Phương pháp | Chặn ảnh không phải lá | Riêng ảnh phòng | Từ chối nhầm B | Từ chối nhầm D-test | AUROC lá ngoài vườn |
|---|---:|---:|---:|---:|---:|
| Energy, −2,5 (đang chạy) | 33,2% | 39,1% | 0,6% | 25,4% | 0,576 |
| Energy, ngưỡng chọn lại | 6,1% | 10,1% | 0,0% | 3,6% | 0,576 |
| Softmax cao nhất | 6,5% | 2,0% | 0,3% | 8,3% | 0,505 |
| Tỷ lệ màu lá (HSV + ExG) | 58,2% | 54,8% | 5,3% | 7,1% | 0,851 |
| Khoảng cách tới tâm lớp | 17,1% | 13,9% | 0,0% | 3,2% | 0,795 |
| **Phân loại lá / không phải lá** | **99,3%** | **99,7%** | **0,8%** | **11,5%** | **0,997** |

![Hình 3](hinh_3_so_sanh_phuong_phap.png)

Thử thêm 14 ảnh ngoài các bộ trên (bàn tay, logo, mascot, ảnh chụp màn hình, lá mẫu): phân loại đúng cả 14. Số này quá ít để tính tỷ lệ.

### 4.4. Tập test cũ lẫn ảnh train

Code train gọi `random_split` không đặt seed, còn code đánh giá chia lại bằng `seed=42`, nên hai cách chia khác nhau. Không dựng lại được cách chia gốc.

| Chỉ số | Giá trị |
|---|---:|
| Validation lúc train, ảnh chưa thấy | 96,19% |
| "Tập test" seed 42, có lẫn ảnh train | 97,19% |
| Độ chính xác trên ảnh đã train (suy ra) | 97,42% |

- **Báo cáo nên dùng 96,19%** cho ảnh chưa thấy. Số này cũng hơi lạc quan, vì chính tập đó được dùng để chọn epoch tốt nhất.
- Ảnh hưởng tới ngưỡng Energy là nhỏ. Thí nghiệm train lại riêng tầng `fc` cho thấy ngưỡng lấy từ tập lẫn 80% ảnh train là −1,34, so với −1,50 nếu chỉ dùng ảnh chưa thấy; từ chối nhầm 5,6% thay vì 5%.

### 4.5. Đưa vào dịch vụ
- `app/models/leaf_gate.json` (5 KB) chứa 512 trọng số, ngưỡng 0,7551 và SHA-256 của model đã dùng. Model khác thì dịch vụ tự quay về Energy Score.
- Đối chiếu 300 ảnh qua code dịch vụ: quyết định khớp 100% với lúc đo. Không chạy thêm lượt model nào.

### 4.6. Thử nghiệm thăm dò: tăng độ chính xác trên ảnh ngoài vườn
212 ảnh PlantDoc `test` có nhãn thuộc 38 lớp. Chưa áp dụng vào dịch vụ.

| Cách | Đúng trên ảnh ngoài vườn | Đúng trên ảnh phòng thí nghiệm (B) |
|---|---:|---:|
| Model hiện tại | 19,8% | 97,2% (có lẫn ảnh train) |
| Tách nền tự động (GrabCut), nền đen | 23,1% | không đo |
| Tách nền tự động (GrabCut), nền xám | 27,4% | không đo |
| Học lại lớp cuối, chỉ ảnh phòng thí nghiệm (đối chứng) | 17,5% | 96,4% |
| **Học lại lớp cuối, thêm 500 ảnh ngoài vườn, trọng số ×5** | **41,7%** | **95,5%** |
| Như trên, trọng số ×20 | 43,1% | 95,1% |

- Ba dòng "học lại" là trung bình 3 lần chạy. Phần ảnh phòng thí nghiệm để học không chứa ảnh nào của B.
- GrabCut chỉ là cách thay thế đơn giản cho mô hình tách lá chuyên dụng, nên chưa kết luận được về YOLO-seg hay SAM.
- Tập kiểm tra nhỏ: khoảng tin cậy 95% vào khoảng ±7 điểm phần trăm.
- Mới học lại tầng cuối. Chưa thử mở khóa các tầng sâu hơn hay augmentation.
- Giữ đúng nguyên tắc của Giai đoạn 1: chỉ học bằng phần `train` của PlantDoc, đã bỏ ảnh trùng MD5 với `test`. Phần `test` chỉ để chấm, điểm PlantDoc và PlantVillage luôn báo riêng.

**Khác với báo cáo Giai đoạn 1 (Task 03).** Báo cáo đó ghi 196 ảnh, macro F1 11,13%, độ chính xác 10,7%. Lần đo này là 212 ảnh, macro F1 19,2%, độ chính xác 19,8%, cùng model và cùng bảng ánh xạ nhãn.
Hai lần dùng hai bản PlantDoc khác nhau: ví dụ bản cũ có 8 ảnh khoai tây khỏe và không có ảnh đốm vòng khoai tây, bản này có 0 và 14. Code cũ còn hỗ trợ bản gán khung, lấy nhãn của khung đầu tiên làm nhãn cả ảnh; không có log để xác nhận đã chạy nhánh nào.
**Không đặt 11,13% cạnh 41,7% để tính mức cải thiện.** Mốc so sánh đúng là 19,8%. Riêng 10/10 ảnh mốc sương cà chua đúng góp gần 1/4 số ảnh đúng của mốc này.

## 5. Giới hạn
- Từ chối nhầm lá ngoài vườn là 11,5% (khoảng tin cậy 8,1–16,0%), cao hơn mục tiêu 5% đặt khi chọn ngưỡng. 29 ảnh bị từ chối chủ yếu là lá cắt rời trên nền trắng hoặc đen; vài ảnh là slide có chữ.
- Hoa, bonsai, nhà kính chỉ bị chặn 79,8%.
- Ảnh không phải lá lấy từ bộ dữ liệu công khai, chưa có ảnh do nhóm tự chụp bằng điện thoại.
- Ảnh căn phòng gốc của TASK-35 không được lưu, nên chưa chạy lại đúng ảnh đó.
- Chưa đo lá của cây ngoài 14 loài. Bộ phân loại này nhận ra "lá", không nhận ra "đúng loài".
- "Bộ lọc 2 tầng" hiện tại chỉ từ chối bằng Energy. Tỷ lệ màu lá chỉ đổi câu cảnh báo.

## 6. Chạy lại
Trong `backend/ai-service`, với ảnh ở `<data>` (không commit ảnh vào repo):
```bash
python scripts/ood/extract_scores.py --zip <data>/plantvillage.zip --inner color --group ID-lab --out <data>/scores/id_lab
python scripts/ood/extract_scores.py --dir <data>/caltech101 --group caltech101 --out <data>/scores/caltech101
python scripts/ood/extract_scores.py --dir <data>/indoor --group indoor --out <data>/scores/indoor
python scripts/ood/extract_scores.py --dir <data>/plantdoc --group plantdoc --out <data>/scores/plantdoc
python scripts/ood/calibrate_id.py --scores <data>/scores/id_lab --out ../../docs/evidence/task-13
python scripts/ood/compare_methods.py --scores <data>/scores --out ../../docs/evidence/task-13 --save-gate app/models/leaf_gate.json
python scripts/ood/explore_accuracy.py <data> <mapping_rules_plantdoc.json>
```
Cần thêm `scikit-learn`, `pandas`, `matplotlib` (không thuộc `requirements.txt` của dịch vụ).
Trong thư mục `plantdoc`, tên file phải có tiền tố `test__` hoặc `train__`.
