# TASK-58: Học lại model với ảnh ngoài vườn

Ngày chấm: 13/12/2026. Train trên Kaggle (Tesla T4, PyTorch 2.11.0), chấm trên CPU. **Nhánh `feat/task-58-retrain-field-images` hiện dùng ConvNeXt-Tiny `C1_s2` (mục 5.6, 5.7), chưa merge, chưa lên production.** Mục 2 đến 5.5 nói về bản ResNet-18 `V3_s2` đã thay trước đó.

## Kết luận
1. **Ảnh ngoài vườn: từ 19,8% lên 53,3%** trên cùng 212 ảnh PlantDoc `test` (khoảng tin cậy 95%: 15,1–25,0 và 46,7–59,9). McNemar p = 3,2 × 10⁻¹⁴.
2. **Ảnh phòng thí nghiệm không giảm:** 97,5% so với 96,9% của model đang chạy.
3. **Phần tăng lớn nhất đến từ ảnh ngoài vườn** (V1 sang V2). Học thêm `layer4` (V3) tăng thêm chút ít ngoài vườn và lấy lại độ chính xác phòng thí nghiệm.
4. **Vẫn chưa đủ tin để tự chẩn đoán.** Gần một nửa ảnh ngoài vườn bị đoán sai. Khi model báo tin cậy từ 70% trở lên, vẫn sai khoảng 40%.

## 1. Dữ liệu
| Tập | Số ảnh | Dùng để |
|---|---:|---|
| PlantVillage train / val / test | 38.003 / 8.151 / 8.130 | Học / chọn cấu hình / chấm cuối |
| PlantDoc train / val | 2.122 / 531 | Học / chọn cấu hình |
| PlantDoc test | 252 (27 lớp), trong đó 212 thuộc 22 lớp của Giai đoạn 1 | Chỉ chấm cuối |

Nguồn: Kaggle `abdallahalidev/plantvillage-dataset` (CC-BY-NC-SA-4.0), `nirmalsankalana/plantdoc-dataset` (CC0-1.0).
Số ảnh từng lớp: `bang_so_anh_theo_lop.csv`. Danh sách ảnh và mã băm: `danh_sach_anh.csv.gz`.

Cách chia (seed 58):
- **PlantVillage:** 70/15/15 theo từng lớp. Ảnh đánh số liền nhau hay chụp cùng một lá, nên mỗi khối 10 số liền nhau vào cùng một tập.
- **PlantDoc:** giữ nguyên phần `test` gốc. Bỏ khỏi `train` 6 ảnh trùng hệt và 11 ảnh gần giống `test` (dHash 64 bit lệch tối đa 4). Phần còn lại chia 80/20, ảnh gần giống nhau vào cùng một tập.
- Thêm 5 lớp model có hỗ trợ mà bảng ánh xạ Giai đoạn 1 bỏ sót: việt quất, mâm xôi, đậu nành, dâu tây (khỏe) và phấn trắng trên bí.

Giới hạn: việc gom ảnh cùng lá trong PlantVillage dựa vào số thứ tự file, chưa có danh sách mã lá chính thức. dHash không bắt được ảnh bị cắt hoặc lật.

## 2. Cách train và chọn
Mỗi cấu hình thêm một thay đổi so với dòng trước, khởi tạo từ trọng số ImageNet. Mỗi cấu hình chạy **3 seed**, tất cả chạy **đủ số epoch**: 5 epoch với V0 đến V2, 8 epoch với V3.
Log từng epoch: `log_tung_epoch.csv`. Còn 5 lượt CPU dự phòng (1 seed), không dùng trong báo cáo này.

Kết quả trên tập **validation** (trung bình 3 seed), dùng để chọn:

