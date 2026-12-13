# TASK-58: Học lại model nhận diện với ảnh ngoài vườn và chứng minh mức cải thiện

* **Sprint**: Sprint 4
* **Phân hệ**: backend/ai-service (train trên Kaggle GPU)
* **Trạng thái**: `[/] ACTIVE`. Pha 1 đến 4 và 6 xong, đã thay model trên nhánh, chờ duyệt merge
* **Người phụ trách**: AI Agent. Chủ dự án duyệt trước khi thay model.
* **Độ ưu tiên**: P1. Không chặn việc nộp báo cáo: nếu không kịp, dùng số thử nghiệm ở TASK-13 và viết phần còn lại vào hướng phát triển.
* **Nhánh Git**: `feat/task-58-retrain-field-images`
* **Phụ thuộc**: TASK-13 (PR `duanhap/LAVITREE#101`) đã merge
* **Tài liệu cho báo cáo**: `docs/evidence/task-58/`

---

## 1. BỐI CẢNH
1. **Model yếu ngoài vườn:** đúng 19,8% trên 212 ảnh PlantDoc `test`, trong khi đạt khoảng 96% trên ảnh phòng thí nghiệm.
2. **Đã có dấu hiệu cải thiện được:** học lại lớp cuối với 500 ảnh PlantDoc `train` cho 41,7% ngoài vườn và 95,5% phòng thí nghiệm (`docs/evidence/task-13/README.md`, mục 4.6). Đây chỉ là thử nghiệm thăm dò.
3. **Đúng hướng plan:** Giai đoạn 1 cố tình không train với PlantDoc để giữ làm đề thi (`plan/03_*`). Train trộn và ghép nền là bước sau, đã ghi ở `plan/bonus_*`, mục 4.

### Lỗi của lần train cũ cần tránh lặp lại
| Lỗi | Hậu quả |
|---|---|
| `random_split` không đặt seed | Không dựng lại được tập validation, "tập test" 97,19% có lẫn ảnh train |
| `train_dataset.dataset` và `val_dataset.dataset` là **cùng một đối tượng**, nên gán transform `val` sau đã ghi đè transform `train` | Các phép xoay, lật, đổi sáng **không hề được áp dụng**. Đã kiểm lại bằng ví dụ nhỏ cùng cấu trúc; `plan/01_*` cũng có ghi chú. Báo cáo không được viết model hiện tại đã train với augmentation. |
| Gọi `model.train()` nên BatchNorm của các tầng "đóng băng" vẫn bị cập nhật. Bộ đếm trong `best_plant_model.pt` là 6.790 = 5 epoch × 1.358 batch | Phần trích đặc trưng đã bị chỉnh theo ảnh phòng thí nghiệm. Báo cáo không viết "giữ nguyên backbone ImageNet"; viết là "giữ nguyên trọng số, thống kê BatchNorm có thay đổi". |
| Chọn epoch tốt nhất và báo kết quả trên cùng tập validation | 96,19% hơi lạc quan |
| Bảng ánh xạ PlantDoc bỏ sót 5 lớp có trong model: Blueberry, Raspberry, Soybean, Strawberry healthy và Squash powdery mildew | Bỏ phí 487 ảnh train và 40 ảnh test |

## 2. CÂU HỎI CẦN TRẢ LỜI
1. Ảnh ngoài vườn giúp tăng bao nhiêu so với việc chỉ sửa augmentation?
2. Mở thêm tầng sâu có tốt hơn chỉ học lớp cuối không?
3. Ghép nền có giúp thêm khi đã có ảnh ngoài vườn thật không?
4. Độ chính xác phòng thí nghiệm giảm bao nhiêu?

## 3. DỮ LIỆU

