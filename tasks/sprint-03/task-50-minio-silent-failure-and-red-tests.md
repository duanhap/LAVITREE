# TASK-50: Sửa lỗi MinIO báo tải ảnh thành công dù tải hỏng, và đưa các bộ test đang đỏ về xanh

* **Sprint**: Sprint 3
* **Phân hệ**: backend/core-api | backend/agent-service
* **Trạng thái**: `[/] CHỜ REVIEW` (còn 1 test đỏ `approved_url_pool` chờ quyết định, xem 5.4)
* **Người phụ trách**: AI Agent
* **Độ ưu tiên**: P1. Phải xong trước TASK "chạy toàn bộ test trên commit chốt" của Sprint 4.
* **Nhánh Git**: `fix/task-50-minio-and-red-tests` (1 PR, chia commit theo phần A/B)
* **Phụ thuộc**: không

---

## 1. BỐI CẢNH

**A. MinIO báo thành công dù không tải được ảnh.** Phiên TASK-44 phát hiện (phiếu TASK-44, mục 5.8 ý 8):
- MinIO đã tắt, cổng đóng, nhưng `MinioStorageService.UploadFileAsync` vẫn ghi log "Uploaded object …" và không ném lỗi.
- SDK đang dùng: `Minio` 6.0.4 (`Lavitree.Infrastructure.csproj`).
- `EnsureBucketExistsAsync` còn **cố ý nuốt mọi lỗi** ("Non-blocking in case MinIO is offline during local unit testing").

Hậu quả trên production:
- `DiagnoseController` lưu `DiagnosisRecords` có `ImageUrl` trỏ tới ảnh **không tồn tại**. Nông dân xem lịch sử thấy ảnh hỏng, chuyên gia thẩm định không có ảnh.
- Nhánh dọn ảnh mồ côi (BUG-57) và outcome `STORAGE_ERROR` của TASK-44 không bao giờ chạy, nên cảnh báo giám sát không bật.

**B. Các bộ test đang đỏ trên `main`.** Ghi nhận ở TASK-43 và TASK-44 (mục 5.4), đều không liên quan tới hai task đó:

| Test | Hiện tượng | Ghi chú |
|---|---|---|
| `backend/agent-service/test_task34_eval_contracts.py::TestDatasetValidation::test_draft_datasets_pass_schema_and_approved_urls` | `approved_url_pool` = **13**, test yêu cầu ≥ 15 | Đã chạy lại 12/12/2026 trên `f38f9ed`. Validation khác đều qua (golden 30, adversarial 18, clean 10). |
| `backend/core-api/test_task_a03_e2e.py` | 2 lỗi ở phần tách đoạn | Có thể phụ thuộc agent-service `/internal/knowledge/label-paragraphs`. |
| `backend/core-api/test_task04_e2e.py` | assert lỗi ở bước "khách được lưu hồ sơ chẩn đoán" | Chính sách khách đã đổi về sau (khách không lưu hồ sơ?). Test có thể đã cũ. |
| `backend/core-api/test_task_a01_auth.py` | chỉ phần 429 lỗi | Do môi trường thử đặt `AUTH_RATE_LIMIT_PER_MINUTE=1000`. |

## 2. YÊU CẦU

### Phần A: MinIO
1. **Tái hiện trước khi sửa.** Viết test e2e: Core chạy thật, MinIO local bị tắt hoặc trỏ sai cổng, nông dân đăng nhập gửi ảnh hợp lệ (dùng mock ai-service). Ghi lại hành vi hiện tại: mã HTTP, log, dòng `DiagnosisRecords`, outcome trong `VisionInferenceLogs`.
2. **Tìm nguyên nhân gốc.** Xác định SDK 6.0.4 nuốt lỗi ở đâu: có thể `PutObjectAsync` không ném lỗi khi lỗi kết nối, hoặc lỗi bị nuốt ở `EnsureBucketExistsAsync`, hoặc cả hai. Ghi bằng chứng vào mục 5.
3. **Sửa.** Chọn một hoặc kết hợp, kèm lý do:
   - nâng `Minio` lên bản đã sửa lỗi này (đọc changelog, kiểm tra không vỡ API đang dùng);
   - sau `PutObjectAsync`, gọi `StatObjectAsync` và kiểm tra kích thước; không khớp thì ném lỗi;
   - không nuốt lỗi trong `EnsureBucketExistsAsync` khi gọi từ đường tải ảnh (vẫn có thể bỏ qua lúc khởi động app).