| Cấu hình | PlantVillage val | PlantDoc val | Macro F1 PlantDoc val |
|---|---:|---:|---:|
| V0: như cách train cũ | 94,1% | 13,8% | 12,3% |
| V0b: + giữ thống kê BatchNorm | 94,5% | 12,1% | 10,1% |
| V1: + augmentation | 90,2% | 18,0% | 16,8% |
| V2: + 30% ảnh ngoài vườn mỗi batch | 87,5% | 54,4% | 50,0% |
| **V3: + học `layer4`** | **96,4%** | **65,7%** | **61,8%** |

Quy tắc đặt trước: macro F1 PlantDoc val cao nhất, PlantVillage val không giảm quá 2 điểm so với V1. Chọn **V3**, ứng viên là `V3_s2`. Quyết định được commit (`58b6516`) **trước khi** chấm tập test. Tập test chỉ chấm một lần.

## 3. Kết quả trên tập test
PlantVillage và PlantDoc báo riêng, không gộp điểm.

### 3.1. Model đang chạy và model mới
Trong ngoặc là khoảng tin cậy 95% (bootstrap 2.000 lần).

| Tập | Chỉ số | Model đang chạy | Model mới `V3_s2` |
|---|---|---:|---:|
| PlantDoc, 22 lớp, 212 ảnh | Accuracy | 19,8% (15,1–25,0) | **53,3%** (46,7–59,9) |
| | Macro F1 | 19,2% (13,0–23,6) | **52,2%** (44,9–57,1) |
| PlantDoc, 27 lớp, 252 ảnh | Accuracy | 19,4% (14,7–24,2) | **58,3%** (52,0–64,7) |
| | Macro F1 | 18,6% (12,9–22,8) | **56,8%** (49,9–61,3) |
| PlantVillage, 8.130 ảnh | Accuracy | 96,9% (96,6–97,3) | 97,5% (97,2–97,9) |
| | Macro F1 | 96,2% (95,6–96,7) | 96,6% (96,0–97,1) |

- Trên 212 ảnh: 83 ảnh chỉ model mới đúng, 12 ảnh chỉ model cũ đúng (McNemar p = 3,2 × 10⁻¹⁴). Trên 252 ảnh: 112 và 14.
- Model đang chạy có thể đã học nhiều ảnh trong tập PlantVillage test này, nên 96,9% của nó **cao giả**. Không viết "model mới tốt hơn trên ảnh phòng thí nghiệm"; chỉ viết là không thấy giảm.

### 3.2. Từng thay đổi đóng góp bao nhiêu

| Cấu hình | PlantDoc 22 lớp | PlantDoc 27 lớp | PlantVillage |
|---|---:|---:|---:|
| V0 | 15,3% ± 0,8 | 15,6% ± 1,0 | 94,5% ± 0,1 |
| V0b | 14,3% ± 1,0 | 15,6% ± 1,6 | 94,3% ± 0,0 |
| V1 | 24,4% ± 1,1 | 24,9% ± 1,0 | 90,4% ± 0,4 |
| V2 | 46,7% ± 2,7 | 50,3% ± 2,4 | 87,6% ± 0,3 |
| **V3** | **50,9% ± 2,7** | **55,6% ± 2,3** | **96,6% ± 0,7** |

Trung bình ± độ lệch chuẩn của 3 seed. **Khi nói về phương pháp, dùng 50,9%; 53,3% là của riêng bản `V3_s2`.**

![Hình 1](hinh_1_do_chinh_xac_theo_cau_hinh.png)

Chênh lệch trên cùng ảnh (PlantDoc 27 lớp, trung bình 3 seed, khoảng tin cậy 95%), chi tiết ở `chenh_lech_theo_cap.json`:

| Thay đổi | Ngoài vườn | Phòng thí nghiệm |
|---|---:|---:|
| Giữ thống kê BatchNorm (V0b − V0) | 0,0 điểm (−4,4 đến 4,2) | −0,2 |
| Augmentation (V1 − V0b) | +9,3 (4,8 đến 13,9) | −3,9 |
| **Ảnh ngoài vườn (V2 − V1)** | **+25,4** (18,9 đến 31,5) | −2,8 |
| Học `layer4` (V3 − V2) | +5,3 (0,4 đến 10,2) | +8,9 |