| Tập | Nguồn | Số ảnh | Vai trò |
|---|---|---:|---|
| PV-train / PV-val / PV-test | PlantVillage `color`, chia 70/15/15 theo từng lớp, seed cố định | 54.305 | Học / chọn cấu hình / chấm cuối |
| PD-train / PD-val | PlantDoc `train`, chia 80/20 theo từng lớp | tối đa 2.670 | Học / chọn cấu hình |
| **PD-test** | PlantDoc `test` | tối đa 252 (27 lớp) | **Chỉ chấm cuối** |
| Ảnh của nhóm | Điện thoại, lá thật ngoài vườn, có nhãn đã xác minh | càng nhiều càng tốt | Chấm cuối, báo riêng |
| Nền ngoài vườn | Đất, cỏ, sỏi, không có lá bệnh; giấy phép rõ ràng | 200–500 | Chỉ dùng khi ghép nền |

Quy tắc:
- **Bỏ ảnh trùng trước khi chia.** PlantDoc có ít nhất 6 ảnh trùng hệt giữa `train` và `test`: bỏ khỏi `train`. Kiểm thêm ảnh gần giống bằng perceptual hash trên toàn bộ ảnh, không chỉ mẫu.
- **PlantVillage có nhiều ảnh chụp cùng một lá.** Gom theo mã lá nếu tìm được danh sách; không được thì ghi là giới hạn.
- **PD-test không dùng để chọn bất cứ thứ gì.** TASK-13 đã xem tập này khi thăm dò 4 cấu hình, phải ghi điều đó trong báo cáo. Ảnh của nhóm là tập kiểm tra độc lập hơn.
- Lớp quá ít ảnh (Spider mites chỉ có 2 ảnh train, 0 ảnh test): không kết luận.
- Lưu danh sách file của từng tập kèm SHA-256. Không commit ảnh.
- PlantVillage có giấy phép CC-BY-NC-SA-4.0 (phi thương mại): ghi trong báo cáo.

## 4. CÁC THÍ NGHIỆM
Mỗi dòng chỉ thêm một thay đổi so với dòng trước. Khởi tạo từ trọng số ImageNet, **không** từ `best_plant_model.pt` (nó đã thấy ảnh thuộc PV-test mới).

| Mã | Học tầng nào | Dữ liệu | Augmentation |
|---|---|---|---|
| V0 | lớp cuối | PV | không (dựng lại cách train cũ) |
| V0b | lớp cuối | PV | không; BatchNorm giữ nguyên thống kê ImageNet |
| V1 | lớp cuối | PV | có, đã sửa lỗi transform |
| V2 | lớp cuối | PV + PD, 30% mỗi batch là PD | như V1 |
| V3 | lớp cuối + `layer4` | như V2 | như V1 |
| V4 (tùy chọn, **chưa viết code**) | như V3 | V3 + ảnh PV ghép nền | như V1 |

- Augmentation: cắt ngẫu nhiên, lật, xoay, đổi sáng và tương phản, mờ nhẹ. Không đổi màu mạnh, vì màu là dấu hiệu bệnh.
- V3, V4: tốc độ học của `layer4` nhỏ hơn lớp cuối 10 lần. Từ V0b trở đi, mọi BatchNorm giữ thống kê ImageNet.
- Chọn epoch: V0, V0b, V1 theo accuracy PV-val (không được dùng ảnh ngoài vườn); V2 trở đi theo macro F1 PD-val.
- Chạy 3 seed cho mỗi mã. Chọn bằng trung bình PD-val, với điều kiện PV-val không giảm quá 2 điểm so với V1.
- V4 là tùy chọn: bỏ qua nếu thiếu thời gian.

**Ngoài phạm vi:** YOLO-seg, Gemini xem ảnh, đổi kiến trúc, thêm cây mới.