4. **Kết quả mong đợi khi MinIO chết:**
   - API trả **503** với thông báo tiếng Việt như hiện có.
   - **Không** tạo `DiagnosisRecords`.
   - `VisionInferenceLogs.Outcome = STORAGE_ERROR`, `ErrorCode = MINIO_UPLOAD_FAILED`.
   - Không còn object mồ côi.
   - Log không chứa ảnh hoặc base64.
5. Khi MinIO chạy bình thường, luồng hiện tại không đổi: đo P95 `/diagnose` trước và sau. Nếu thêm `StatObject`, ghi mức tăng.
6. Sửa e2e TASK-44 đang chấp nhận `STORAGE_ERROR|CONFIDENT` thành chỉ chấp nhận `STORAGE_ERROR`.
7. Rà các chỗ khác gọi `UploadFileAsync` (ảnh triệu chứng, ảnh sản phẩm…) xem có cùng giả định "tải lên luôn thành công" không. Liệt kê trong mục 5 và sửa nếu cùng gốc.

### Phần B: test đỏ
Với **mỗi** test trong bảng mục 1.B, quyết định một trong ba hướng và ghi lý do vào mục 5:
- **(a) Lỗi sản phẩm:** sửa code.
- **(b) Test cũ so với đặc tả hiện tại:** sửa test, trích dẫn đặc tả hoặc phiếu đã đổi hành vi (ví dụ chính sách khách nằm ở phiếu nào, `docs/spec/roles-usecases.md`).
- **(c) Phụ thuộc môi trường:** cho test tự skip với lý do rõ ràng khi thiếu điều kiện (ví dụ chỉ chạy phần 429 khi rate limit ≤ 10), **không** xóa test.

Riêng `approved_url_pool`:
- **Không** tự bịa URL. Chỉ thêm URL lấy từ nguồn đã duyệt trong `KnowledgeSources` hoặc danh sách nguồn của dự án.
- Nếu không đủ nguồn thật, hạ ngưỡng xuống 13 **chỉ khi** có lý do ghi trong phiếu, và báo lại cho phiên chính quyết.

Không được làm test xanh bằng cách nới assert vô nghĩa hoặc `skip` vô điều kiện.

## 3. RÀNG BUỘC
- **Chỉ Postgres, MinIO local.** Trước khi chạy Core, đặt `SUPABASE_CONNECTION_STRING` trỏ DB local và kiểm tra log khởi động. Không chạm Supabase hay production.
- **Không thêm migration.** Nếu bắt buộc phải có, dừng lại và báo phiên chính trước.
- Không commit secret.
- Không push, không mở PR. Phiên chính review rồi push.
- Không dùng `git stash` trần.

## 4. NGHIỆM THU
- [x] Test e2e "MinIO chết" đỏ trước khi sửa, xanh sau khi sửa. Có log hai lần chạy.
- [x] Kết quả mong đợi ở mục 2.A.4 đều được kiểm bằng assert.
- [x] e2e TASK-44 chỉ chấp nhận `STORAGE_ERROR`.
- [/] Chạy lại toàn bộ bộ test Core (python e2e + `Lavitree.Application.Tests`), agent-service, ai-service, web. Ghi bảng passed/failed/skipped thật.
  - Mục tiêu: **0 failed**. *(Chưa đạt: còn 1 failed ở agent-service, `approved_url_pool`.)*
  - Test nào còn skip phải có lý do điều kiện môi trường.
- [x] Mục 5 ghi nguyên nhân gốc lỗi MinIO, hướng sửa đã chọn, và quyết định (a/b/c) cho từng test.

## 5. NHẬT KÝ THỰC HIỆN
*Người làm: Claude (phiên phụ), 12/12/2026. Nhánh `fix/task-50-minio-and-red-tests`, tách từ `origin/main` @ `f38f9ed`. Chưa push, chưa mở PR. Không thêm migration.*

