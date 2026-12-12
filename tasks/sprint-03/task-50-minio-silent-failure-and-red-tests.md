# TASK-50: Sửa lỗi MinIO báo tải ảnh thành công dù tải hỏng, và đưa các bộ test đang đỏ về xanh

* **Sprint**: Sprint 3
* **Phân hệ**: backend/core-api | backend/agent-service
* **Trạng thái**: `[ ] PENDING`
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
- [ ] Test e2e "MinIO chết" đỏ trước khi sửa, xanh sau khi sửa. Có log hai lần chạy.
- [ ] Kết quả mong đợi ở mục 2.A.4 đều được kiểm bằng assert.
- [ ] e2e TASK-44 chỉ chấp nhận `STORAGE_ERROR`.
- [ ] Chạy lại toàn bộ bộ test Core (python e2e + `Lavitree.Application.Tests`), agent-service, ai-service, web. Ghi bảng passed/failed/skipped thật.
  - Mục tiêu: **0 failed**.
  - Test nào còn skip phải có lý do điều kiện môi trường.
- [ ] Mục 5 ghi nguyên nhân gốc lỗi MinIO, hướng sửa đã chọn, và quyết định (a/b/c) cho từng test.

## 5. NHẬT KÝ THỰC HIỆN
*(phiên thực hiện điền)*
