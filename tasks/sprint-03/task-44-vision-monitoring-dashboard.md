# TASK-44: Giám sát Nhận diện ảnh (ai-service): log suy luận, độ chính xác theo chuyên gia, drift & tab "Nhận diện ảnh"
* **Sprint**: Sprint 3
* **Phân hệ**: backend/ai-service | backend/core-api | frontend/web | docs
* **Trạng thái**: `[~] Chờ review` (đã làm xong trên nhánh, chưa push/PR)
* **Người phụ trách**: AI Agent (Gemini)
* **Độ ưu tiên**: P1 - Quan trọng
* **Nhánh Git**: `feat/task-44-vision-monitoring`, tách từ `origin/main` mới nhất (đã có TASK-42 #93 và TASK-43 #94):
  ```
  git switch --no-track -c feat/task-44-vision-monitoring origin/main
  ```
* **Phụ thuộc**:
  - TASK-02 (Grad-CAM, OOD filter);
  - TASK-42 (bộ biểu đồ `@/components/charts`, chế độ tối admin);
  - TASK-43 (tab Giám sát, dải cảnh báo, `alertUtils`, runbook).
* **Tham khảo bắt buộc**:
  - `extract/DAY13/BAOCAO_DAY13.md`: 4 tín hiệu vàng, P95, cảnh báo theo triệu chứng, **không log ảnh base64**.
  - `extract/DAY24/BAOCAO_DAY24.md` §3.4: drift theo mùa vụ.
  - `extract/DAY25/BAOCAO_DAY25.md` §1.11: SLO, burn rate.

> ⚠️ **PHIẾU NÀY CÓ MIGRATION.** Core tự chạy `Database.MigrateAsync()` khi khởi động, và `backend/core-api/.env` trỏ tới **Supabase**. Vì vậy:
> - **chạy Core từ nhánh này mà không đặt `SUPABASE_CONNECTION_STRING` trỏ về Postgres local** sẽ áp migration lên Supabase ngay;
> - **merge nhánh vào main** cũng có nghĩa là lần deploy tiếp theo sẽ áp migration lên production.
>
> Bắt buộc:
> 1. Mọi lần chạy Core phải đặt `SUPABASE_CONNECTION_STRING` về Postgres local **trước khi** chạy. Kiểm tra connection string trong log khởi động.
> 2. Trong mô tả PR, ghi rõ tên migration và câu SQL tương ứng (`dotnet ef migrations script`) để chủ dự án duyệt.
> 3. **Không** tự chạy `dotnet ef database update` vào bất kỳ DB nào không phải local.

---

## 1. BỐI CẢNH & MỤC TIÊU

### Hiện trạng (đối chiếu `main` @ `019dd59`)
- **ai-service** (`backend/ai-service`, FastAPI, ResNet-18 38 lớp, Grad-CAM, OOD filter) **không lưu gì**.
  - `POST /api/v1/predict` trả `top1`, `top3`, `confidence`, `is_ood`, `is_uncertain` (khi confidence < 0,70), `warning_message`, `confusion_group`, `inference_time_ms`.
  - `energy_score` và `vegetation_ratio` **có tính** trong `ood_filter.evaluate(...)` nhưng **không trả ra**.
  - Không có phiên bản model. Model được nạp từ `models/best_plant_model.pt`.
  - `GET /health` trả `model_loaded`.
- **Core** (`DiagnoseController.DiagnoseLeaf`, `POST /api/v1/diagnose`, cho cả khách chưa đăng nhập, có rate limit `diagnose_policy`) gọi `AiVisionService.PredictAsync` với timeout HttpClient 30 s.
  - **Ảnh OOD:** không tải lên MinIO, **không tạo bản ghi**.
  - **Lỗi 400/422 từ ai-service:** trả lỗi tương ứng, không ghi lại. **ai-service sập:** trả 502, không ghi lại.
  - **Khách chưa đăng nhập:** không lưu `DiagnosisRecord`.
  - ⇒ **Hiện không đo được:**
    - tỷ lệ OOD;
    - tỷ lệ lỗi;
    - độ trễ (thời gian model chạy và tổng thời gian nông dân chờ);
    - lượt dùng của khách.
- **Chuyên gia duyệt ca** (`PATCH /api/v1/diagnose/{id}/expert-review`, `ExpertReviewDto`) chỉ có `expert_notes` dạng chữ tự do. **Không có kết luận "model đúng / sai, bệnh đúng là gì"**, nên không đo được độ chính xác thực tế.
- **Trang `/admin` (TASK-42)** đã có số liệu kinh doanh: lượt chẩn đoán theo ngày, top bệnh, % cần chuyên gia, thời gian chuyên gia xử lý. **Không làm lại các số này.**
- **Bảo mật:** `docker-compose.yml` publish ai-service ở `127.0.0.1:8000`, chỉ trên máy chủ, tốt. `app/main.py` để CORS `allow_origins=["*"]`; ai-service chỉ được Core gọi, trình duyệt không bao giờ gọi trực tiếp.

### Mục tiêu
Admin trả lời được:
1. **Nhận diện ảnh có đang chạy tốt không?** Lượt dùng, lỗi, độ trễ, ai-service còn sống không.
2. **Người dùng có chụp đúng cách không?** Tỷ lệ OOD, tỷ lệ ảnh ít lá, tỷ lệ chưa chắc chắn.
3. **Model có đang kém đi không (drift)?** Confidence trung vị theo tuần, phân bố lớp dự đoán so với các tuần trước.
4. **Ngoài đồng, model đúng bao nhiêu?** Độ chính xác theo lớp và bảng nhầm lẫn, dựa trên kết luận của chuyên gia.

### Ngoài phạm vi
- Huấn luyện lại model, đổi ngưỡng OOD hay đổi logic quyết định của `ood_filter`.
- Lưu ảnh, base64 hay Grad-CAM vào log. **Chỉ lưu metadata.**
- Gửi cảnh báo ra Telegram/email (giai đoạn 2, giống TASK-43).
- Cơ chế A/B nhiều model. Chỉ ghi `model_version` để sau này so sánh.

---

## 2. ĐẶC TẢ KỸ THUẬT

### 2.1. ai-service: trả thêm thông tin, không đổi hành vi
- Response của `/predict`, cả nhánh OOD lẫn không OOD, **thêm** các trường (giữ nguyên các trường cũ):
  - `energy_score` (float, làm tròn 4 chữ số);
  - `vegetation_ratio` (0–1, làm tròn 4 chữ số);
  - `model_version`;
  - `ood_threshold` (giá trị đang dùng, `null` nếu tắt).
- **`model_version`:** lấy từ env `MODEL_VERSION` nếu có. Nếu không, dùng `sha256:` + 12 ký tự đầu của SHA-256 file `best_plant_model.pt`, tính **một lần** lúc nạp model.
- `GET /health` thêm `model_version`, `ood_threshold`, `num_classes`.
- Sửa `ood_filter.evaluate` để trả kèm `energy_score` và `vegetation_ratio` đã tính. **Không tính lại hai lần.**
- **CORS:** đổi `allow_origins=["*"]` thành danh sách đọc từ env `AI_CORS_ORIGINS`, mặc định rỗng (không cho trình duyệt nào). Kiểm tra Core gọi server-to-server nên không bị ảnh hưởng, rồi ghi kết luận vào log.
- Test ai-service: các test cũ vẫn qua. Thêm test cho trường mới (cả nhánh OOD), cho `model_version` ổn định giữa 2 lần gọi, và cho `/health`.

### 2.2. Core: bảng `VisionInferenceLogs` (migration mới)
Entity `VisionInferenceLog` (`Lavitree.Domain/Entities`), **không** kế thừa logic xóa mềm nếu không cần:

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `Id` | Guid | PK |
| `CreatedAt` | timestamptz | lúc nhận request (UTC) |
| `UserId` | Guid? | `null` với khách. **Không** lưu IP hay số điện thoại. |
| `Outcome` | string(24) | `CONFIDENT` \| `UNCERTAIN` \| `OOD` \| `INVALID_IMAGE` (400/422) \| `AI_UNAVAILABLE` (502/timeout) \| `STORAGE_ERROR` \| `INTERNAL_ERROR` |
| `Top1ClassCode` | string(100)? | |
| `Confidence` | float? | |
| `EnergyScore` | float? | |
| `VegetationRatio` | float? | |
| `ConfusionGroup` | string(100)? | |
| `ModelVersion` | string(64)? | |
| `InferenceMs` | int? | số ai-service báo |
| `TotalMs` | int | đo ở Core, từ đầu action đến lúc trả response |
| `ImageBytes` | int? | kích thước file, **không** lưu nội dung |
| `DiagnosisRecordId` | Guid? | FK mềm tới `DiagnosisRecords`, khi có bản ghi |
| `ErrorCode` | string(64)? | |

- **Index:** `CreatedAt DESC`, `(Outcome, CreatedAt)`, `DiagnosisRecordId`.
- **Ghi log ở mọi nhánh** của `DiagnoseLeaf`: thành công, OOD, 400/422, 502, lỗi MinIO, lỗi DB.
  - Bọc trong `try/finally` hoặc filter riêng.
  - **Ghi log lỗi không được làm hỏng request của nông dân:** lỗi khi ghi thì chỉ `LogWarning`, không ném.
  - Dùng `DbContext` riêng hoặc scope mới nếu `SaveChanges` chính đã lỗi.
- **Request bị chặn rate limit (429)** không đi vào action. Đếm bằng middleware nhẹ **hoặc** ghi rõ trong log thực hiện rằng 429 không được tính, kèm lý do.
- **Giữ dữ liệu 90 ngày** (`VISION_LOG_RETENTION_DAYS`, mặc định 90). Dọn bằng `BackgroundService` chạy mỗi ngày, xóa theo lô, có log số dòng đã xóa.
- **Migration:** tên `AddVisionInferenceLogs`. Tạo **sau khi** rebase lên `origin/main` mới nhất để không lệch snapshot với các nhánh khác (ví dụ TASK-39 cũng có thể thêm migration). Xuất SQL bằng `dotnet ef migrations script <migration trước> AddVisionInferenceLogs` và dán vào mô tả PR.

### 2.3. Core: kết luận của chuyên gia (cùng migration)
- Thêm vào `DiagnosisRecord`:
  - `ExpertVerdict` (string? `CORRECT` \| `INCORRECT` \| `INCONCLUSIVE`);
  - `ExpertDiseaseId` (int?, FK `Diseases`, bắt buộc khi `INCORRECT`).
- `ExpertReviewDto` thêm `expert_verdict` và `expert_disease_id`, **không bắt buộc**, để không làm vỡ client cũ.
  - Gửi `INCORRECT` mà thiếu bệnh đúng, hoặc mã bệnh không tồn tại, thì trả 400 kèm thông báo tiếng Việt.
- **Web, hộp thẩm định ca chuyên gia** (`AdminEscalationsPage`): thêm 3 lựa chọn "Model đúng / Model sai / Chưa kết luận được".
  - Chọn "Model sai" thì hiện ô chọn bệnh đúng (tìm theo tên tiếng Việt).
  - Ghi chú chữ giữ như cũ.

### 2.4. API thống kê: `GET /api/v1/admin/stats/vision?hours=24&bucket=auto` (chỉ ADMIN)
Đặt trong `AdminStatsService` hoặc service riêng `VisionStatsService`, **tính trong SQL** giống TASK-42. Bucket theo giờ VN (cách chọn `auto` giống TASK-43), bucket trống vẫn có điểm.

Trả về:
- **`kpis`:**
  - `requests`;
  - tỷ lệ của từng `Outcome` (%), trong đó có `ood_rate_pct`, `uncertain_rate_pct`, `error_rate_pct` (các outcome lỗi);
  - `low_vegetation_rate_pct` (ảnh có `VegetationRatio < 0,05`);
  - `inference_p50_ms`, `inference_p95_ms`, `total_p50_ms`, `total_p95_ms`, `total_p99_ms` (dùng `percentile_cont` của Postgres);
  - `median_confidence`;
  - `guest_share_pct`;
  - `model_versions` (danh sách phiên bản và số lượt).
- **`timeseries`:** mỗi bucket có `requests`, số lượt theo từng `Outcome`, `total_p95_ms`, `inference_p95_ms`, `median_confidence`.
- **`confidence_histogram`:** 10 ngăn 0–0,1 … 0,9–1,0, chỉ tính kết quả không OOD.
- **`class_distribution`:** top 15 lớp dự đoán trong kỳ, kèm tỷ lệ % của cùng lớp ở **4 tuần trước kỳ** (baseline).
- **`drift`:** `median_confidence` tuần này và trung bình 4 tuần trước, `delta`. `class_shift_score` là khoảng cách Jensen–Shannon giữa phân bố lớp tuần này và baseline; tính ở Core từ số đếm đã gom, ghi công thức trong code. Không đủ dữ liệu thì trả `null`.
- **`expert_accuracy`:** tính trên các ca có `ExpertVerdict` trong kỳ.
  - `reviewed`, `correct`, `incorrect`, `inconclusive`, `accuracy_pct = correct / (correct + incorrect)`;
  - `per_class` (lớp, số ca, % đúng);
  - `confusions`: top 10 cặp (model đoán → chuyên gia kết luận) kèm số lần.
  - Dưới 10 ca đã duyệt thì trả thêm `"low_sample": true` để UI cảnh báo.
- **`health`:** gọi `GET /health` của ai-service với timeout 3 s, trả `model_loaded`, `model_version`, `ood_threshold`, `reachable`. **Không** để lỗi health làm hỏng cả API.
- **Không** trả `UserId`, email hay bất cứ PII nào.

**`GET /api/v1/admin/stats/vision/alerts`**: dùng cùng cấu trúc cảnh báo với TASK-43 (`name`, `severity`, `summary`, `value`, `threshold`, `since`, `runbook_url`). Cửa sổ 30 phút, **chỉ xét khi có ≥ 10 request**, trừ quy tắc ai-service không trả lời:

| Tên | Điều kiện | Mức |
|---|---|---|
| `VisionServiceDown` | `/health` không trả lời **hoặc** ≥ 3 lượt `AI_UNAVAILABLE` trong 10 phút | critical |
| `VisionHighErrorRate` | tỷ lệ outcome lỗi > 5% | critical |
| `VisionHighLatencyP95` | `total_p95_ms` > `VISION_SLO_LATENCY_MS` (mặc định 5000) | warning |
| `VisionOodSpike` | tỷ lệ OOD > 30% | warning |
| `VisionConfidenceDrift` | `median_confidence` 7 ngày thấp hơn trung bình 4 tuần trước > 0,10 **và** ≥ 50 lượt trong 7 ngày | warning |
| `VisionExpertAccuracyLow` | `accuracy_pct` 30 ngày < 70% **và** ≥ 20 ca đã duyệt | warning |

- Câu `summary` viết bằng tiếng Việt, mô tả **triệu chứng người dùng gặp**. Ví dụ: "32% ảnh nông dân gửi bị từ chối vì không nhận ra lá cây (30 phút qua)".
- Runbook: `docs/runbooks/vision-service-down.md`, `vision-high-error-rate.md`, `vision-high-latency.md`, `vision-ood-spike.md`, `vision-confidence-drift.md`, `vision-expert-accuracy-low.md`. Cùng 3 phần như TASK-43:
  - **Kiểm tra:** xem biểu đồ nào, lọc gì.
  - **Nguyên nhân hay gặp:** model chưa nạp, ảnh chụp thiếu sáng, đổi mùa vụ, cây mới chưa có trong 38 lớp, thiếu `OOD_ENERGY_THRESHOLD`, CPU EC2 quá tải.
  - **Cách khôi phục:** không ghi lệnh production; bước cần quyền thì ghi "báo chủ dự án".

### 2.5. Web: tab "Nhận diện ảnh" trong `/admin/traces`
- Trang "Quan sát AI" thành 2 nhóm: **Trợ lý AI (Agent)**, gồm các tab hiện có, và **Nhận diện ảnh** (mới).
  - Chọn layout gọn nhất, ví dụ segmented control ở header, query `?service=agent|vision`.
  - Đổi tên mục sidebar thành "Quan sát AI".
  - Chấm báo `AgentAlertDot` tính cả cảnh báo vision; có thể đổi tên thành `AiAlertDot`, nhớ cập nhật test.
- **Dùng lại:** dải cảnh báo gọn (`AlertBanner` + `alertUtils`, tách phần dùng chung nếu cần), thẻ KPI, `@/components/charts`, chọn khoảng thời gian, tự làm mới mỗi 60 s.
- **Từ trên xuống:**
  1. **Dải cảnh báo**, cùng hành vi TASK-43.
  2. **Thẻ trạng thái dịch vụ:** model đã nạp (xanh/đỏ), `model_version`, ngưỡng OOD đang dùng (hiện "Đang tắt" nếu `null`).
  3. **KPI:** Lượt, % chắc chắn, % chưa chắc, % OOD, % lỗi, P95 tổng thời gian, P95 model, confidence trung vị, % khách, độ chính xác theo chuyên gia (kèm "n ca", cảnh báo mẫu ít).
  4. **Biểu đồ:**
     - **Kết quả theo thời gian:** cột chồng chắc chắn / chưa chắc / OOD / lỗi.
     - **Độ trễ:** đường P95 tổng thời gian và P95 model, đường ngang nét đứt ở ngưỡng SLO.
     - **Phân bố confidence:** histogram, vạch dọc ở 0,70.
     - **Confidence trung vị theo thời gian:** đường, kèm vùng baseline 4 tuần.
     - **Phân bố lớp dự đoán:** thanh ngang kỳ này so với baseline; tô nổi lớp tăng hoặc giảm mạnh.
     - **Độ chính xác theo lớp** và **Bảng nhầm lẫn** (top cặp model đoán → chuyên gia kết luận). Bấm một cặp mở `/admin/escalations` lọc đúng các ca đó (thêm query nếu trang chưa hỗ trợ).
  5. **Trạng thái rỗng:** chưa có log, hoặc chưa có ca chuyên gia duyệt ("Cần chuyên gia đánh dấu Đúng/Sai trong mục Ca chuyên gia để có số này").
- **Ở 1440×900** phải thấy dải cảnh báo, KPI và đầu hàng biểu đồ đầu tiên mà không cần cuộn, giống TASK-43.
- **Kiểm tra cả sáng và tối, mobile 375 px.**

### 2.6. Sửa nhỏ đi kèm
- **`AdminShell`:** vùng nội dung `flex-1` thiếu `min-w-0`, làm các trang admin, ví dụ `/admin/orders`, **tràn ngang trên mobile 375 px** (phát hiện ở TASK-43). Thêm `min-w-0` và kiểm tra lại mọi trang admin ở 375 px, chụp ảnh trước/sau 2 trang tiêu biểu.

### 2.7. Tài liệu
- `docs/architecture/api-contracts.md`: response mới của `/predict` và `/health` (ai-service), `expert-review`, `GET /admin/stats/vision` và `/vision/alerts`.
- `.env.example` và `docker-compose.yml`: thêm `MODEL_VERSION` (để trống), `AI_CORS_ORIGINS` (để trống), `VISION_SLO_LATENCY_MS=5000`, `VISION_LOG_RETENTION_DAYS=90`, mỗi biến có comment tiếng Việt.

---

## 3. KẾ HOẠCH THỰC THI
1. Tạo nhánh từ `origin/main`. Đọc phiếu này, TASK-42/43 (đã merge) và các bài lab tham khảo.
2. **ai-service (2.1):** sửa code và test. Một commit.
3. **Core (2.2, 2.3):**
   - entity, cấu hình EF, migration `AddVisionInferenceLogs`, ghi log ở mọi nhánh, dọn dữ liệu cũ, kết luận chuyên gia.
   - **Chỉ chạy với Postgres local.** Đặt `SUPABASE_CONNECTION_STRING` trỏ local trước khi `dotnet run`, kiểm tra trong log khởi động. Kiểm tra migration chạy được trên DB local tạo mới **và** trên DB local đã có dữ liệu.
   - Test e2e (mục 4). Commit riêng.
4. **Core (2.4):** API thống kê, cảnh báo và runbook. Commit riêng.
5. **Web (2.3 phần hộp thẩm định, 2.5, 2.6).** Commit riêng.
6. **Dữ liệu giả cho demo** (`backend/core-api/seed/seed_demo_vision_logs.py`):
   - **Chỉ ghi vào Postgres local.** Dùng lại hàm chặn của `seed_demo_admin_stats.py`: từ chối khi host không phải `127.0.0.1`/`localhost` hoặc chuỗi kết nối có chữ "supabase".
   - Khoảng 60 ngày log: nhịp ngày/đêm; tỷ lệ OOD khoảng 8–12%, chưa chắc 15–20%, lỗi khoảng 1%.
   - Một **đợt drift dựng sẵn** ở 7 ngày gần nhất: confidence trung vị giảm khoảng 0,12, xuất hiện nhiều lớp mùa mới.
   - Một **sự cố** gần hiện tại: 20 phút ai-service không trả lời, P95 cao.
   - Khoảng 60–80 ca có kết luận chuyên gia (khoảng 80% đúng) để có bảng nhầm lẫn.
   - Đánh dấu bằng `ErrorCode = "seed-demo"` hoặc `ModelVersion = "seed-demo"`; có lệnh `clean`.
7. Chạy thử trên trình duyệt ở local, chụp ảnh nghiệm thu (mục 4), cập nhật `api-contracts.md`, `.env.example`, điền mục 5.
8. **Không tự push hay mở PR.** Báo lại để review. Trong báo cáo có tên migration và SQL.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG

### ai-service (pytest)
- [x] Các test cũ vẫn qua. Ghi số passed/failed thật.
- [x] `test_predict_returns_energy_vegetation_model_version`, cả nhánh OOD lẫn không OOD.
- [x] `test_model_version_stable_and_from_env`.
- [x] `test_health_includes_model_info`.
- [x] `test_cors_not_wildcard_by_default`.

### Core (e2e như `test_task42_admin_stats.py`, file `test_task44_vision_stats.py`)
- [x] `test_log_written_for_every_outcome`: CONFIDENT, UNCERTAIN, OOD, INVALID_IMAGE, AI_UNAVAILABLE (ai-service tắt hoặc giả lập), mỗi trường hợp có đúng 1 dòng log.
- [x] `test_guest_request_logged_without_user`.
- [x] `test_log_failure_does_not_break_diagnose`.
- [x] `test_no_image_content_in_log`: không cột nào chứa base64 hay URL ảnh.
- [x] `test_expert_verdict_validation`: `INCORRECT` thiếu bệnh trả 400; client cũ chỉ gửi `expert_notes` vẫn 200.
- [x] `test_vision_stats_percentiles_and_rates`: dữ liệu biết trước, kiểm P95, tỷ lệ, histogram.
- [x] `test_vision_stats_timezone_and_zero_fill`.
- [x] `test_expert_accuracy_and_confusions`, `test_low_sample_flag`.
- [x] `test_drift_null_when_insufficient_data`.
- [x] `test_vision_alerts_min_requests_and_rules`.
- [x] `test_vision_stats_requires_admin`, `test_vision_stats_has_no_pii`.
- [x] `test_retention_cleanup_deletes_old_rows_only`.
- [x] `test_migration_applies_on_existing_local_db`.
- [~] Bộ test Core cũ (TASK-42 và các e2e khác) vẫn qua. *TASK-42, a02 qua; a03 (tách đoạn) và task04 (chính sách khách) lỗi sẵn, a01 chỉ lỗi phần 429 do env thử. Xem 5.4.*

### Web
- [x] `npm test` và `npm run build` qua. Thêm test cho hàm gộp cảnh báo agent + vision và cho định dạng tỷ lệ/độ chính xác (gồm trường hợp mẫu ít).
- [x] Ảnh lưu ở `tasks/sprint-03/evidence/task-44/`, ghi rõ **dữ liệu seed**:
  - 1440×900 khung nhìn đầu, có cảnh báo;
  - chi tiết cảnh báo;
  - drift: phân bố lớp và confidence trung vị;
  - độ chính xác và bảng nhầm lẫn;
  - hộp thẩm định có lựa chọn Đúng/Sai;
  - chế độ tối; mobile 375 px;
  - trạng thái rỗng;
  - `/admin/orders` 375 px trước/sau khi sửa `min-w-0`.

### Số liệu thật
- [x] Thời gian `GET /admin/stats/vision?hours=720` với khoảng 50.000 log seed ở local (mục tiêu < 500 ms).
- [x] Thời gian Core tăng thêm do ghi log cho mỗi lần chẩn đoán (đo trước/sau, mục tiêu < 10 ms trung vị).
- Chưa đo thì ghi `[Chưa thực hiện]`.

---

## 5. NHẬT KÝ THỰC HIỆN
*Người làm: Claude (phiên phụ), 11/12/2026. Nhánh `feat/task-44-vision-monitoring`, **đã rebase lên `origin/main` @ `83bc97a`** (sau #95 TASK-39 và #96 TASK-49). **Chưa push, chưa mở PR.***

### 5.1. Commit (sau rebase)
| Commit | Nội dung |
|---|---|
| `d17068d` | ai-service: `energy_score`, `vegetation_ratio`, `model_version`, `ood_threshold`; `/health` có thông tin model; CORS mặc định đóng; mock server có kịch bản lỗi |
| `852331d` | Core: bảng `VisionInferenceLogs`, migration `AddVisionInferenceLogs` (**tạo lại** sau rebase, mốc `20261211151310`), ghi log mọi nhánh `DiagnoseLeaf`, dọn log 90 ngày, kết luận chuyên gia |
| `eebd82b` | Core: `GET /admin/stats/vision`, `/vision/alerts`, 6 runbook |
| `a5715ee` | Web: tab Nhận diện ảnh, `AiAlertDot`, hộp thẩm định Đúng/Sai, `min-w-0` trong `AdminShell` |
| `f952911` | Seed demo `seed_demo_vision_logs.py` |
| `de0a205` | Tài liệu: `api-contracts.md`, `.env.example`, `docker-compose.yml`; sửa chiều `energy_score` trong seed |
| `58de919` | Web: dòng phụ thẻ KPI ngắt từ dài (hết tràn `/admin/traces` ở 375 px) |
| `11d5a31`, `412958c` | Phiếu, nhật ký mục 5, ảnh nghiệm thu |
| `debe1f3` | Test migration trên DB local trống và DB đã ở `AddCareScheduler` có dữ liệu care plan |
| `cd27103` | **Review:** số liệu Vision nhất quán giữa thẻ KPI và biểu đồ (xem 5.9); test `[6b]`, `[8b]`; seed OOD không có confidence |
| `6ab0cda` | **Review:** web ghi cửa sổ "(30 ngày)" trên thẻ và biểu đồ độ chính xác; histogram lấy số từ cùng nguồn với thẻ "Chưa chắc chắn" |
| `b0ded7b` | **Review:** `api-contracts.md` thêm `recognized`, `uncertain_of_recognized_pct`, `window_hours` |
| *(commit này)* | Phiếu: cập nhật mục 5 sau review, chụp lại ảnh |

**Rebase:** xung đột ở `LavitreeDbContext.cs` (giữ cả DbSet/cấu hình care plan của main lẫn vision) và `package.json` (gộp danh sách test). Snapshot lấy bản của `main`, **xóa** 2 file migration cũ `20261211082431_*`, tạo lại bằng `dotnet ef migrations add AddVisionInferenceLogs`.

### 5.2. File chính
- **ai-service:** `app/services/predictor.py`, `app/api/endpoints/predict.py`, `app/main.py`, `mock_ai_server.py`, `.env.example`, `test_task44_monitoring.py` (mới).
- **Core:**
  - `Lavitree.Domain/Entities/VisionInferenceLog.cs` (mới), `DiagnosisRecord.cs`, `LavitreeDbContext.cs`;
  - migration `20261211151310_AddVisionInferenceLogs` (+ Designer, snapshot);
  - `Infrastructure/Services/VisionInferenceLogWriter.cs`, `VisionStatsService.cs` (mới), `AiVisionService.cs`;
  - `Api/Controllers/DiagnoseController.cs`, `VisionStatsController.cs` (mới), `Api/Services/VisionLogRetentionService.cs` (mới), `Program.cs`;
  - DTO: `DiagnosisDtos.cs`, `VisionStatsDtos.cs` (mới);
  - test: `test_task44_vision_stats.py`, `test_task44_migration_retention.py` (mới); seed `seed/seed_demo_vision_logs.py` (mới).
- **Web:**
  - mới: `features/admin/vision/` (`types.ts`, `hooks.ts`, `visionUtils.ts`, `VisionTab.tsx`, `VisionKpis.tsx`, `VisionCharts.tsx`, test), `features/admin/escalations/ExpertVerdictPicker.tsx`;
  - sửa: `AdminObservabilityPage.tsx`, `AdminEscalationsPage.tsx`, `AdminShell.tsx`, `AdminKnowledgePage.tsx` (select tràn ngang), `monitoring/AlertBanner.tsx` (prop `storageKey`, `tracesLabel`, cửa sổ dễ đọc), `monitoring/alertUtils.ts`, `monitoring/MonitoringKpis.tsx`, `AgentAlertDot.tsx` → `AiAlertDot.tsx`, `features/admin/types.ts`, `package.json` (script test).
- **Tài liệu:** `docs/runbooks/vision-*.md` (6 file), `docs/runbooks/README.md`, `docs/architecture/api-contracts.md` (mục 2.1, 2.2, 3.8.1, 3.8.2, 3.16, 3.16.1), `.env.example`, `docker-compose.yml`.

### 5.3. Migration `20261211151310_AddVisionInferenceLogs` (cần chủ dự án duyệt trước khi merge)
Migration trước: **`20261211131827_AddCareScheduler`** (mới nhất của `main`). Mốc giờ mới nằm **sau** nó. File migration chỉ chứa thay đổi TASK-44 (2 cột `DiagnosisRecords`, bảng `VisionInferenceLogs`, CHECK, FK, index), không lặp thay đổi của TASK-39/49; snapshot chứa đủ bảng care plan lẫn bảng vision (`dotnet ef migrations has-pending-model-changes` báo không còn thay đổi). Xuất bằng `dotnet ef migrations script AddCareScheduler AddVisionInferenceLogs`; bản đầy đủ ở `evidence/task-44/migration_AddVisionInferenceLogs.sql`.

```sql
START TRANSACTION;

ALTER TABLE "DiagnosisRecords" ADD "ExpertDiseaseId" integer;

ALTER TABLE "DiagnosisRecords" ADD "ExpertVerdict" character varying(16);

CREATE TABLE "VisionInferenceLogs" (
    "Id" uuid NOT NULL,
    "CreatedAt" timestamp with time zone NOT NULL,
    "UserId" uuid,
    "Outcome" character varying(24) NOT NULL,
    "Top1ClassCode" character varying(100),
    "Confidence" real,
    "EnergyScore" real,
    "VegetationRatio" real,
    "ConfusionGroup" character varying(100),
    "ModelVersion" character varying(64),
    "InferenceMs" integer,
    "TotalMs" integer NOT NULL,
    "ImageBytes" integer,
    "DiagnosisRecordId" uuid,
    "ErrorCode" character varying(64),
    CONSTRAINT "PK_VisionInferenceLogs" PRIMARY KEY ("Id"),
    CONSTRAINT "CK_VisionInferenceLogs_Outcome" CHECK ("Outcome" IN ('CONFIDENT', 'UNCERTAIN', 'OOD', 'INVALID_IMAGE', 'AI_UNAVAILABLE', 'STORAGE_ERROR', 'INTERNAL_ERROR'))
);

CREATE INDEX "IX_DiagnosisRecords_ExpertDiseaseId" ON "DiagnosisRecords" ("ExpertDiseaseId");

ALTER TABLE "DiagnosisRecords" ADD CONSTRAINT "CK_DiagnosisRecords_ExpertVerdict" CHECK ("ExpertVerdict" IS NULL OR "ExpertVerdict" IN ('CORRECT', 'INCORRECT', 'INCONCLUSIVE'));

CREATE INDEX "IX_VisionInferenceLogs_CreatedAt" ON "VisionInferenceLogs" ("CreatedAt" DESC);

CREATE INDEX "IX_VisionInferenceLogs_DiagnosisRecordId" ON "VisionInferenceLogs" ("DiagnosisRecordId");

CREATE INDEX "IX_VisionInferenceLogs_Outcome_CreatedAt" ON "VisionInferenceLogs" ("Outcome", "CreatedAt");

ALTER TABLE "DiagnosisRecords" ADD CONSTRAINT "FK_DiagnosisRecords_Diseases_ExpertDiseaseId" FOREIGN KEY ("ExpertDiseaseId") REFERENCES "Diseases" ("Id") ON DELETE RESTRICT;

INSERT INTO "__EFMigrationsHistory" ("MigrationId", "ProductVersion")
VALUES ('20261211151310_AddVisionInferenceLogs', '8.0.11');

COMMIT;
```

**An toàn CSDL:** mọi lần chạy Core đều đặt `SUPABASE_CONNECTION_STRING` trỏ container local `lavi-task44-pg` (127.0.0.1:55434) trước khi chạy và kiểm tra log khởi động / `pg_stat_activity` (client 172.17.0.1 = máy dev qua Docker). Sau rebase, DB `lavitree_t44` được **xóa và tạo lại**, Core áp toàn bộ migration tới `20261211151310_AddVisionInferenceLogs`. Test migration dùng `--connection` tới DB local `lavitree_t44_mig` (xóa sau khi chạy). Không chạm Supabase.

### 5.4. Kết quả test (số thật, chạy lại sau rebase)
- **ai-service pytest toàn bộ:** 33 passed, 2 skipped (2 skip có sẵn trong `test_stub_api.py`).
- **Core:**
  - `test_task44_vision_stats.py` (e2e, Core thật + Postgres local + mock ai-service): **117 passed, 0 failed** (thêm 17 kiểm tra nhất quán số liệu `[6b]`, `[8b]`).
  - `test_task44_migration_retention.py`: **15 passed, 0 failed**:
    - `[0]` DB local **trống**: AddVisionInferenceLogs là migration mới nhất, sau AddCareScheduler; snapshot khớp model; áp toàn bộ → có đủ bảng care plan (TASK-39/49) và bảng vision; Down về AddCareScheduler (bảng care scheduler còn) → Up lại.
    - `[1]` DB local đã ở **AddCareScheduler có dữ liệu** (hồ sơ chẩn đoán, `CarePlans`, `CareSchedulePreferences`): Up → dữ liệu cũ còn nguyên, cột mới NULL; CHECK chặn giá trị lạ; Down → Up.
    - `[2]` dọn log xóa đúng 12.003 dòng > 90 ngày.
  - Bộ cũ: `test_task42_admin_stats.py` 57/0; `test_task_a02_e2e.py` 16/0; `test_task_a03_e2e.py` 17 đạt / 2 lỗi (tách đoạn, **lỗi có sẵn**); `test_task_a01_auth.py` chỉ lỗi phần 429 vì env thử đặt `AUTH_RATE_LIMIT_PER_MINUTE=1000`; `test_task04_e2e.py` lỗi assert ở bước khách được lưu hồ sơ (chính sách khách có sẵn, **không liên quan TASK-44**). Kết quả giống hệt trước rebase.
- **Web:** `npm test` **60 passed, 0 failed** (gồm test của main); `tsc --noEmit` và `npm run build` qua.

### 5.5. Số đo (Postgres local trong Docker, Core chạy Debug trên máy dev)
- **`GET /admin/stats/vision?hours=720`, đo lại sau rebase và sửa số liệu**, 50.494 log trong 30 ngày (93.639 log tổng, seed `--per-day 1480`, đã ANALYZE): 20 lần đo sau 2 lần khởi động, min 257, trung vị **264 ms**, P95 303 ms, max 334 ms. Log phía server: 269–332 ms. **Đạt mục tiêu < 500 ms.** (Trước rebase: trung vị 321 ms, P95 360 ms trên 49.780 log.)
- **Thời gian Core tăng thêm do ghi log** (đo trước rebase, phần ghi log không đổi): chạy song song Core `origin/main` (không ghi log) và Core nhánh này, cùng DB local, cùng mock ai-service; 200 lượt chẩn đoán khách mỗi bên, xen kẽ, bỏ 20 lượt khởi động. main: trung vị 22,3 ms, P95 32,3 ms; TASK-44: trung vị 22,1 ms, P95 33,5 ms. **Chênh trung vị ≈ 0 ms, P95 +1,2 ms. Đạt mục tiêu < 10 ms.**

### 5.6. Ảnh (`tasks/sprint-03/evidence/task-44/`, **dữ liệu seed demo** từ `seed_demo_vision_logs.py`, ai-service là `mock_ai_server.py`)
- **Chụp lại sau review:** 01, 02, 03a, 03b, 04, 06, 07a, 07b, 08a, 08b. **01, 03a, 04 cùng kỳ 24 giờ** để đối chiếu: thẻ "Chưa chắc chắn" 279 lượt · 33,8% kết quả nhận diện = histogram "279 / 826 kết quả nhận diện (33,8%) dưới ngưỡng 0,70"; thẻ "Đúng theo chuyên gia (30 ngày)" 91,8% · 50 ca = biểu đồ "Độ chính xác theo lớp (30 ngày)" 91,8% trên 50 ca.
- `01-vision-1440-dau-trang-canh-bao.png`: 1440×900, khung nhìn đầu thấy dải cảnh báo, trạng thái dịch vụ, KPI và đầu hàng biểu đồ đầu tiên.
- `02-vision-chi-tiet-canh-bao.png`: chi tiết cảnh báo (tự mở 1 lần khi có critical mới).
- `03a-vision-drift-confidence.png` (24 giờ), `03b-vision-drift-phan-bo-lop.png` (7 ngày): drift (histogram + trung vị so với 4 tuần, phân bố lớp có lớp mùa mới tô nổi).
- `04-vision-do-chinh-xac-nham-lan.png` (kỳ 24 giờ, độ chính xác tính 30 ngày): độ chính xác theo lớp và bảng nhầm lẫn.
- `05-tham-dinh-dung-sai.png`: hộp thẩm định có Model đúng / Model sai / Chưa kết luận, ô tìm bệnh gõ không dấu.
- `06-vision-che-do-toi.png`; `07a-vision-mobile-375.png`, `07b-vision-mobile-375-bieu-do.png`.
- `08a-vision-trang-thai-rong.png`, `08b-vision-rong-chua-co-ca-chuyen-gia.png`: trạng thái rỗng.
- `10a-admin-orders-375-truoc.png` (scrollWidth 892) → `10b-admin-orders-375-sau.png` (375); `10c-admin-escalations-375-truoc.png` → `10d-admin-escalations-375-sau.png`.
- Kiểm lại **mọi** trang admin ở 375 px sau khi sửa (đo lại sau rebase): tất cả `scrollWidth = 375`. Trước khi sửa: `/admin/orders` 892, `/admin/diseases` 961, `/admin/knowledge` 863, `/admin/traces` 382.

### 5.7. Kết luận CORS và 429
- **CORS:** ai-service đọc `AI_CORS_ORIGINS`, mặc định rỗng nên **không thêm middleware CORS**; `*` bị bỏ qua. Đã kiểm: request có `Origin` lạ không nhận header `access-control-allow-origin`. Core gọi ai-service server-to-server (không có header `Origin`) vẫn chạy bình thường: test ai-service và toàn bộ e2e Core đều qua với cấu hình mặc định.
- **429 không được đếm.** Lý do: request bị `diagnose_policy` chặn không đi vào action nên không có outcome nào để ghi; nếu đếm bằng middleware thì mỗi request bị chặn lại sinh một lần ghi DB, khuếch đại đúng kiểu tấn công mà rate limit đang chặn. Số 429 nên xem ở log/metrics của reverse proxy (giai đoạn sau).

### 5.8. Sai lệch so với phiếu và lý do
1. Request trả **401 vì token hết hạn** không ghi log (chưa vào chẩn đoán; khách hợp lệ vẫn được ghi).
2. `NOTES_TOO_LONG`, thiếu ảnh, sai định dạng ghi là `INVALID_IMAGE` (lỗi phía người dùng). `INVALID_IMAGE` **không** tính vào tỷ lệ lỗi hệ thống.
3. Client hủy giữa chừng ghi `INTERNAL_ERROR` với `ErrorCode = CLIENT_CANCELLED`.
4. `low_vegetation_rate_pct` lấy mẫu số là số ảnh có `VegetationRatio` (ảnh bị từ chối trước khi tới ai-service không có số này).
5. Thêm bucket `15m`; thêm env `VISION_LOG_RETENTION_INITIAL_DELAY_SECONDS` (mặc định 300 s, để test) và `VISION_RUNBOOK_BASE_URL`.
6. `GET /diagnose/escalations` có bộ lọc thì xét **mọi ca đã có kết luận** (không chỉ ca `RequiresExpert`), để link từ bảng nhầm lẫn mở đúng ca.
7. `INCORRECT` mà chọn bệnh trùng bệnh model đoán trả 400 (vô lý về nghiệp vụ). Ô chọn bệnh trên web cũng loại bệnh đó.
8. Không có MinIO trong môi trường thử (pull image bị từ chối), ai-service là `mock_ai_server.py` (không có file model). **Phát hiện có sẵn:** SDK Minio 6.0.4 nuốt lỗi kết nối (cổng MinIO đóng mà vẫn log "Uploaded object"), nên `STORAGE_ERROR` không tái hiện được bằng cách tắt MinIO; e2e chấp nhận `STORAGE_ERROR|CONFIDENT` cho ca nông dân đăng nhập. Đề xuất phiếu riêng.
9. Test retention và migration tách ra file riêng `test_task44_migration_retention.py`. e2e `test_task44_vision_stats.py` xóa sạch `VisionInferenceLogs` của DB **local** trước các nhóm kiểm tra (có chốt chỉ chạy với host local, không có chữ "supabase").
10. Seed đánh dấu bằng `ModelVersion` bắt đầu bằng `seed-demo` (lỗi `AI_UNAVAILABLE` ghi `seed-demo` vì không có phiên bản thật); ca chuyên gia là `DiagnosisRecords` mới có `Notes = "[seed-demo-vision]"` của 8 nông dân demo. Sự cố trong seed chỉ "nóng" khoảng 30 phút sau khi seed; chạy `reset` trước khi demo.
11. Sửa thêm ngoài phiếu để mọi trang admin hết tràn ngang ở 375 px: select lọc ở `/admin/knowledge`, hàng tab và thẻ KPI ở `/admin/traces`.
12. `AlertBanner` thêm prop `storageKey` (mỗi tab nhớ trạng thái riêng) và `tracesLabel` (tab vision ghi "Xem biểu đồ"); cửa sổ cảnh báo hiện dạng "30 phút"/"7 ngày".

### 5.9. Giải thích số liệu lệch trong ảnh cũ (review) và cách sửa
Ảnh cũ chụp ở **ba kỳ khác nhau** (01: 24 giờ; 03a: 7 ngày; 04: 30 ngày), nhưng nhãn không ghi kỳ. Ngoài ra có **hai lỗi thật**.

| Chỉ số | Cửa sổ | Mẫu số | Trước | Sau |
|---|---|---|---|---|
| Thẻ "Chưa chắc chắn" (giá trị lớn) | kỳ đang chọn | **mọi lượt** chẩn đoán (như các thẻ outcome khác, cộng lại 100%) | như nhau | như nhau; dòng phụ thêm "x% kết quả nhận diện" = `uncertain_of_recognized_pct` |
| Histogram "dưới ngưỡng 0,70" | kỳ đang chọn | kết quả **nhận diện được** = CONFIDENT + UNCERTAIN | **lỗi:** đếm mọi lượt có `Confidence`, gồm cả OOD (seed cũ gán confidence cho OOD), `STORAGE_ERROR`, `INTERNAL_ERROR`; nên 43,8% ≠ 533/(886+533) | chỉ tính CONFIDENT + UNCERTAIN; ở biên 0,70 xếp ngăn theo Outcome (float4 0,70 → 0,6999999), nên phần dưới ngưỡng **luôn = số UNCERTAIN**; dòng phụ lấy `uncertain / recognized` từ `kpis` |
| Trung vị confidence (thẻ + theo bucket), phân bố lớp, drift | kỳ đang chọn / 7 ngày + 4 tuần | kết quả nhận diện được | cùng lỗi như histogram | đã sửa |
| Thẻ "Đúng theo chuyên gia", biểu đồ "Độ chính xác theo lớp", "Bảng nhầm lẫn", cảnh báo `VisionExpertAccuracyLow` | **max(kỳ, 30 ngày)** (`window_hours`) | ca có kết luận; % đúng = đúng / (đúng + sai) | không lỗi tính toán (thẻ và biểu đồ dùng chung một đối tượng); 80% · 10 ca là kỳ 24 giờ, 78,6% · 44 ca là kỳ 30 ngày của ảnh khác. Cảnh báo lại dùng 30 ngày, nên có thể lệch với thẻ | **cố ý** luôn tính tối thiểu 30 ngày vì ca chuyên gia ít; nhãn ghi "(30 ngày)"; thẻ, biểu đồ, bảng nhầm lẫn, cảnh báo dùng **cùng một nguồn** |

Test backend mới khẳng định (trên cùng dữ liệu): tổng histogram = `recognized` = `class_distribution.total`; phần dưới ngưỡng = thẻ "Chưa chắc chắn" (kể cả giá trị 0,70 đúng biên); trung vị chỉ tính lượt nhận diện được; `expert_accuracy` giống hệt ở kỳ 1 giờ/24 giờ/7 ngày/30 ngày; tổng biểu đồ theo lớp = số của thẻ; tổng bảng nhầm lẫn = số ca sai; giá trị cảnh báo độ chính xác = số của thẻ.