### 5.1. Nguyên nhân gốc lỗi MinIO (đã xác nhận)
Đọc mã nguồn SDK `Minio` 6.0.4 (tag `6.0.4`, `RequestExtensions.cs`, `ApiEndpoints/ObjectOperations.cs`, `ApiEndpoints/BucketOperations.cs`) và đối chiếu với Core chạy thật:
- `ExecuteTaskCoreAsync` bắt **mọi** lỗi (mất kết nối, 403, 500, 507…) rồi cất vào `ResponseResult.Exception`, không ném ra. Riêng 404 của PUT thì không cất lỗi nào.
- `PutObjectSinglePartAsync` (ảnh **dưới 5 MiB**), `SetPolicyAsync`, `RemoveObjectAsync` **không đọc** `Exception`. Đây là gốc của lỗi.
- `BucketExistsAsync` trả `true` khi mất kết nối (chỉ xét `BucketNotFoundException`).
- Vì vậy `try/catch` nuốt lỗi trong `EnsureBucketExistsAsync` **không phải** gốc lỗi như phiếu nghi: khi MinIO chết, không lỗi nào tới được đó. Nó còn đánh dấu nhầm bucket là "đã khởi tạo".
- Ảnh **trên 5 MiB** đi đường tải nhiều phần, vốn đã báo lỗi đúng. Lỗi chỉ giấu với ảnh nhỏ, tức gần như mọi ảnh thật.

Hành vi trước khi sửa (`evidence/task-50/minio-down-truoc-khi-sua.txt`): HTTP 200, có `DiagnosisRecords` trỏ tới ảnh không tồn tại, `Outcome = CONFIDENT`, log "Uploaded object".

### 5.2. Cách sửa
`MinioStorageService.cs`:
- Gắn một handler vào điểm mở rộng `WithRetryPolicy` của SDK, bọc mọi request và ném lỗi ra (không thử lại). Sửa một chỗ, đúng cho tải ảnh, tạo bucket, đặt policy và xóa ảnh.
- Bỏ `try/catch` nuốt lỗi trong `EnsureBucketExistsAsync`. Hai request cùng tạo bucket thì bên tới sau kiểm tra lại rồi đi tiếp.
- Tải ảnh lỗi thì quên trạng thái "bucket đã khởi tạo" để lần sau kiểm tra và tạo lại.

Không chọn:
- **Nâng `Minio` lên 7.0.0:** bản major, viết lại phần xử lý lỗi (so mã nguồn hai tag), rủi ro lớn hơn phạm vi phiếu. Chưa chạy thử bản này.
- **`StatObject` sau khi tải:** khi đã đọc được lỗi thì PUT trả 200 là đủ bằng chứng đã lưu; thêm một lượt gọi mạng không thêm thông tin.

`DiagnoseController.cs` không phải sửa: nhánh 503 / `STORAGE_ERROR` có sẵn nay mới chạy được.

**Các chỗ gọi `UploadFileAsync`:**
| Chỗ gọi | Trước | Sau (MinIO chết) |
|---|---|---|
| `DiagnoseController`, ảnh gốc | Báo thành công | 503, không có hồ sơ |
| `DiagnoseController`, Grad-CAM | Lưu URL ảnh hỏng | Ghi log lỗi, hồ sơ vẫn lưu với `GradCamImageUrl = NULL` (thiết kế có sẵn) |
| `KnowledgeController` `POST /knowledge/images` | 201, lưu `KnowledgeImages` trỏ ảnh hỏng | 502 (mã có sẵn), không lưu dòng nào |

Ảnh sản phẩm không qua MinIO. `DeleteFileAsync` cùng gốc lỗi: trước đây luôn ghi "Deleted object", nay xóa hỏng thì ghi lỗi.

### 5.3. Bằng chứng phần A
| Lần chạy | Trước khi sửa | Sau khi sửa |
|---|---|---|
| `test_task50_minio_storage.py down` (cổng đóng) | 11 passed, **10 failed** | **21 passed**, 0 failed |
| `test_task50_minio_storage.py up` (MinIO thật) | 14 passed | 14 passed |
| `MinioStorageServiceTests` (xunit, máy chủ S3 giả) | 8 failed (403, 404, 500, 507, policy lỗi, cổng đóng, xóa lỗi…), 3 passed | 11 passed |