Trả lời câu hỏi của ticket: (1) ảnh ngoài vườn tăng thêm khoảng 25 điểm so với chỉ sửa augmentation; (2) học thêm `layer4` có lợi, nhưng phần lợi ngoài vườn nhỏ và cận dưới sát 0; (3) ghép nền **chưa thử** (V4 bỏ qua); (4) ảnh phòng thí nghiệm không giảm với V3.
V3 chạy 8 epoch, V2 chạy 5, nên phần tăng của V3 gồm cả ảnh hưởng của việc học lâu hơn.

### 3.3. Từng lớp
![Hình 2](hinh_2_f1_tung_lop_ngoai_vuon.png)

- 25/27 lớp có F1 tăng. Hai lớp giảm: mốc sương khoai tây (0,22 xuống 0,10) và đốm xám ngô (0,25 xuống 0,20, chỉ có 4 ảnh).
- **Còn yếu (F1 từ 0,25 trở xuống):** mốc sương và đốm vòng khoai tây, virus khảm, đốm vi khuẩn và mốc lá cà chua, đốm xám ngô. Lỗi nhiều nhất là đốm vòng khoai tây bị đoán thành mốc sương khoai tây (9/14 ảnh).
- Mốc sương cà chua: model cũ đúng 10/10, model mới 6/10. Model cũ đạt 10/10 vì đoán bệnh này cho 92/252 ảnh. F1 của lớp này tăng từ 0,20 lên 0,50.
- Lá bệnh bị đoán thành lá khỏe: 9/162 ảnh. Lá khỏe bị đoán thành bệnh: 7/90 ảnh.
- Mỗi lớp chỉ có 4 đến 15 ảnh, nên F1 từng lớp chỉ để tham khảo. Đủ các model ở `f1_tung_lop.csv`, từng ảnh ở `du_doan_tung_anh.csv.gz`.

### 3.4. Độ tin cậy model báo ra (212 ảnh ngoài vườn)

| | Model đang chạy | Model mới |
|---|---:|---:|
| Tỷ lệ ảnh có độ tin cậy ≥ 0,70 | 57,1% | 79,2% |
| Trong số đó, đoán đúng | 22,3% | 59,5% |

Model mới vẫn **tự tin quá mức**. Ngưỡng 0,70 cần nâng lên, xem mục 5.2.

## 4. Đối chiếu tiêu chí nghiệm thu (mục 6 của ticket)

| Tiêu chí | Kết quả |
|---|---|
| Không trùng ảnh giữa các tập, ảnh gần giống đã xử lý | Đạt, với giới hạn ở mục 1 |
| Chọn cấu hình chỉ bằng tập val | Đạt, có commit trước khi chấm |
| Báo riêng hai bộ, có accuracy, macro F1, F1 từng lớp, khoảng tin cậy | Đạt. F1 từng lớp không có khoảng tin cậy vì quá ít ảnh |
| Báo PlantDoc theo 22 và 27 lớp | Đạt |
| McNemar trên cùng ảnh | Đạt |
| Ngoài vườn ≥ 40%, cận dưới cao hơn model đang chạy | **Đạt**: 53,3%, cận dưới 46,7% |
| PlantVillage giảm không quá 2 điểm so với V1 | **Đạt**: 97,5% so với 90,4% |
| Ảnh tin cậy ≥ 0,70 đúng nhiều hơn model cũ | **Đạt**: 59,5% so với 22,3%, còn 79,2% số ảnh |
| Bộ lọc lá học lại: chặn ≥ 95%, từ chối nhầm ≤ 11,5% | **Đạt**: chặn 99,0%, từ chối nhầm 5,6% (mục 5) |
| Test ai-service xanh với model mới, suy luận chậm thêm ≤ 10% | **Đạt**: 62 test qua, 2 bỏ qua như bản hiện tại; thời gian không tăng |