## 5. CÁC BƯỚC
- [x] **Pha 1 – Dữ liệu:** script tải, khử trùng, chia tập; bổ sung 5 lớp vào bảng ánh xạ (nêu rõ ở báo cáo); bảng số ảnh theo lớp.
- [x] **Pha 2 – Train:** một script trong `backend/ai-service/scripts/train/`, chạy được trên Kaggle và chạy thử vài trăm ảnh trên CPU. Ghi phiên bản thư viện, seed, log từng epoch. Có test khẳng định tập train thực sự dùng augmentation.
- [x] **Pha 3 – Chọn:** chọn một mã bằng tập val và ghi lại quyết định **trước khi** chấm PD-test.
- [x] **Pha 4 – Chấm cuối:** chấm model đang chạy, V0, V1 và model được chọn. Kết quả từng ảnh lưu CSV.
- [x] **Pha 5 – Đưa vào dịch vụ, chỉ khi đạt mục 6 và chủ dự án duyệt:**
  - [x] Học lại bộ lọc lá trên đặc trưng của model mới bằng `scripts/ood/`, rồi đo lại toàn bộ bảng TASK-13. Nếu quên, dịch vụ tự quay về Energy Score.
  - [x] Kiểm lại ngưỡng `UNCERTAINTY_THRESHOLD = 0.70` và các nhóm bệnh dễ nhầm.
  - [x] Kiểm Grad-CAM trên cùng bộ ảnh mẫu, trước và sau.
  - [x] Giữ thứ tự lớp trong `class_indices.json`. Cập nhật `docs/spec/classes.md`, model card và test.
  - [x] File trọng số khoảng 45 MB: chỉ commit **một** bản cuối.
- [x] **Pha 6 – Tài liệu:** bảng, biểu đồ, giới hạn, cách chạy lại.

## 6. TIÊU CHÍ NGHIỆM THU

**Thí nghiệm hợp lệ** (bắt buộc, kể cả khi model mới không tốt hơn):
- [x] Không có ảnh trùng hệt giữa các tập; ảnh gần giống đã được xử lý.
- [x] Lựa chọn cấu hình chỉ dựa trên PV-val và PD-val.
- [x] Báo riêng PlantVillage và PlantDoc, **không gộp điểm**. Mỗi bên có accuracy, macro F1, F1 từng lớp và khoảng tin cậy 95% (bootstrap).
- [x] Báo PlantDoc theo cả 22 lớp (212 ảnh, so được với 19,8% ở TASK-13) và 27 lớp.
- [x] So sánh model cũ và mới trên cùng ảnh bằng kiểm định McNemar.

**Đủ điều kiện thay model:**
- [x] Accuracy PD-test (212 ảnh) ≥ 40%, cận dưới khoảng tin cậy cao hơn model đang chạy.
- [x] PV-test giảm không quá 2 điểm so với V1.
- [x] Với ảnh ngoài vườn có độ tin cậy ≥ 0,70: tỷ lệ đúng cao hơn model cũ, và báo kèm còn bao nhiêu ảnh đạt mức đó.
- [x] Bộ lọc lá học lại: chặn ≥ 95% ảnh không phải lá, từ chối nhầm lá ngoài vườn không cao hơn 11,5%.
- [x] Toàn bộ test ai-service xanh; thời gian suy luận tăng không quá 10%.

Không đạt thì giữ model cũ và vẫn viết kết quả vào báo cáo.

## 7. NHỮNG ĐIỀU KHÔNG ĐƯỢC VIẾT TRONG BÁO CÁO
- Không so 11,13% (macro F1, 196 ảnh, bản PlantDoc khác) với số mới. Mốc đúng là model cũ chấm trên cùng PD-test.
- Không gọi 40–50% là "chính xác ngoài đồng". Hệ thống vẫn cần cảnh báo không chắc và chuyên gia.
- PlantDoc có nhiều ảnh lấy từ Internet, không đại diện cho vườn ở Việt Nam.

## 8. RÀNG BUỘC
- Không đổi model trên production khi chưa được duyệt.
- Notebook Kaggle để **riêng tư**. Không đưa khóa API hay ảnh người dùng lên Kaggle.
- Không chạm Supabase, không thêm migration.
- Không push, không mở PR khi chưa được duyệt.