Log: `evidence/task-50/`. MinIO thật là image `pgsty/silo:RELEASE.2026-11-12T00-00-00Z` đang ghim trong `docker-compose.yml`, **có sẵn trên máy** nên không phải tải.

Thử tay với Core thật và MinIO thật:
- `docker stop` MinIO giữa chừng → 503 / `STORAGE_ERROR`; bật lại → 200, không cần khởi động lại Core.
- Xóa bucket khi Core đang chạy → lần 1 trả 503, lần 2 tự tạo lại bucket và lưu được. Bản cũ sẽ mất ảnh âm thầm tới khi khởi động lại.
- Lưu DB lỗi sau khi tải ảnh (BUG-57) → cả hai ảnh được xóa, bucket còn 0 object.

**Tốc độ `/diagnose`** (nông dân đăng nhập, ảnh 466 KB, mock ai-service, bản cũ và mới chạy xen kẽ, 300 lượt mỗi bên, 2 vòng):
| | p50 | P95 |
|---|---|---|
| Trước | 67,8 / 65,1 ms | 126,1 / 107,7 ms |
| Sau | 68,4 / 66,2 ms | 125,6 / 114,2 ms |

Chênh lệch nhỏ hơn dao động giữa hai vòng. Không thêm lượt gọi mạng nào.

### 5.4. Quyết định cho từng test đỏ
| Test | Hướng | Lý do |
|---|---|---|
| `test_task04_e2e.py` | **(b)** test cũ | Test gửi ảnh kiểu khách nhưng đòi có `diagnosis_id`. Đặc tả: `docs/spec/screens.md` mục 4 ("Guest: kết quả chỉ lưu trong phiên trình duyệt"), bảng phân quyền `docs/spec/roles-usecases.md` (lưu lịch sử: khách không), BUG-13 phiếu TASK-A02. Nay kiểm cả hai: khách **không** được lưu; nông dân đăng nhập được lưu, mở được ảnh, có trong lịch sử. |
| `test_task_a03_e2e.py` | **(b)** test cũ | Không phụ thuộc agent-service như phiếu nghi. Core gộp các đoạn liền nhau dưới 450 ký tự (`CoalesceArticleParagraphs`, TASK-15), còn bài mẫu chỉ 455 ký tự nên ra 2 đoạn thay vì 4. Bài mẫu nay gồm các đoạn trên 450 ký tự và phải khớp **đúng từng chữ**. Bước 14 trước đây không chạy tới và cũng đã cũ: giới hạn 4 đoạn/URL được TASK-15 nâng lên 30. Nay kiểm đúng giới hạn và đúng lý do bị chặn. |
| `test_task_a01_auth.py` (429) | **(c)** môi trường | Với hạn mức mặc định 10, phần 429 **đạt** (19/19). Nay bỏ qua kèm lý do khi `AUTH_RATE_LIMIT_PER_MINUTE` > 10. Nếu Core nâng hạn mức mà quên báo cho test thì vẫn đỏ, kèm hướng dẫn. |
| `test_task34_eval_contracts.py` (`approved_url_pool`) | **CHƯA SỬA, cần phiên chính quyết** | Xem dưới. |

**`approved_url_pool` = 13, cần ≥ 15.** `KnowledgeSources_rows.csv` trong repo có 22 dòng đã duyệt, thuộc 13 URL khác nhau. `bm25_records.json` ở checkout gốc cũng ra đúng 13 URL đó; các bản CSV khác trên máy chỉ có 7 URL và là tập con. Số 18 ghi ở phiếu TASK-34 (01/12/2026) lấy từ chỉ mục dựng trên DB thật; 5 URL còn lại không có ở đâu trong repo. Cả 12 URL mà bộ golden dùng đều nằm trong 13 URL này. Không tự thêm URL, không hạ ngưỡng. Các lựa chọn:
1. **(đề xuất)** Chủ dự án xuất lại `KnowledgeSources` từ Supabase (chỉ đọc) và cập nhật CSV seed. Nhiều khả năng đủ 15, nhưng chưa kiểm vì phiên này không chạm Supabase.
2. Hạ ngưỡng xuống 13, lý do: ngưỡng 15 đặt theo DB lúc đó, không theo dữ liệu có trong repo.