Thí nghiệm hợp lệ và model mới **đạt mọi tiêu chí**. Chủ dự án đã duyệt thay trên nhánh ngày 13/12/2026 (mục 5.5).

## 5. Thử model mới trong dịch vụ (Pha 5)
Đo trên một **bản sao** của ai-service nằm ngoài repo, gắn `V3_s2` và bộ lọc lá học lại. Sau khi được duyệt thì thay vào nhánh (mục 5.5).

### 5.1. Bộ lọc lá
Cùng phương pháp và cùng tập ảnh không phải lá như TASK-13. Vì model mới đã học ảnh PlantVillage và PlantDoc `train`, bộ lọc được học và chọn ngưỡng bằng ảnh **validation** mà model chưa học trực tiếp.

| | Bộ lọc đang chạy (TASK-13) | Bộ lọc học lại |
|---|---:|---:|
| Chặn ảnh không phải lá (1.116 ảnh) | 99,3% | 99,0% (98,2–99,4) |
| Riêng ảnh phòng (396 ảnh) | 99,7% | 100,0% (99,0–100,0) |
| Từ chối nhầm lá ngoài vườn (252 ảnh) | 11,5% | **5,6%** (3,3–9,1) |
| Từ chối nhầm lá phòng thí nghiệm | 0,8% (5.440 ảnh) | 0,2% (8.130 ảnh, tập khác) |
| Chặn hoa, bonsai, nhà kính (114 ảnh) | 79,8% | **67,5%** (58,5–75,4), kém hơn |

Với model mới, cách dự phòng Energy Score ngưỡng −2,5 chỉ chặn **1,0%** ảnh không phải lá. Vì vậy **phải thay `leaf_gate.json` cùng lúc với model**; nếu quên, dịch vụ gần như không còn lọc ảnh. Bảng đủ: `pha5_so_sanh_bo_loc.csv`.

### 5.2. Ngưỡng tin cậy nên là 0,90
Quy tắc đặt trước: ngưỡng nhỏ nhất mà ảnh vượt ngưỡng đúng ít nhất 80% trên PlantDoc **val**. Kết quả là 0,90. Kiểm lại trên test:

| Ngưỡng | Val: còn lại / đúng | Test ngoài vườn (252 ảnh): còn lại / đúng | Test phòng thí nghiệm: còn lại / đúng |
|---|---:|---:|---:|
| 0,70 (đang dùng) | 82,7% / 73,1% | 79,8% / 64,7% | 97,7% / 98,5% |
| **0,90 (đề xuất)** | 68,7% / 80,8% | 61,9% / **73,1%** | 94,5% / 99,3% |

Trên test chỉ đạt 73,1%, không tới 80%: cứ 4 kết quả "chắc chắn" vẫn có khoảng 1 kết quả sai. Nâng ngưỡng giúp giảm lỗi, không thay được cảnh báo và chuyên gia.
Số liệu: `pha5_nguong_tin_cay.json`. Đổi ngưỡng phải sửa cả hằng số trong `predictor.py`, số 0,70 viết thẳng trong `ood_filter.py`, `docs/spec/classes.md` và câu chữ "70%" trên web.

### 5.3. Cặp bệnh dễ nhầm
Nhóm đang khai báo là đốm vòng và đốm mắt chim cà chua. Trên tập val, model mới nhầm nhiều ở các cặp khác:
- Đốm xám ngô thành cháy lá lớn ngô: 6/12 ảnh ngoài vườn, 16/77 ảnh phòng thí nghiệm.
- Mốc sương và đốm vòng khoai tây, nhầm cả hai chiều: 6/40 và 4/30 ảnh ngoài vườn. Trên test, 9/14 ảnh đốm vòng bị đoán thành mốc sương.
- Mốc sương thành đốm vòng cà chua: 5/20 ảnh ngoài vườn, 20/285 ảnh phòng thí nghiệm.

