# TASK-58: Học lại model với ảnh ngoài vườn

Trạng thái 12/12/2026: đã chuẩn bị dữ liệu và script. **Chưa có kết quả train.**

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

## 2. Chạy lại
```bash
cd backend/ai-service
python scripts/train/prepare_data.py --pv <plantvillage.zip> --pd <thư mục plantdoc> --out <data>
# Train: tải kaggle_task58.ipynb lên Kaggle, làm theo ô đầu tiên. Giải nén task58_runs.zip vào <runs>
python scripts/train/evaluate.py select --runs <runs>
python scripts/train/evaluate.py final --runs <runs> --manifest <data>/manifest.csv.gz
```