### 5.5. Kết quả toàn bộ test
Stack: Postgres local `lavi-task50-pg` (DB trống, Core tự migrate và seed), MinIO local, mock ai-service, không có agent-service. Core publish Release.

| Bộ test | Passed | Failed | Skipped |
|---|---|---|---|
| `test_task_a01_auth.py` (hạn mức mặc định) | 19 | 0 | 0 |
| `test_task_a02_e2e.py` | 16 | 0 | 0 |
| `test_task_a03_e2e.py` | 22 | 0 | 0 |
| `test_task04_e2e.py` | 4 nhóm | 0 | 0 |
| `test_task42_admin_stats.py` | 57 | 0 | 0 |
| `test_task44_vision_stats.py` (MinIO chết) | 117 | 0 | 0 |
| `test_task44_migration_retention.py` | 15 | 0 | 0 |
| `test_task50_minio_storage.py` down / up | 21 / 14 | 0 | 0 |
| `Lavitree.Application.Tests` (xunit) | 30 | 0 | 0 |
| agent-service pytest | 272 | **1** (`approved_url_pool`) | 5 |
| ai-service pytest | 33 | 0 | 2 |
| Web `npm test` | 60 | 0 | 0 |

- **5 skip ở agent-service:** 3 test cần `GEMINI_API_KEY`; 1 test hiệu năng cần `RUN_PERF_TESTS=1`; 1 test cần Core thật (`MCP_E2E_CORE_URL`), chạy riêng với Core của phiên này thì **đạt**.
- **2 skip ở ai-service:** `test_stub_api.py`, có sẵn, đánh dấu đã được `test_predict.py` thay thế.
- `test_task_a01_auth.py` có thêm một phần phụ tự bỏ qua khi không đặt `ADMIN_RETIRED_PASSWORD` (có sẵn).
- **Lưu ý cho lần chạy chốt Sprint 4:** lần đầu ai-service có 1 test đỏ (`test_task02_gradcam.py`, Grad-CAM 1.062 ms, ngưỡng 1.000 ms) vì tôi chạy song song với các bộ khác. Chạy riêng 2 lần đều 33 passed. Nên chạy bộ này một mình.
- `test_task44_migration_retention.py` cần build Debug trước (`dotnet build src/Lavitree.Api`).
- `npm run build` qua. `npm test` không liệt kê `FormattedSnippet.test.mjs`; chạy riêng: 7 passed.

### 5.6. Chưa kiểm và sai lệch so với phiếu
- Chưa kiểm trên Supabase hay production. `BUG-57` và mất bucket mới thử tay, chưa có trong test tự động.
- `test_task44_vision_stats.py` nay **bắt buộc** Core trỏ MinIO vào cổng đóng, nên bộ e2e cần hai Core (MinIO sống và chết).
- Thêm tham chiếu `Lavitree.Infrastructure` và gói `Microsoft.Extensions.Configuration` 8.0.0 vào project test xunit.

### 5.7. Phát hiện thêm, chưa sửa (ngoài phạm vi)
1. **Trích đoạn bị sửa chữ.** Khi AI không cắt đoạn, câu hoàn chỉnh mở đầu bằng "Biện pháp canh tác…" bị coi là tiêu đề: thêm `###` ở đầu và `:` ở cuối (`…sát gốc.:`). Trái tiêu chí "trùng khớp từng ký tự" của TASK-A03. Nằm ở `IsSubMeasureHeading` / `FormatSubItemMarkdown` (`KnowledgeController.cs`), `AdminIngestPage.tsx` có bản sao cùng quy tắc nhận diện.
2. **Hồ sơ cũ trên production** có thể đã trỏ tới ảnh không tồn tại nếu MinIO từng lỗi. Nên đối chiếu `OriginalImageUrl` với bucket.
3. Nông dân đóng app đúng lúc đang tải ảnh lên MinIO vẫn bị ghi `STORAGE_ERROR` (nhánh AI đã tách riêng `CLIENT_CANCELLED`), có thể làm tăng nhẹ tỷ lệ lỗi.