Đề xuất thêm hai nhóm: **ngô** (đốm xám, cháy lá lớn) và **khoai tây** (mốc sương, đốm vòng). Cần chủ dự án duyệt vì phải sửa CSV danh mục lớp dùng chung.

### 5.4. Test, thời gian, Grad-CAM
- Toàn bộ test ai-service: 62 qua, 2 bỏ qua, giống bản hiện tại.
- Thời gian mỗi ảnh (CPU, trung vị, 3 lượt đo xen kẽ, 20 ảnh): không heatmap 44–46 ms với model cũ, 44–45 ms với model mới; có heatmap 115–117 ms và 106–112 ms.
- Grad-CAM trên 6 ảnh test chọn cố định theo tên (không chọn theo kết quả): model mới nhìn vào vùng lá bệnh ở cả 5 ảnh được chấp nhận. Model cũ có 2 ảnh nhìn ra nền hoặc mép ảnh và 1 ảnh gần như không có vùng nổi. Model mới đúng 4/6, chặn nhầm 1 ảnh lá táo cắt rời trên nền trắng, đoán sai gỉ sắt ngô thành bệnh cà chua với độ tin cậy 82%. Sáu ảnh chỉ để minh họa. Hình không commit vì ảnh PlantDoc có watermark của bên thứ ba.

### 5.5. Đã thay trên nhánh
| Thành phần | Trước | Sau |
|---|---|---|
| `app/models/best_plant_model.pt` | `sha256:3c3041bbeff0` | `sha256:eaddf2b6b3d0` (`V3_s2`) |
| `app/models/leaf_gate.json` | `task13-seed13`, ngưỡng 0,7551 | `task58-seed13`, ngưỡng 0,3358 |
| Ngưỡng "chưa chắc chắn" (ai-service, Core API, web) | 0,70 | 0,90 |
| F1 từng lớp trong CSV danh mục và `docs/spec/classes.md` | số của model cũ | số trên tập test của TASK-58 |

Kiểm lại sau khi thay:
- Gửi 252 ảnh PlantDoc test qua API của ai-service: kết quả trùng 100% với lúc chấm ở mọi ảnh được nhận. 14 ảnh bị bộ lọc lá chặn; 6 ảnh bị từ chối vì quá 10 triệu điểm ảnh (web và Android tự thu nhỏ còn 1.600 px trước khi gửi). Trong 146 kết quả "chắc chắn", 74,0% đúng.
- ai-service: 62 test qua, 2 bỏ qua. Core API biên dịch không lỗi, test giám sát nhận diện 117/117 qua trên Postgres tạm. Web chỉ đổi chữ và giá trị mặc định, **chưa build lại**.
- Biểu đồ phân bố độ tin cậy ở Core trước đây ép log theo ngưỡng hiện hành; đã sửa để log cũ (ngưỡng 0,70) vẫn nằm đúng ngăn.

Ảnh hưởng: nhiều ảnh hơn bị báo "chưa chắc chắn" (ngoài vườn 37,4% thay vì 21,0% của 238 ảnh qua bộ lọc). Với các ảnh đó, Lavi không gợi ý thuốc hóa học, nên thay đổi này thiên về an toàn.
**Quay lại bản cũ:** khôi phục đồng thời ba file `best_plant_model.pt`, `leaf_gate.json`, `ood_filter.py` và hằng số ở Core từ commit `5bd9277`.
Chưa làm: thêm nhóm dễ nhầm cho ngô và khoai tây; dữ liệu demo của trang quản trị (`seed_demo_*`) vẫn theo ngưỡng 0,70.

### 5.6. Thử ConvNeXt-Tiny trên tập kiểm định
Cùng dữ liệu (trùng hash tập chia), tăng cường ảnh, tốc độ học và 8 epoch như V3; 3 seed, GPU T4. R1 là đối chứng: ResNet-18 cũng học toàn mạng. Trung bình ± độ lệch chuẩn, %:

| Bản | Ngoài vườn, độ chính xác (531 ảnh) | Ngoài vườn, macro F1 | Phòng thí nghiệm, độ chính xác |
|---|---|---|---|
| V3 | 65,7 ± 0,8 | 61,8 ± 1,0 | 96,4 ± 0,9 |
| R1 | 63,5 ± 0,9 | 60,2 ± 1,6 | 95,8 ± 1,5 |
| **C1 (ConvNeXt-Tiny)** | **75,3 ± 0,6** | **72,5 ± 0,4** | **98,6 ± 0,2** |

- Tiêu chí đặt trước khi chạy: macro F1 ngoài vườn hơn V3 từ 3 điểm, ảnh phòng giảm không quá 2 điểm. **C1 đạt:** hơn 10,7 điểm macro F1 (khoảng tin cậy 95%: 7,4–14,0) và 9,6 điểm độ chính xác (7,0–12,2).
- Phần hơn là nhờ kiến trúc: R1 không hơn V3 (−1,6 điểm; −4,5 đến 1,3).
- Lớp vẫn yếu: đốm vi khuẩn (F1 0,27), đốm vòng (0,32) và khảm lá cà chua (0,34).
- **Giới hạn:** tập kiểm định cũng được dùng để chọn epoch nên các số này lạc quan. Kết quả trên tập test ở mục 5.7.

Log: `thu_kien_truc_log.csv`. Notebook: `scripts/train/kaggle_task58_thu_kien_truc.ipynb`, kernel riêng tư `lavitree-task58-arch`.

### 5.7. Thay bằng ConvNeXt-Tiny (chủ dự án duyệt 13/12/2026)
Ứng viên `C1_s2` và điều kiện thay được commit trước khi chấm (`convnext_lua_chon.json`, commit `24ba9b2`). **Đây là lần thứ hai tập test được dùng** (lần một cho V3), và ý định thử ConvNeXt có sau khi đã xem kết quả test của V3. Không chọn seed hay cấu hình theo test.

| Tập test | Model gốc | V3_s2 | **C1_s2** | C1, trung bình 3 seed |
|---|---:|---:|---:|---:|
| Ngoài vườn, 22 lớp (212 ảnh), độ chính xác | 19,8% | 53,3% | **63,2%** (56,6–69,8) | 62,3% |
| Ngoài vườn, 22 lớp, macro F1 | 19,2% | 52,2% | **63,2%** | 60,9% |
| Ngoài vườn, 27 lớp (252 ảnh), độ chính xác | 19,4% | 58,3% | **64,7%** (58,7–70,6) | 63,9% |
| Phòng thí nghiệm (8.130 ảnh), độ chính xác | 96,9% | 97,5% | **98,7%** (98,4–98,9) | 98,5% |

- McNemar C1_s2 so với V3_s2: 22 lớp 30 và 9 ảnh, p = 0,0011; 27 lớp 30 và 14 ảnh, p = 0,023.
- Mức hơn 6,4 điểm trên test (27 lớp) thấp hơn 9,6 điểm trên val. Vẫn sai hơn một phần ba ảnh ngoài vườn.
- F1 ngoài vườn còn dưới 0,45: khảm lá cà chua (0,29), đốm xám ngô (0,31), đốm vòng khoai tây (0,35), cà chua khỏe (0,40), đốm vòng cà chua (0,42), mốc sương khoai tây (0,43). Sáu lớp giảm so với V3, nhiều nhất là việt quất khỏe (0,69 xuống 0,53) và đốm Septoria cà chua (0,69 xuống 0,54).

**Bộ lọc lá học lại** (`convnext_so_sanh_bo_loc.csv`), cùng cách và cùng ảnh như mục 5.1:

| | V3 | **C1** |
|---|---:|---:|
| Chặn ảnh không phải lá (1.116) | 99,0% | **99,8%** (99,3–100) |
| Chặn hoa, bonsai, nhà kính (114) | 67,5% | **94,7%** (89,0–97,6) |
| Từ chối nhầm lá ngoài vườn (252) | 5,6% | 6,7% (4,3–10,5) |
| Từ chối nhầm lá phòng thí nghiệm (8.130) | 0,2% | 0,5% |

