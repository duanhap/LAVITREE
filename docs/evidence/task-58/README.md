# TASK-58: Học lại model với ảnh ngoài vườn

Ngày chấm: 13/12/2026. Train trên Kaggle (Tesla T4, PyTorch 2.11.0), chấm trên CPU. **Model mới chưa đưa vào dịch vụ.**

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

Model mới vẫn **tự tin quá mức**. Phải chọn lại ngưỡng 0,70 trước khi đưa vào dịch vụ.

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
| Bộ lọc lá học lại: chặn ≥ 95%, từ chối nhầm ≤ 11,5% | **Chưa đo** (Pha 5) |
| Test ai-service xanh với model mới, suy luận chậm thêm ≤ 10% | **Chưa đo** (Pha 5). Kiến trúc không đổi nên dự kiến thời gian như cũ |

Thí nghiệm hợp lệ. Model mới đạt mọi tiêu chí về độ chính xác, nhưng **chưa đủ điều kiện thay model** vì hai dòng cuối chưa đo.

## 5. Giới hạn
- PlantDoc lấy nhiều ảnh từ Internet, không đại diện cho vườn ở Việt Nam. Chưa có ảnh do nhóm tự chụp.
- PlantDoc `test` đã được xem khi thăm dò 4 cách ở TASK-13, nên không còn là tập hoàn toàn mới.
- Ảnh học và ảnh test ngoài vườn cùng thuộc bộ PlantDoc. Với ảnh từ nguồn khác, kết quả có thể thấp hơn.
- Tập test nhỏ: khoảng tin cậy khoảng ±6,6 điểm. Chọn bản tốt nhất trong 3 seed bằng val, nên cần nêu kèm trung bình 50,9%.
- Một số ảnh PlantVillage chụp cùng một lá có thể vẫn nằm ở cả hai phía, nên điểm phòng thí nghiệm có thể hơi cao.
- Lượt GPU dùng bản script ngay trước khi thêm tùy chọn giới hạn thời gian; cách train giống nhau.
- Khi train Giai đoạn 1, augmentation không được áp dụng (bị ghi đè) và thống kê BatchNorm có thay đổi. Không viết "đã train với augmentation" hay "giữ nguyên backbone" cho model đang chạy.
- Không so 11,13% (macro F1, bản PlantDoc khác) với các số ở đây.

## 6. Chạy lại
```bash
cd backend/ai-service
python scripts/train/prepare_data.py --pv <plantvillage.zip> --pd <thư mục plantdoc> --out <data>
# Train: tải kaggle_task58.ipynb lên Kaggle, làm theo ô đầu tiên. Giải nén task58_runs.zip vào <runs>
python scripts/train/evaluate.py select --runs <runs>
python scripts/train/evaluate.py final --runs <runs> --manifest <data>/manifest.csv.gz
python scripts/train/plot_results.py --runs <runs> --out ../../docs/evidence/task-58
```
Trọng số 15 lượt chạy (624 MB) không commit, lưu ở máy của chủ dự án và kernel Kaggle riêng tư `lavitree-task58-train`.