## 9. NHẬT KÝ THỰC HIỆN
**12/12/2026, Pha 1 và 2:**
- Đã chia tập, xem `docs/evidence/task-58/README.md`. Bỏ 21 ảnh trùng hệt trong PlantVillage; bỏ 17 ảnh PlantDoc `train` trùng hoặc gần giống `test`.
- Script train, chấm và notebook Kaggle ở `backend/ai-service/scripts/train/`. Tập test bị khóa: chỉ chấm được sau khi đã chọn cấu hình, và chỉ một lần.
- Đã chạy thử toàn quy trình trên CPU với 160 ảnh mỗi tập, 1 epoch, chấm thử bằng ảnh val. **Chưa có kết quả train thật.** Notebook chưa chạy trên Kaggle.
- Việc kế tiếp: chạy notebook, tải `task58_runs.zip` về, rồi làm Pha 3 và 4 trên máy.

**13/12/2026, Pha 3:**
- Notebook đã chạy xong trên Kaggle GPU T4: 5 cấu hình × 3 seed, đủ số epoch. Chỉ dùng lượt chạy GPU; các lượt CPU dự phòng (1 seed) không dùng.
- Chọn **V3**, ứng viên `V3_s2`, theo quy tắc đã đặt trước và chỉ bằng tập val: `docs/evidence/task-58/selection.json`. Ghi lại **trước khi** chấm tập test.

**13/12/2026, Pha 4 và 6:**
- Đã chấm tập test một lần: ngoài vườn (212 ảnh) 19,8% → **53,3%** (trung bình 3 seed của V3: 50,9%); phòng thí nghiệm 96,9% → 97,5%. Bảng, biểu đồ, giới hạn: `docs/evidence/task-58/README.md`.
- Đạt các tiêu chí về độ chính xác. Bộ lọc lá, test ai-service và thời gian suy luận với model mới **chưa đo**, thuộc Pha 5.
- Chưa đổi model trong ai-service. V4 (ghép nền) bỏ qua.

**13/12/2026, Pha 5 (phần đo, trên bản sao của ai-service):**
- Bộ lọc lá học lại: chặn 99,0%, từ chối nhầm lá ngoài vườn 5,6%. Test ai-service xanh, thời gian suy luận không tăng. Đạt mọi tiêu chí mục 6.
- Đề xuất nâng ngưỡng tin cậy 0,70 lên 0,90 và thêm nhóm dễ nhầm cho ngô, khoai tây.
- **Chưa thay** model, bộ lọc, ngưỡng trong dịch vụ. Khi thay phải đổi model và `leaf_gate.json` cùng lúc.

**13/12/2026, thay model (chủ dự án duyệt trên nhánh):**
- Thay model, bộ lọc lá và ngưỡng 0,90 ở ai-service, Core API, web, tài liệu. Chi tiết, cách kiểm và cách quay lại: `docs/evidence/task-58/README.md`, mục 5.5.
- Còn lại: merge và đưa lên production (push vào `main` sẽ tự deploy), build web, nhóm dễ nhầm cho ngô và khoai tây, dữ liệu demo.

**13/12/2026, thay tiếp bằng ConvNeXt-Tiny (chủ dự án duyệt trên nhánh):**
- Ảnh ngoài vườn 63,2% (22 lớp) và 64,7% (27 lớp), so với 53,3% và 58,3% của V3; ảnh phòng thí nghiệm 98,7%. Học lại bộ lọc lá, giữ ngưỡng 0,90, thêm bước chặn ảnh màu trơn.
- Không đạt tiêu chí "chậm thêm ≤ 10%": chậm khoảng gấp đôi (392 ms trên máy phát triển), tốn thêm khoảng 240 MB RAM. Chủ dự án cần biết trước khi deploy.
- Còn lại: kiểm RAM và tốc độ trên EC2, build web, merge. Chi tiết: `docs/evidence/task-58/README.md`, mục 5.6 và 5.7.