Nếu dự phòng về Energy Score −2,5 thì **không chặn được ảnh nào** (0,0%): `leaf_gate.json` phải luôn đi cùng model.
Test tự động phát hiện ảnh màu trơn lọt qua bộ lọc mới (5/21 mẫu tự tạo; bản V3 cũng lọt 4/21). Đã thêm bước chặn ảnh có độ lệch chuẩn mức xám dưới 5: còn 0/21, và 0/8.682 ảnh lá val bị ảnh hưởng (nhỏ nhất 10,2).

**Ngưỡng tin cậy giữ 0,90.** Quy tắc cũ trên val cho 0,65, nhưng đã chốt trước là không hạ dưới 0,90. Trên 252 ảnh test ở 0,90: 71,0% ảnh vượt ngưỡng, 75,4% trong số đó đúng (V3: 61,9% và 73,1%). `convnext_nguong_tin_cay.json`.

**Trong dịch vụ:**
- `predictor.py` nhận kiến trúc từ file trọng số, nên quay lại V3 chỉ cần khôi phục `best_plant_model.pt` và `leaf_gate.json` từ commit `24ba9b2`.
- File lưu float16: 55,8 MB (bản float32 111,4 MB vượt giới hạn 100 MB của GitHub). Trên 531 ảnh val: 0 dự đoán khác, độ tin cậy lệch tối đa 0,0025.
- 252 ảnh test qua API: 17 bị bộ lọc chặn, 235 ảnh còn lại trùng 100% với lúc chấm; 127/164 kết quả "chắc chắn" đúng (77,4%).
- **Chậm khoảng gấp đôi** (máy phát triển, CPU, 20 ảnh × 3 lượt, hai bản đo xen kẽ, trung vị): có bản đồ nhiệt 392 ms so với 195–203 ms; không có 138–144 ms so với 73–76 ms. Vượt mức "chậm thêm ≤ 10%" trong ticket, vẫn dưới 1.000 ms. **Chưa đo trên EC2.**
- **Tốn thêm khoảng 240 MB RAM** (tiến trình suy luận 642 MB so với 400 MB). Kiểm RAM trống của EC2 trước khi deploy.
- ai-service: 69 test qua, 2 bỏ qua. Web chỉ đổi chữ, **chưa build lại**.
- Bản đồ nhiệt xem bằng mắt trên 6 ảnh: thường khoanh hẹp hơn quanh vết bệnh, một ảnh lá ngô khoanh lệch ra mép. Chưa có đánh giá định lượng.

**Kiểm tra trên Docker local (13/12/2026, sau khi merge `origin/main`):** web build lại không lỗi, 92/92 test web, 61/61 test Core, 117/117 test giám sát nhận diện (TASK-44) trên Postgres tạm, ai-service 69 qua, 2 bỏ qua. Thử trên trình duyệt với ba ảnh:

| Ảnh | Kết quả | Ảnh màn hình |
|---|---|---|
| Lá cà chua mốc sương rõ (`tests/samples/leaf.jpg`) | Mốc sương 99,7%, có bản đồ nhiệt | `web_convnext_1_la_ro.jpg` |
| Lá đậu nành khỏe (PlantVillage test) | Đúng lớp nhưng 77,6% nên hiện "Chưa chắc chắn – nên chụp lại" | `web_convnext_2_la_kho_chua_chac_chan.jpg` |
| Bàn tay (`tests/samples/hand.jpg`) | Bị từ chối: "Không nhận diện được lá cây" | `web_convnext_3_khong_phai_la.jpg` |

Core ghi đủ ba lượt (CONFIDENT, UNCERTAIN, OOD) với `sha256:a90316a44bfb`. Container ai-service dùng khoảng 780 MB RAM sau vài lượt. Ảnh thứ hai cho thấy lỗi giao diện có từ trước: vẫn hiện khung "cây hoàn toàn khỏe mạnh" khi chưa chắc chắn (`loi-code/18`). Đã sửa trên nhánh: lớp khỏe mà chưa chắc chắn thì hiện "Có thể khỏe mạnh, nhưng chưa chắc chắn – nên chụp lại" (`web_convnext_2b_la_kho_sau_sua.jpg`).

Chạy lại: `scripts/train/evaluate_arch.py` (`select`, `final`), rồi các lệnh Pha 5 ở mục 7, thêm `--manifest` cho `extract_scores.py` với ảnh PlantVillage.

## 6. Giới hạn
- PlantDoc lấy nhiều ảnh từ Internet, không đại diện cho vườn ở Việt Nam. Chưa có ảnh do nhóm tự chụp.
- PlantDoc `test` đã được xem khi thăm dò 4 cách ở TASK-13, và được chấm hai lần ở TASK-58 (V3, C1), nên không còn là tập hoàn toàn mới.
- Ảnh học và ảnh test ngoài vườn cùng thuộc bộ PlantDoc. Với ảnh từ nguồn khác, kết quả có thể thấp hơn.
- Tập test nhỏ: khoảng tin cậy khoảng ±6,6 điểm. Chọn bản tốt nhất trong 3 seed bằng val, nên cần nêu kèm trung bình 50,9%.
- Một số ảnh PlantVillage chụp cùng một lá có thể vẫn nằm ở cả hai phía, nên điểm phòng thí nghiệm có thể hơi cao.
- Lượt GPU dùng bản script ngay trước khi thêm tùy chọn giới hạn thời gian; cách train giống nhau.
- Khi train Giai đoạn 1, augmentation không được áp dụng (bị ghi đè) và thống kê BatchNorm có thay đổi. Không viết "đã train với augmentation" hay "giữ nguyên backbone" cho model đang chạy.
- Tập PlantDoc val đã dùng để chọn epoch, và lại dùng để học bộ lọc lá và chọn ngưỡng 0,90, nên số trên val hơi lạc quan. Dùng số trên test.
- Tập PlantDoc test được dùng thêm để đo bộ lọc lá và ngưỡng, không dùng để chọn chúng.
- Không so 11,13% (macro F1, bản PlantDoc khác) với các số ở đây.

## 7. Chạy lại
```bash
cd backend/ai-service
python scripts/train/prepare_data.py --pv <plantvillage.zip> --pd <thư mục plantdoc> --out <data>
# Train: tải kaggle_task58.ipynb lên Kaggle, làm theo ô đầu tiên. Giải nén task58_runs.zip vào <runs>
python scripts/train/evaluate.py select --runs <runs>
python scripts/train/evaluate.py final --runs <runs> --manifest <data>/manifest.csv.gz
python scripts/train/plot_results.py --runs <runs> --out ../../docs/evidence/task-58
# evaluate.py lấy model cũ ở app/models/best_plant_model.pt. File này nay là model mới: muốn chấm lại từ đầu, dùng bản của commit 5bd9277.
# Pha 5, chạy trong bản sao ai-service đã gắn model mới: trích điểm bằng scripts/ood/extract_scores.py (xem TASK-13, thêm --workers 2 nếu ít RAM), rồi
python scripts/ood/compare_methods.py --scores <pha5/scores> --manifest <data>/manifest.csv.gz --out <pha5/out> --save-gate <pha5/out>/leaf_gate.json --version task58-seed13
python scripts/train/confidence_check.py --scores <pha5/scores> --manifest <data>/manifest.csv.gz --gate <pha5/out>/leaf_gate.json --out ../../docs/evidence/task-58
```
Trọng số 15 lượt chạy (624 MB) không commit, lưu ở máy của chủ dự án và kernel Kaggle riêng tư `lavitree-task58-train`.
