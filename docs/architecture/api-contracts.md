# 📜 HỢP ĐỒNG GIAO TIẾP DỮ LIỆU API (API-CONTRACTS.MD)
## Hệ thống Lavitree — Đặc tả JSON Request & Response giữa các Microservices
*Tài liệu chuẩn hóa giao tiếp giữa Mobile/Web $\leftrightarrow$ Core API $\leftrightarrow$ AI Vision & Agent Service*

---

## 1. NGUYÊN TẮC THIẾT KẾ CHUNG
- **Định dạng dữ liệu**: `application/json` (đối với dữ liệu văn bản) và `multipart/form-data` (đối với tải ảnh lên).
- **Mã phản hồi chuẩn**:
  - `200 OK`: Thành công, trả về dữ liệu.
  - `201 Created`: Tạo mới thành công (Đơn hàng, Nguồn tri thức).
  - `400 Bad Request`: Ảnh không đúng định dạng hoặc thiếu trường bắt buộc.
  - `422 Unprocessable Entity`: Ảnh không thể giải mã thành bitmap tensor.
  - `500 Internal Server Error`: Lỗi máy chủ (có log trace nội bộ).
- **Xác thực API quản trị (BUG-18, BUG-38)**:
  - Ba role: `FARMER` (nông dân), `EXPERT` (chuyên gia), `ADMIN` (quản trị viên). Role lạ chỉ như người đã đăng nhập.
  - Hai policy, đều nhận `Authorization: Bearer <JWT>`:
    - `ExpertOrAdmin` (role `EXPERT` hoặc `ADMIN`): ca chuyên gia (`/diagnose/escalations`, `/diagnose/{id}/expert-review`, các API của chuyên gia trong `/expert-threads`), duyệt phác đồ, tri thức và ảnh triệu chứng, sổ tay, tác nhân bệnh, xem liều thuốc (`GET /medicines/{id}/usage-rules`), `/admin/stats/todo`. Ghi, sửa, xóa liều là `ExpertOnly`.
    - `AdminOnly` (chỉ role `ADMIN`): tài khoản và đổi role, đơn hàng, kho thuốc, gợi ý vật tư, danh mục chất cấm, thống kê, nhật ký thao tác, giám sát.
  - Bảng quyền đầy đủ của từng API: `backend/core-api/tests/Lavitree.Application.Tests/EndpointPolicyTests.cs`. Khóa dùng chung `X-Admin-Key` đã bỏ, gửi lên bị bỏ qua.
  - Không token, token sai hoặc hết hạn → `401 { "detail": "..." }`. Có token nhưng không đủ quyền → `403 { "detail": "..." }`.
  - JWT chỉ nhận thuật toán `HS256`. Mỗi request kiểm tra tài khoản còn tồn tại và role trong token còn khớp CSDL (đệm 30 giây). Đổi role hoặc khóa tài khoản qua trang quản trị thì token cũ bị từ chối ngay, người đó phải đăng nhập lại; sửa thẳng CSDL thì tối đa 30 giây.
- **Lỗi không lường trước (BUG-47)**: Production trả `500` dạng ProblemDetails `{ "type", "title", "status", "traceId" }`, không kèm stack trace; dùng `traceId` để tra log.
- **Kiểm tra sống (BUG-48)**: `GET /health` (Core, không qua `/api`) → `200 {"status":"ok","database":"ok"}` hoặc `503 {"status":"degraded","database":"unreachable"}`. Workflow deploy chờ `/health` trả 200.
- **Cấu trúc JSON phản hồi tiêu chuẩn**:
  ```json
  {
    "success": true,
    "message": "Thông báo ngắn gọn",
    "data": { ... },
    "timestamp": "2026-10-26T15:00:00Z"
  }
  ```

---

## 2. PHÂN HỆ 1: AI VISION SERVICE (`ai-service:8000`)
*Dịch vụ nội bộ nhận diện ảnh lá bằng ConvNeXt-Tiny & sinh Grad-CAM*

### 2.1. `POST /api/v1/predict` (Chẩn đoán ảnh lá cây)
- **Content-Type**: `multipart/form-data`
- **Request Parameters**:
  - `file`: File ảnh (jpg, png, webp - dung lượng $\le 10$ MB).
  - `include_heatmap` *(query, boolean, mặc định true)*: Có xuất ảnh Grad-CAM không.

- **Response Body (`200 OK`)**:
  ```json
  {
    "success": true,
    "top1": {
      "class_code": "Tomato___Late_blight",
      "plant_name": "Cà chua",
      "disease_name": "Bệnh mốc sương cà chua",
      "confidence": 0.9462,
      "confusion_group": null
    },
    "top3": [
      { "class_code": "Tomato___Late_blight", "confidence": 0.9462 },
      { "class_code": "Tomato___Early_blight", "confidence": 0.0315 },
      { "class_code": "Tomato___Septoria_leaf_spot", "confidence": 0.0102 }
    ],
    "is_ood": false,
    "is_uncertain": false,
    "warning_message": "Chụp kỹ cả mặt dưới lá để thấy lớp mốc trắng.",
    "gradcam_base64": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ...",
    "inference_time_ms": 320,
    "energy_score": -0.5512,
    "vegetation_ratio": 0.4731,
    "model_version": "sha256:4f1c2a9e07b3",
    "ood_threshold": 1.8311,
    "ood_method": "leaf_gate",
    "leaf_score": 6.4599
  }
  ```
  - **TASK-44, chỉ thêm trường, không đổi hành vi** (có ở cả nhánh OOD và không OOD):
    - `energy_score`: `T·logsumexp(logits/T)` do `ood_filter.evaluate` tính sẵn (không tính lại), làm tròn 4 chữ số. Từ TASK-13 chỉ để giám sát, trừ khi `ood_method = "energy"`.
    - `vegetation_ratio`: tỷ lệ điểm ảnh màu thực vật 0–1, làm tròn 4 chữ số.
    - `model_version`: env `MODEL_VERSION` nếu có, không thì `"sha256:"` + 12 ký tự đầu SHA-256 của `best_plant_model.pt`, tính một lần lúc nạp model.
    - `ood_method` (TASK-13): tiêu chí quyết định `is_ood`: `"leaf_gate"` (mặc định), `"energy"` hoặc `"off"`.
    - `leaf_score` (TASK-13): điểm "giống lá" của bộ phân loại lá, `null` khi không dùng.
    - `ood_threshold`: ngưỡng của tiêu chí đang dùng, `null` khi tắt. `leaf_gate`: OOD khi `leaf_score < ood_threshold`, hoặc ảnh gần như một màu (độ lệch chuẩn mức xám dưới 5); `energy`: OOD khi `energy_score < ood_threshold`.
    - Nhánh giả lập `ALLOW_MOCK_OOD` trả `energy_score`/`vegetation_ratio` = `null` nhưng có `model_version`, `ood_threshold`.
  - `confusion_group`: mã nhóm lớp dễ nhầm (ví dụ `"TOMATO_LEAF_SPOT"` cho Early blight ↔ Target spot), `null` nếu không thuộc nhóm nào.
  - `warning_message`: sinh theo thứ tự ưu tiên trong [docs/spec/classes.md](../spec/classes.md#3-quy-tắc-sinh-warning_message-thứ-tự-ưu-tiên) (OOD → bất định → dễ nhầm → mẹo chụp `Capture_Tip`).
  - **Không còn trường `tier`** (đã bỏ phân cấp Tier 1/2/3, xem `classes.md` mục 1).

- **Response Body (`200 OK` - Trường hợp phát hiện ngoại lai `is_ood = true`)**:
  ```json
  {
    "success": true,
    "top1": null,
    "top3": [],
    "is_ood": true,
    "is_uncertain": false,
    "warning_message": "Ảnh nằm ngoài phạm vi 38 lớp cây trồng được hỗ trợ (OOD). Vui lòng không chụp vật thể lạ hoặc ảnh không rõ lá cây.",
    "gradcam_base64": null,
    "inference_time_ms": 110,
    "energy_score": -4.4021,
    "vegetation_ratio": 0.0312,
    "model_version": "sha256:4f1c2a9e07b3",
    "ood_threshold": 1.8311,
    "ood_method": "leaf_gate",
    "leaf_score": -0.8457
  }
  ```

- **Error Responses**:
  - `400 Bad Request`: Dung lượng tệp vượt quá 10MB hoặc phần mở rộng/Content-Type không được hỗ trợ (`{"detail": "Tệp vượt quá 10MB hoặc định dạng không hỗ trợ."}`).
  - `422 Unprocessable Entity`: Tệp ảnh bị hỏng byte, không thể giải mã hình ảnh hoặc bị chặn bởi bộ lọc chống Decompression Bomb (`{"detail": "Tệp hình ảnh bị lỗi cấu trúc hoặc không thể giải mã."}`).

### 2.2. `GET /health` (TASK-44 bổ sung thông tin model)
```json
{ "status": "ok", "model_loaded": true, "model_version": "sha256:4f1c2a9e07b3", "ood_threshold": 1.8311, "ood_method": "leaf_gate", "num_classes": 38 }
```
Core gọi endpoint này (timeout 3 s) để hiện thẻ trạng thái dịch vụ và cảnh báo `VisionServiceDown`.

**CORS (TASK-44):** ai-service đọc danh sách origin từ env `AI_CORS_ORIGINS` (phân tách bằng dấu phẩy), **mặc định rỗng: không cho trình duyệt nào**; `*` bị bỏ qua. Chỉ Core gọi ai-service (server-to-server, không có header `Origin`) nên không bị ảnh hưởng.

---


## 3. PHÂN HỆ 2: CORE BUSINESS API (`core-api:5000`)
*Cửa ngõ chính (Gateway) phục vụ Web Portal và Mobile Android*

### 3.1. `POST /api/v1/diagnose` (Khám lá toàn trình khép kín)
*Nông dân gửi ảnh $\rightarrow$ Core API gọi AI $\rightarrow$ Lấy hướng dẫn xử lý chuẩn IPM & vật tư từ DB $\rightarrow$ Lưu lịch sử $\rightarrow$ Trả kết quả trọn gói.*
- **Content-Type**: `multipart/form-data`
- **Request Form**:
  - `image`: File ảnh lá chụp từ camera/gallery (Bắt buộc).
  - `notes` *(string, optional)*: Ghi chú của nông dân (Ví dụ: "Vườn cà chua 2 sào").
  - `harvest_days_left` *(int, optional)*: Số ngày dự kiến còn lại đến khi thu hoạch để lọc thuốc theo thời gian cách ly (PHI).
  - `care_plan_id` *(uuid, optional — TASK-73)*: Gắn ca khám vào một kế hoạch chăm vườn đang `ACTIVE` của chính user. Kiểm tra trước khi gọi AI/upload MinIO: nếu kế hoạch không tồn tại hoặc đã bị xóa, vẫn tiếp tục chẩn đoán bình thường và trả về `care_plan_warning` (không trả `404` làm mất kết quả khám). Nếu loại cây nhận diện khác với cây của kế hoạch, không tự động gắn vào kế hoạch mà trả `care_plan_mismatch: { plan_id, plan_title, plan_plant_name, detected_plant_name }` để UI hỏi xác nhận trước khi gọi `PATCH /diagnose/history/{id}/recovery`.
  - *(Bảo mật - Vá IDOR)*: Đã loại bỏ hoàn toàn tham số `userId` khỏi Form data. Hệ thống tự động trích xuất `userId` từ Header `Authorization: Bearer <jwt_token>` nếu người dùng đã đăng nhập, hoặc xử lý như khách vãng lai nếu không gửi token. Khách vãng lai không được lưu ảnh và lịch sử (`diagnosis_id = null`). Gửi Bearer token sai hoặc hết hạn sẽ nhận `401`, không bị hạ thành khách.
  - *(Giới hạn tần suất)*: Khách vãng lai `GUEST_DIAGNOSE_RATE_LIMIT_PER_MINUTE` lượt/phút/IP (mặc định 10), tài khoản `RATE_LIMIT_PER_MINUTE` lượt/phút/tài khoản (mặc định 60). Vượt hạn mức nhận `429`.
  - *(Quyền riêng tư)*: Metadata ảnh (EXIF/GPS, XMP, IPTC) bị xóa trước khi lưu. Ảnh không phân tích được cấu trúc nhận `422`.
  - *(Nguồn kiểm chứng)*: `verified_sources` chỉ gồm bài có `IsManualApproved = true`.

- **Response Body (`200 OK`)**:
  ```json
  {
    "success": true,
    "diagnosis_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "result": {
      "plant_name": "Cà chua",
      "disease_name": "Bệnh mốc sương cà chua",
      "class_code": "Tomato___Late_blight",
      "confidence": 0.9462,
      "severity_level": "Nghiêm trọng (Cần xử lý trong 24-48h)",
      "is_uncertain": false,
      "confusion_group": null,
      "warning": "Chụp kỹ cả mặt dưới lá để thấy lớp mốc trắng.",
      "top3": [
        { "class_code": "Tomato___Late_blight", "disease_name": "Bệnh mốc sương cà chua", "confidence": 0.9462 },
        { "class_code": "Tomato___Early_blight", "disease_name": "Bệnh đốm vòng / Cháy lá sớm", "confidence": 0.0315 },
        { "class_code": "Tomato___Septoria_leaf_spot", "disease_name": "Bệnh đốm lá Septoria", "confidence": 0.0102 }
      ]
    },
    "visual_evidence": {
      "original_image_url": "http://localhost:9000/lavitree-diagnoses/a1b2c3d4_orig.jpg",
      "gradcam_image_url": "http://localhost:9000/lavitree-diagnoses/a1b2c3d4_gradcam.jpg"
    },
    "treatment_guidelines": [
      {
        "step_order": 1,
        "action_title": "Biện pháp Canh tác & Cơ học",
        "instructions": "Cắt tỉa toàn bộ lá bệnh bị mốc trắng nhúng nước vôi, tiêu hủy cách xa vườn để tránh phát tán bào tử nấm.",
        "isolation_days": null
      },
      {
        "step_order": 2,
        "action_title": "Biện pháp Hóa sinh & Sinh học",
        "instructions": "Phun luân phiên thuốc gốc đồng hoặc hoạt chất Mancozeb / Metalaxyl vào sáng sớm khi nấm chớm xuất hiện.",
        "isolation_days": "7 ngày"
      },
      {
        "step_order": 3,
        "action_title": "Biện pháp Dinh dưỡng & Phục hồi",
        "instructions": "Bổ sung vi sinh đối kháng Trichoderma và Kali - Silic giúp cứng gân lá và phục hồi hệ rễ.",
        "isolation_days": null
      }
    ],
    "recommended_products": [
      {
        "id": 1,
        "name": "Ridomil Gold 68WP",
        "active_ingredient": "Mancozeb 64% + Metalaxyl-M 4%",
        "price": 65000,
        "unit": "Gói 100g",
        "image_url": ""
      }
    ],
    "verified_sources": [
      {
        "organization": "Trung tâm Khuyến nông Quốc gia",
        "title": "Biện pháp phòng trừ bệnh sương mai cà chua",
        "url": "https://khuyennongvn.gov.vn/..."
      }
    ]
  }
  ```

  > **Khi `is_uncertain: true`** (cả ở `GET /diagnose/history/{id}` khi chuyên gia chưa kết luận): `treatment_guidelines`, `recommended_products` và `verified_sources` luôn là `[]`. Chuyên gia kết luận xong thì hồ sơ trả đủ theo bệnh chuyên gia chọn.

- **Response Body (`200 OK` - Trường hợp ảnh ngoại lai `is_ood = true`)**:
  ```json
  {
    "success": true,
    "diagnosis_id": null,
    "is_ood": true,
    "is_uncertain": false,
    "warning": "Ảnh nằm ngoài phạm vi 38 lớp cây trồng được hỗ trợ (OOD). Vui lòng chụp lại lá cây trong khung ngắm 15–20cm.",
    "result": null,
    "visual_evidence": null,
    "treatment_guidelines": [],
    "recommended_products": [],
    "verified_sources": []
  }
  ```
  > **Chính sách Lưu trữ & Quyền riêng tư đối với ảnh OOD**: Khi `is_ood: true`, Core API **tuyệt đối không tải ảnh lên MinIO** và **không tạo bản ghi trong bảng `DiagnosisRecords`**. Điều này giúp loại bỏ rủi ro lưu trữ ảnh khuôn mặt / thông tin nhạy cảm của người dùng và tiết kiệm dung lượng lưu trữ của hệ thống.

---


### 3.2. `GET /api/v1/diagnose/history` (Lịch sử khám bệnh cá nhân)
- **Headers**: `Authorization: Bearer <jwt_token>` (Bắt buộc; trích xuất `userId` trực tiếp từ JWT Claims, bảo mật chống rò rỉ dữ liệu chẩn đoán của người dùng khác)
- **Query Params**: `page=1` (mặc định: 1), `pageSize=10` (mặc định: 10, tối đa: 50)
- **Lưu ý nghiệp vụ**: Bỏ hẳn tham số `userId` trên Query String để ngăn chặn lỗ hổng IDOR (Insecure Direct Object References).
- **Response Body (`200 OK`)**:
  ```json
  {
    "total_records": 12,
    "page": 1,
    "page_size": 10,
    "items": [
      {
        "id": "a1b2c3d4-...",
        "created_at": "2026-10-26T14:30:00Z",
        "plant_name": "Cà chua",
        "disease_name": "Bệnh mốc sương cà chua",
        "class_code": "Tomato___Late_blight",
        "confidence": 0.9462,
        "is_uncertain": false,
        "recovery_status": "Đang theo dõi",
        "original_image_url": "http://localhost:3000/lavitree-diagnoses/a1b2c3d4_orig.jpg",
        "gradcam_image_url": "http://localhost:3000/lavitree-diagnoses/a1b2c3d4_cam.jpg"
      }
    ]
  }
  ```

### 3.2.1. `GET /api/v1/diagnose/history/{id}` (Chi tiết ca khám bệnh cá nhân - Màn hình W-08)
- **Headers**: `Authorization: Bearer <jwt_token>` (Bắt buộc; xác thực quyền sở hữu ca khám của user)
- **Bảo vệ IDOR**: Nếu ca khám không thuộc `userId` của token hoặc không tồn tại, trả về `404 Not Found` (không làm lộ sự tồn tại của bản ghi người khác). Tài khoản `ADMIN` được xem mọi ca khám.
- **Giới hạn dữ liệu**: DB chỉ lưu kết quả Top-1 nên `result.top3` của ca cũ có đúng 1 phần tử; không suy diễn xác suất của lớp khác. `confusion_group` suy từ `class_code`.
- **Response Body (`200 OK`)**:
  ```json
  {
    "id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "created_at": "2026-10-26T14:30:00Z",
    "plant_name": "Cà chua",
    "disease_name": "Bệnh mốc sương cà chua",
    "class_code": "Tomato___Late_blight",
    "confidence": 0.9462,
    "severity_level": "Nghiêm trọng (Cần xử lý trong 24-48h)",
    "is_uncertain": false,
    "confusion_group": null,
    "warning": "Chụp kỹ cả mặt dưới lá để thấy lớp mốc trắng.",
    "top3": [
      { "class_code": "Tomato___Late_blight", "disease_name": "Bệnh mốc sương cà chua", "confidence": 0.9462 }
    ],
    "notes": "Vườn cà chua 3 sào tại Nam Định",
    "recovery_status": "Đang theo dõi",
    "original_image_url": "http://localhost:9000/lavitree-diagnoses/a1b2c3d4_orig.jpg",
    "gradcam_image_url": "http://localhost:9000/lavitree-diagnoses/a1b2c3d4_gradcam.jpg",
    "treatment_guidelines": [
      {
        "step_order": 1,
        "action_title": "Biện pháp Canh tác & Cơ học",
        "instructions": "Cắt tỉa lá bệnh, tiêu hủy xa vườn."
      }
    ],
    "recommended_products": [
      {
        "id": "11111111-2222-3333-4444-555555555551",
        "name": "Ridomil Gold 68WG",
        "active_ingredient": "Metalaxyl-M 40g/kg + Mancozeb 640g/kg",
        "medicine_type": "Hóa học",
        "price": 65000,
        "dosage_instruction": "Pha 50g cho bình 16L nước",
        "phi_days": 7,
        "is_allowed": true,
        "rain_resistant": true
      }
    ]
  }
  ```

---

### 3.2.2. `PATCH /api/v1/diagnose/history/{id}/recovery` (Gắn kế hoạch & cập nhật hồi phục — TASK-73)
- **Headers**: `Authorization: Bearer <jwt_token>` (Bắt buộc; ca khám của người khác hoặc đã xóa trả `404`).
- **Request Body (`application/json`)**:
  ```json
  {
    "care_plan_id": "uuid | null",
    "clear_care_plan_id": false,
    "recovery_status": "Đang theo dõi | Đã đỡ | Đã khỏi | Bị lại | null",
    "clear_recovery_status": false
  }
  ```
- **Quy tắc nghiệp vụ**:
  - Chỉ chấp nhận 4 giá trị `recovery_status`: `Đang theo dõi`, `Đã đỡ`, `Đã khỏi`, `Bị lại` (ngoài danh sách trả `422`).
  - Ảnh lá khỏe (`*___healthy`) không được đặt `recovery_status` (`422`).
  - Trạng thái `Đang theo dõi` bắt buộc phải gắn với một kế hoạch đang hoạt động (`care_plan_id != null`); nếu không có kế hoạch trả `422` (*"Gắn vào một kế hoạch để theo dõi."*).
  - `GET /api/v1/diagnose/history`, `GET /api/v1/diagnose/history/{id}` và `GET /api/v1/internal/farmers/{userId}/diagnoses` đều chuẩn hóa: ca cũ có `Đang theo dõi` nhưng chưa gắn kế hoạch sẽ trả `recovery_status = null`.
- **Response Body (`200 OK`)**: `{ "id": "<uuid>", "care_plan_id": "<uuid|null>", "care_plan_title": "<string|null>", "recovery_status": "<string|null>" }`

---

### 3.3. `GET /api/v1/knowledge/sources` (Kho tri thức bài báo kiểm chứng)
*Khớp với KnowledgeController.cs hiện có trong backend/core-api*
- **Query Params** (BUG-31): `modelClass` (string, optional), `search` (string, optional), `isApproved` (bool, chuyên gia và Admin), `page` (int ≥ 1, optional), `pageSize` (1–200, mặc định 50 khi có `page`).
  - Có `page`: trả đúng trang, thứ tự cố định (mới nhất trước, cùng thời điểm thì theo `id`). Sai giá trị → `400`.
  - Không có `page`: chuyên gia và Admin nhận đủ (trang Duyệt tri thức dùng); khách / nông dân tối đa 500 dòng mới nhất.
  - Header `X-Total-Count`: tổng số dòng khớp bộ lọc (trước khi cắt trang). Rate limit `public_api_policy`.
- **Response Body (`200 OK`)**:
  ```json
  {
    "total": 5,
    "sources": [
      {
        "id": "0f801a5b-9ad7-40fa-ba30-efe06296910f",
        "model_class": "Tomato___Late_blight",
        "organization": "Trung tâm Khuyến nông Quốc gia",
        "source_title": "Một số loại bệnh hại trên cây cà chua và biện pháp phòng trừ",
        "source_url": "https://khuyennongvn.gov.vn/...",
        "evidence_text": "Bệnh sương mai do nấm Phytopthora infestans gây ra...",
        "unit_type": "SUMMARY",
        "is_verbatim": false,
        "is_manual_approved": true,
        "source_quality": "Cao (Đại học/Khuyến nông)"
      }
    ]
  }
  ```

---

### 3.4. `GET /api/v1/medicines/search` (Tra cứu Danh mục Thuốc BVTV cho Agent MCP & Store)
*Giao ước Ngày Đầu Tiên (Day 1 Contract) phục vụ công cụ `query_pesticide_store` của FastMCP Server*
- **Query Params**: 
  - `diseaseCode` (string, optional, ví dụ `Tomato___Late_blight`)
  - `requireRainResistant` (boolean, optional, mặc định `false`)
  - `allowedOnly` (boolean, optional, mặc định `true`). `false` chỉ dành cho Admin (JWT role `ADMIN`), không có quyền thì `403`.
  - `page` (int ≥ 1, optional), `pageSize` (1–200, mặc định 50 khi có `page`) (BUG-34). Không có `page` thì trả đủ như trước. Phản hồi thêm `page`, `page_size` (`null` khi không phân trang); `total` luôn là tổng trước khi cắt trang. `id` là số nguyên.
- **Rate limit**: `PUBLIC_API_RATE_LIMIT_PER_MINUTE` (mặc định 60 request/phút/IP), vượt thì `429`. Agent gửi `X-Internal-Key` hợp lệ nên không bị tính chung vào giới hạn này (áp dụng cả Mục 3.9).
- **Lỗi CSDL ở Production**: `503`. `is_fallback: true` chỉ xuất hiện khi chạy Development hoặc `ENABLE_DEV_FALLBACK=true`, nghĩa là danh mục mẫu, không phải kho thật.
- **Response Body (`200 OK`)**:
  ```json
  {
    "total": 3,
    "disease_code": "Tomato___Late_blight",
    "is_fallback": false,
    "items": [
      {
        "id": 1,
        "name": "Ridomil Gold 68WG",
        "active_ingredient": "Metalaxyl-M 40g/kg + Mancozeb 640g/kg",
        "medicine_type": "Hóa học",
        "price": 65000,
        "dosage_instruction": "Pha 50g cho bình 16L nước, phun ướt đều mặt lá khi bệnh chớm xuất hiện",
        "phi_days": 7,
        "is_allowed": true,
        "rain_resistant": true,
        "stock_quantity": 150,
        "image_url": ""
      },
      {
        "id": 2,
        "name": "Antracol 70WP",
        "active_ingredient": "Propineb 700g/kg + Kẽm (Zn++)",
        "medicine_type": "Hóa học",
        "price": 45000,
        "dosage_instruction": "Pha 40-50g cho bình 16L nước, phun phòng trừ mốc sương và thán thư",
        "phi_days": 7,
        "is_allowed": true,
        "rain_resistant": false,
        "stock_quantity": 120,
        "image_url": ""
      },
      {
        "id": 3,
        "name": "Chế phẩm sinh học Trichoderma Bacillus",
        "active_ingredient": "Trichoderma spp. (10^9 CFU/g) + Bacillus subtilis",
        "medicine_type": "Sinh học",
        "price": 55000,
        "dosage_instruction": "Pha 30g cho bình 16L nước hoặc tưới gốc đối kháng nấm bệnh",
        "phi_days": 0,
        "is_allowed": true,
        "rain_resistant": true,
        "stock_quantity": 200,
        "image_url": ""
      }
    ]
  }
  ```

---

  *(Lưu ý về URL ảnh (BUG-37): `image_url` có thể là chuỗi rỗng khi sản phẩm chưa có ảnh; 4 thuốc mẫu trong seed hiện để rỗng vì chưa có ảnh thật (trước đây trỏ tới `/images/products/*.png` không tồn tại, nginx trả trang HTML nên hiện ảnh vỡ). URL đầy đủ `http(s)://...` được trả nguyên; đường dẫn tương đối (vd. `/lavitree-diagnoses/products/x.png` khi ảnh nằm trong MinIO) được Core tiền tố `MINIO_PUBLIC_URL`. Client chỉ hiển thị URL `http(s)`; rỗng hoặc tải lỗi thì hiện icon theo loại thuốc. Admin đặt ảnh qua trang Kho thuốc (`image_url` trong `POST`/`PATCH /api/v1/medicines`). nginx trả `404` cho file không tồn tại dưới `/images/` và `/assets/`).*

---

### 3.4.0. `PATCH /api/v1/medicines/{id}` (Cập nhật Tồn kho & Giấy phép Thuốc BVTV — RBAC Admin)
- **Headers**: `Authorization: Bearer <Admin_JWT>`
- **Request Body (`application/json`)**:
  ```json
  {
    "price": 68000,
    "stock_quantity": 120,
    "phi_days": 7,
    "is_allowed": true
  }
  ```
- **Quy tắc Nghiệp vụ**:
  - Chỉ tài khoản có Role `ADMIN` mới được quyền cập nhật. Nông dân (`FARMER`) bị chặn với `403 Forbidden`.
  - Hỗ trợ cập nhật từng trường lẻ (partial update: giá, tồn kho, số ngày cách ly PHI, trạng thái cho phép lưu hành).
  - `description`: thay phần mô tả, giữ nguyên liều bao bì. Liều là việc của chuyên gia nên gửi `dosage_instruction` hoặc `usage_profile` → `400` (xem mục 3.4.0c).
- **Response Body (`200 OK`)**:
  ```json
  {
    "id": 1,
    "name": "Ridomil Gold 68WG",
    "price": 68000,
    "stock_quantity": 120,
    "phi_days": 7,
    "is_allowed": true,
    "updated_at": "2026-11-08T08:00:00Z"
  }
  ```

---

### 3.4.0a. `GET /api/v1/medicines/{id}` (Chi tiết sản phẩm & danh mục bệnh áp dụng — TASK-21)
- **Headers**: Không bắt buộc (cho phép ẩn danh; nếu có `Admin_JWT` thì xem được sản phẩm bị ẩn / dừng lưu hành).
- **Quy tắc Nghiệp vụ**:
  - Người dùng ẩn danh/nông dân chỉ xem được sản phẩm `is_allowed = true`. Hàng `NOT_SOLD` ("Chỉ tham khảo") vẫn xem được để tra liều, chỉ không mua được. Trả về `404 Not Found` nếu sản phẩm bị dừng bán hoặc không tìm thấy.
  - Chuyên gia (`EXPERT`) và quản trị viên (`ADMIN`) xem được toàn bộ thông số, bao gồm `target_diseases` (danh sách `class_code`) và mảng đối tượng `diseases` (`class_code`, `plant_name`, `disease_name`).
- **Response Body (`200 OK`)**:
  ```json
  {
    "id": 1,
    "name": "Ridomil Gold 68WG",
    "medicine_type": "Hóa học",
    "active_ingredient": "Metalaxyl-M 40g/kg + Mancozeb 640g/kg",
    "price": 68000,
    "dosage_instruction": "Pha 50g cho bình 16 lít nước. Phun ướt đều tán lá...",
    "phi_days": 7,
    "is_allowed": true,
    "stock_quantity": 120,
    "availability": "IN_STOCK",
    "info_source_url": "https://syngenta.com.vn/ridomil-gold",
    "image_url": "https://...",
    "usage_profile": { ... },
    "target_diseases": ["Tomato___Late_blight"],
    "diseases": [
      {
        "class_code": "Tomato___Late_blight",
        "plant_name": "Cà chua",
        "disease_name": "Bệnh mốc sương"
      }
    ]
  }
  ```

---

### 3.4.0b. `GET /api/v1/medicines/{id}/evidence` (Bằng chứng trích dẫn bài báo gắn với sản phẩm — TASK-21)
- **Headers**: Không bắt buộc (cho phép ẩn danh).
- **Query Parameters**:
  - `diseaseCode` (string, optional): Lọc bằng chứng theo mã bệnh `model_class`.
- **Quy tắc Nghiệp vụ**:
  - Truy xuất các đoạn trích từ bảng `ProductSuggestions` liên kết với `ProductId = id` và có `KnowledgeSource` tương ứng.
  - Nông dân chỉ thấy các đoạn trích từ bài viết đã được Admin duyệt (`KnowledgeSource.IsApproved = true`).
  - Chuyên gia (`EXPERT`) và quản trị viên (`ADMIN`) thấy cả đoạn trích chưa duyệt (kèm trường `is_approved = false` để hiển thị nhãn cảnh báo).
  - Trả về danh sách đã sắp xếp theo bệnh, trạng thái duyệt và ngày xuất bản.
- **Response Body (`200 OK`)**:
  ```json
  [
    {
      "suggestion_id": 42,
      "knowledge_source_id": "c1f7a83b-9a2e-4b6a-81a1-8d4e9f123456",
      "model_class": "Tomato___Late_blight",
      "plant_name": "Cà chua",
      "disease_name": "Bệnh mốc sương",
      "mention_text": "Ridomil Gold 68WG",
      "unit_type": "TREATMENT",
      "evidence_text": "Phun luân phiên Ridomil Gold 68WG với liều 50g/bình 16 lít...",
      "is_verbatim": true,
      "source_url": "https://khuyennongvn.gov.vn/bai-viet",
      "source_title": "Kỹ thuật canh tác và bảo vệ thực vật cà chua",
      "organization": "Trung tâm Khuyến nông Quốc gia",
      "published_date": "2025-06-15",
      "is_approved": true,
      "status": "LINKED"
    }
  ]
  ```

---

### 3.4.0c. Liều dùng theo cây / bệnh (`ProductUsageRules` — TASK-22, chuyển hẳn sang bảng ở TASK-29)
*Mỗi liều là một dòng riêng. Không còn lưu `disease_rules` / `plant_rules` lồng trong `Products.UsageProfile`.*

- **Hai loại liều**:
  - `scope = "plant"` (`disease_id = null`): **liều chung** của vật tư cho một cây. Mọi bệnh của cây dùng liều này.
  - `scope = "disease"`: **liều riêng** (ngoại lệ) cho một bệnh, bệnh phải thuộc đúng cây đó.
- **Ràng buộc**: mỗi (vật tư, cây) có tối đa 1 liều chung; mỗi (vật tư, bệnh) có tối đa 1 liều riêng (chỉ mục duy nhất, bỏ qua dòng đã xóa mềm).
- **Thứ tự lấy liều cho một bệnh** (backend, `UsageRuleResolver`): liều riêng của bệnh → liều chung của cây → không có thì client hiển thị phiếu bao bì của sản phẩm (`usage_profile` phẳng + `dosage_instruction`), kèm ghi chú "liều chung của sản phẩm".
- **Bản xem trong sản phẩm**: `GET /medicines/{id}`, `GET /medicines/search`, `PATCH /medicines/{id}` trả `usage_profile` = phiếu bao bì + 2 từ điển **chỉ đọc**, giữ hình dạng cũ để web không phải đổi cách đọc:
  ```json
  "usage_profile": {
    "dose_amount": 20, "dose_unit": "g", "water_liters": 16,
    "plant_rules":   { "Cà chua": { "rule_id": 12, "scope": "plant", "plant_name": "Cà chua", "dosage_instruction": "...", "usage_profile": { }, "source_url": null, "is_verified": false } },
    "disease_rules": { "Tomato___Late_blight": { "rule_id": 12, "scope": "plant", "...": "..." } }
  }
  ```
  `disease_rules` liệt kê liều **đang áp dụng** cho từng bệnh đã gắn (`scope` cho biết là liều cây hay liều riêng). Gửi lại 2 từ điển này trong `PATCH /medicines/{id}` thì server **bỏ qua**; sửa liều bằng các endpoint dưới đây.
- **Liều phân giải trực tiếp theo bệnh (`resolved_usage` — TASK-32)**: Khi gọi `GET /api/v1/medicines/search?diseaseCode=...`, mỗi item trả thêm trường cộng thêm `resolved_usage` (bỏ qua khỏi JSON khi không truyền `diseaseCode`, giữ nguyên `dosage_instruction` bao bì cho Store/Admin):
  ```json
  "resolved_usage": {
    "scope": "DISEASE | PLANT | PACKAGE | NONE",
    "plant_name": "Cà chua",
    "dosage_instruction": "<liều đã phân giải theo thứ tự DISEASE → PLANT → PACKAGE>",
    "dose_text": "<từ UsageProfile.dose_text hoặc ghép số pha>",
    "method": "<cách dùng>",
    "time_of_day": ["Sáng sớm", "Chiều mát"],
    "source_url": "https://...",
    "is_verified": true
  }
  ```

#### 1. `GET /api/v1/medicines/{id}/usage-rules`
- **Headers**: `Authorization: Bearer <jwt_token>` (`EXPERT` hoặc `ADMIN`, policy `ExpertOrAdmin`). **Chỉ đọc**, không ghi DB.
- **Response Body (`200 OK`)**, sắp theo cây → liều chung trước → tên bệnh:
  ```json
  [
    {
      "id": 12, "product_id": 3, "scope": "plant",
      "plant_id": 3, "plant_name": "Cà chua",
      "disease_id": null, "class_code": null, "disease_name": null,
      "dosage_instruction": "Với cây cà chua, dùng ...",
      "profile": { "dose_amount": 40, "dose_unit": "ml", "water_liters": 25, "interval_days": { "min": 10, "max": 15 } },
      "action_group": null, "source_url": "https://...",
      "is_verified": false, "verified_by": null, "verified_at": null, "updated_at": "2026-11-24T11:30:00Z"
    }
  ]
  ```

#### 2. `POST /api/v1/medicines/{id}/usage-rules`
- **Headers**: `Authorization: Bearer <jwt_token>` (chỉ `EXPERT`, policy `ExpertOnly`).
- **Request Body**:
  - Liều chung của cây: `{ "plant_name": "Cà chua", "dosage_instruction": "...", "profile": { ... }, "source_url": "..." }` (hoặc `plant_id`). Tên cây so khớp bỏ tiền tố "Cây", không phân biệt hoa thường.
  - Liều riêng của bệnh: `{ "class_code": "Tomato___Late_blight", "dosage_instruction": "...", "profile": { ... } }` (cây lấy theo bệnh).
- **Lỗi**: `400` khi không xác định được cây, bệnh không thuộc cây, liều trống (không có chữ và không có thông số), phiếu sai giới hạn, link không phải http(s); `409` khi đã có liều cùng loại (hãy `PATCH`). Phiếu phải có liều (`dose_amount` + `dose_unit`, `dose_per_area`, hoặc `dose_text` có con số), thiếu → `400`.
- **Lưu là dùng**: không còn bước duyệt. Dòng mới có `is_verified = true`, `verified_by` = email chuyên gia, `verified_at` = lúc lưu, và ghi nhật ký `DOSE_SAVE`.
- **Response**: `201 Created` + dòng vừa tạo (dạng như mục 1).

#### 3. `PATCH /api/v1/medicines/{id}/usage-rules/{ruleId}`
- **Headers**: `Authorization: Bearer <jwt_token>` (chỉ `EXPERT`, policy `ExpertOnly`).
- **Request Body**: `{ "dosage_instruction": "...", "profile": { ... }, "action_group": "FRAC 4", "source_url": "..." }`. Trường không gửi = giữ nguyên; `dosage_instruction: ""` = xóa đoạn chữ. Liều trở thành trống → `400`.
- **Chỉ sửa đúng dòng này**, lưu là dùng như mục 2. Liều cũ có `is_verified = false` cũng được bật khi chuyên gia lưu lại.

#### 4. `PUT /api/v1/medicines/{id}/package-dose`
- **Headers**: `Authorization: Bearer <jwt_token>` (chỉ `EXPERT`, policy `ExpertOnly`).
- **Request Body**: `{ "dosage_instruction": "...", "usage_profile": { ... } }`: liều chung của sản phẩm theo nhãn, bao bì. Cả hai trống = xóa. Phiếu không có liều → `400`.
- Mô tả sản phẩm nằm chung cột nhưng do quản trị viên sửa: API này chỉ thay phần liều. Ngược lại `PATCH /medicines/{id}` chỉ nhận `description`; gửi `dosage_instruction` hoặc `usage_profile` → `400`.

#### 5. `DELETE /api/v1/medicines/{id}/usage-rules/{ruleId}`
- **Headers**: `Authorization: Bearer <jwt_token>` (chỉ `EXPERT`, policy `ExpertOnly`).
- **Mô tả**: Xóa mềm đúng một liều. Xóa liều riêng → bệnh quay về liều chung của cây; xóa liều chung → các bệnh của cây dùng phiếu bao bì.
- **Response**: `204 No Content`.

#### 6. Gắn gợi ý vật tư — `POST /api/v1/knowledge/product-suggestions/{id}/link` (phần liều)
Body giữ nguyên `{ product_id, dosage_instruction?, usage_profile?, source_url? }`. Khi có liều:
- cây của bệnh **chưa có liều chung** → tạo liều chung cho cây;
- liều gửi lên **giống** liều chung (cùng chữ + cùng phiếu) → không tạo gì, bệnh dùng liều cây;
- liều gửi lên **khác** → tạo (hoặc sửa) liều riêng cho đúng bệnh đó; không đụng bệnh khác.

---

### 3.4.1. `GET /api/v1/diseases` (Danh mục Sổ tay Bệnh học & Cây trồng)
*Phục vụ màn hình W-02 / M-06 Sổ tay Bệnh học 14 loài cây & 40 mục chẩn đoán chuẩn Khuyến nông (38 lớp AI + 2 lớp sổ tay bổ trợ, gồm cả lớp cây khỏe)*
- **Query Params**: `plantId` (int, optional), `keyword` (string, optional — lọc theo tên tiếng Việt hoặc mã lớp)
- *(Lưu ý tuần tự hóa)*: `DiseasesController` hiện trả đối tượng ẩn danh dạng **camelCase** (`id`, `classCode`, `plantName`, `commonNameVi`, `pathogenType`, `pathogenName`, `approvedKnowledgeCount`, `handbookStatus`, `severityLevel`, `symptoms`, `prevention`). Client nên đọc linh hoạt cả camelCase và snake_case.
- **Response Body (`200 OK`)**:
  ```json
  [
    {
      "id": 1,
      "plant_id": 1,
      "plant_name": "Táo",
      "class_code": "Apple___Apple_scab",
      "common_name_vi": "Bệnh vảy táo (Scab)",
      "pathogen_type": "Nấm",
      "pathogen_name": "Venturia inaequalis",
      "approved_knowledge_count": 6,
      "symptoms": "Vết bệnh hình tròn màu ô liu hoặc nâu nhung trên mặt lá...",
      "prevention": "Thu gom lá rụng, cắt tỉa cành thông thoáng, phun thuốc phòng định kỳ.",
      "severity_level": 2
    }
  ]
  ```

### 3.4.2. `GET /api/v1/diseases/by-class/{classCode}` (Chi tiết bệnh học theo mã lớp AI)
*Tra cứu chi tiết phác đồ IPM và danh mục thuốc đặc trị theo mã class Model AI (ví dụ `Tomato___Late_blight`)*
- **Response Body (`200 OK`)**:
  ```json
  {
    "id": 10,
    "plant_name": "Cà chua",
    "class_code": "Tomato___Late_blight",
    "common_name_vi": "Bệnh mốc sương (Late blight)",
    "pathogen_type": "Nấm",
    "pathogen_name": "Phytophthora infestans",
    "symptoms": "Vết bệnh úng nước màu nâu xám trên mép lá, mặt dưới có lớp mốc trắng...",
    "capture_tip": "Chụp cận cảnh 15–20cm, giữ lá chiếm từ 70% khung hình trở lên...",
    "prevention": "Chọn giống kháng, trồng luống cao thoát nước, luân canh cây trồng khác họ cà.",
    "severity_level": 3,
    "treatment_plans": [
      {
        "step_order": 1,
        "action_title": "Biện pháp Canh tác & Cơ học",
        "instructions": "Cắt tỉa lá bệnh, tiêu hủy xa vườn.",
        "isolation_days": null
      }
    ],
    "products": [
      {
        "id": 1,
        "name": "Ridomil Gold 68WG",
        "active_ingredient": "Metalaxyl-M 40g/kg + Mancozeb 640g/kg",
        "price": 65000,
        "image_url": "https://...",
        "dosage_instruction": "Pha 50g cho bình 16 lít nước"
      }
    ]
  }
  ```

### 3.4.3. `PATCH /api/v1/diseases/{id}` (Cập nhật Tác nhân & Tên khoa học Bệnh học - ExpertOrAdmin - TASK-20)
*Cho phép Quản trị viên cập nhật phân loại tác nhân và tên khoa học chuẩn Latin từ các nghiên cứu/bài báo đã kiểm duyệt.*
- **Headers**: `Authorization: Bearer <jwt_token>` (`EXPERT` hoặc `ADMIN`, policy `ExpertOrAdmin`)
- **Request Body**:
  ```json
  {
    "pathogen_type": "Nấm",
    "pathogen_name": "Phytophthora infestans"
  }
  ```
  *Ràng buộc*:
  - `pathogen_type`: Bắt buộc. Chỉ chấp nhận một trong 5 giá trị: `"Nấm"`, `"Vi khuẩn"`, `"Virus"`, `"Nhện hại"`, `"Khỏe mạnh"`.
  - `pathogen_name`: Chuỗi ký tự tối đa 200 ký tự, không chứa `<` hoặc `>`, chuỗi rỗng chuyển thành `null`.
- **Response Body (`200 OK`)**:
  ```json
  {
    "id": 10,
    "class_code": "Tomato___Late_blight",
    "plant_name": "Cà chua",
    "common_name_vi": "Bệnh mốc sương (Late blight)",
    "pathogen_type": "Nấm",
    "pathogen_name": "Phytophthora infestans",
    "updated_at": "2026-11-22T00:30:00Z"
  }
  ```
- **Error Responses**:
  - `400 Bad Request`: `pathogen_type` không hợp lệ hoặc `pathogen_name` chứa ký tự nguy hiểm / vượt quá 200 ký tự.
  - `401 Unauthorized` / `403 Forbidden`: Người dùng không phải chuyên gia hoặc quản trị viên.
  - `404 Not Found`: Không tìm thấy bệnh với `id` yêu cầu.

---

### 3.5. `POST /api/v1/auth/register` & `POST /api/v1/auth/login` (Xác thực JWT Nông dân & Admin)
- **POST `/api/v1/auth/register`**:
  - Request: `{ "email": "farmer@lavitree.vn", "password": "secure_password", "full_name": "Nguyễn Văn Nông", "phone_number": "0987654321" }`
  - *(Tính tương thích hai chiều)*: Trường số điện thoại hỗ trợ đồng thời cả hai khóa JSON `phone` và `phone_number`. Số điện thoại di động Việt Nam gồm 10 chữ số (đầu số 03, 05, 07, 08, 09).
  - Response (`201 Created`):
    ```json
    {
      "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
      "token_type": "Bearer",
      "expires_in": 604800,
      "user": {
        "id": "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
        "email": "farmer@lavitree.vn",
        "full_name": "Nguyễn Văn Nông",
        "phone": "0987654321",
        "phone_number": "0987654321",
        "role": "FARMER"
      }
    }
    ```
- **POST `/api/v1/auth/login`**:
  - Request: `{ "email": "farmer@lavitree.vn", "password": "secure_password" }`
  - Response (`200 OK`): Cấu trúc token tương tự register.

---

---

### 3.6. `POST /api/v1/orders` (Tạo đơn hàng Vật tư Nông nghiệp - COD)
- **Headers**: `Authorization: Bearer <jwt_token>` (Bắt buộc; trích xuất `userId` từ token claims).
- **Request Body (`application/json`)**:
  ```json
  {
    "items": [
      { "product_id": 1, "quantity": 2 },
      { "product_id": 3, "quantity": 1 }
    ],
    "shipping_address": "Xã Nghĩa Bình, Huyện Nghĩa Hưng, Nam Định",
    "phone_number": "0987654321",
    "payment_method": "COD"
  }
  ```
- **Quy tắc Nghiệp vụ & Bảo mật**:
  - Backend Core API **tự truy vấn bảng `Products`** để tính lại đơn giá và tổng tiền, **kiểm tra `IsAllowed == true`** (từ chối bán thuốc bị cấm).
  - Tuyệt đối không nhận giá tiền (`price`) từ Client hay Agent gửi lên.
- **Response Body (`201 Created`)**:
  ```json
  {
    "order_id": "ord-778899aa",
    "total_amount": 185000,
    "payment_method": "COD",
    "order_status": "Pending",
    "receiver_name": "Nguyễn Văn Nông Dân",
    "notes": "Giao vào sáng sớm trước khi ra đồng",
    "created_at": "2026-10-31T14:30:00Z"
  }
  ```

---

### 3.6.1. `GET /api/v1/orders` (Lịch sử Đơn hàng Cá nhân)
- **Headers**: `Authorization: Bearer <jwt_token>` (Bắt buộc; trích xuất `userId` từ token claims).
- **Quy tắc Bảo mật**: Chỉ trả về danh sách đơn hàng do chính tài khoản đó tạo, ngăn chặn rò rỉ dữ liệu giữa các nông dân.
- **Response Body (`200 OK`)**:
  ```json
  [
    {
      "order_id": "ord-778899aa",
      "total_amount": 185000,
      "order_status": "Pending",
      "payment_method": "COD",
      "receiver_name": "Nguyễn Văn Nông Dân",
      "shipping_address": "Xã Nghĩa Bình, Huyện Nghĩa Hưng, Nam Định",
      "phone_number": "0987654321",
      "notes": "Giao vào sáng sớm trước khi ra đồng",
      "created_at": "2026-10-31T14:30:00Z",
      "items": [
        {
          "product_id": 1,
          "product_name": "Ridomil Gold 68WG",
          "quantity": 2,
          "unit_price": 65000,
          "total_price": 130000
        }
      ]
    }
  ]
  ```
  *(Ghi chú: `total_price` = `unit_price × quantity`, backend tính).*

---

### 3.6.2. `GET /api/v1/orders/{id}` (Chi tiết Đơn hàng & Chống IDOR)
- **Headers**: `Authorization: Bearer <jwt_token>`
- **Path Parameter**: `id` (GUID đầy đủ hoặc mã ngắn `ord-` + 8–36 ký tự hex/dấu gạch, ví dụ `ord-778899aa`). Ký tự khác (như `%`, `_`) → `404`. Mã ngắn của người không phải Admin chỉ được tìm trong đơn của chính họ.
- **Quy tắc Bảo mật**:
  - Chống IDOR: Nếu đơn hàng không thuộc về người dùng đang đăng nhập và người dùng không phải ADMIN $\rightarrow$ Trả về `403 Forbidden` (hoặc `404 Not Found`).
  - Lọc trực tiếp qua điều kiện SQL với độ dài tối thiểu $\ge 8$ ký tự, loại bỏ hoàn toàn việc nạp toàn bộ bảng lên bộ nhớ RAM.
- **Response Body (`200 OK`)**:
  ```json
  {
    "order_id": "ord-778899aa",
    "total_amount": 185000,
    "order_status": "Pending",
    "payment_method": "COD",
    "receiver_name": "Nguyễn Văn Nông Dân",
    "shipping_address": "Xã Nghĩa Bình, Huyện Nghĩa Hưng, Nam Định",
    "phone_number": "0987654321",
    "notes": "Giao vào sáng sớm trước khi ra đồng",
    "created_at": "2026-10-31T14:30:00Z",
    "items": [
      {
        "product_id": 1,
        "product_name": "Ridomil Gold 68WG",
        "quantity": 2,
        "unit_price": 65000,
        "total_price": 130000
      }
    ]
  }
  ```
  *(Ghi chú: `total_price` = `unit_price × quantity`, backend tính).*

### 3.6.3. `GET /api/v1/orders/admin` (Admin: Toàn bộ đơn hàng của mọi người dùng)
- **Headers**: `Authorization: Bearer <jwt_token>` (chỉ `ADMIN`, chính sách `AdminOnly`; người khác → `403`).
- **Query (tùy chọn)**: `status` (`PENDING` | `CONFIRMED` | `SHIPPING` | `COMPLETED` | `CANCELLED` | `ALL`, không phân biệt hoa thường), `search` (tìm theo mã đơn `ord-xxxxxxxx`, tên người nhận, SĐT, địa chỉ, tên hoặc email tài khoản đặt), `from` + `to` (`YYYY-MM-DD`, phải có cả hai; lọc theo **ngày đặt tính giờ Việt Nam**, bao gồm cả hai đầu, tối đa 366 ngày — cùng quy ước với `GET /admin/stats/overview` mục 3.15, để phễu đơn hàng mở sang đúng tập đơn). Sai định dạng, thiếu một đầu, `from > to` hoặc quá 366 ngày → `400` `{ "detail": "<lý do tiếng Việt>" }`.
- **Response (`200 OK`)**: mảng đơn, mới nhất trước. Mỗi phần tử giống mục 3.6.2 và có thêm `user_id`, `customer_name`, `customer_email`, `customer_phone`. Các trường thêm này **chỉ có giá trị ở endpoint Admin**; `GET /orders` và `GET /orders/{id}` trả `null`. Riêng `updated_at` (lần đổi trạng thái gần nhất, `null` nếu chưa đổi) có ở cả 4 endpoint đơn hàng.
- *Hiện chưa phân trang; khi số đơn lớn cần thêm `page` / `page_size`.*

### 3.6.4. `PATCH /api/v1/orders/{id}/status` (Admin: Cập nhật trạng thái đơn)
- **Headers**: `Authorization: Bearer <jwt_token>` (chỉ `ADMIN`).
- **Path**: `id` như mục 3.6.2. Mã ngắn trùng nhiều đơn → `409`.
- **Request Body**: `{ "status": "CONFIRMED" }`
- **Luồng trạng thái hợp lệ** (khác luồng → `400`; trùng trạng thái hiện tại → `200` không đổi gì):
  - `PENDING` → `CONFIRMED` | `SHIPPING` | `CANCELLED`
  - `CONFIRMED` → `SHIPPING` | `CANCELLED`
  - `SHIPPING` → `COMPLETED` | `CANCELLED`
  - `COMPLETED`, `CANCELLED`: trạng thái cuối, không đổi được nữa.
- **Hủy đơn**: hoàn trả tồn kho (`StockQuantity + quantity`) cho từng sản phẩm, **cùng transaction** với việc đổi trạng thái.
- **Đồng thời**: chỉ cập nhật khi đơn vẫn ở trạng thái vừa đọc. Hai Admin cùng thao tác thì người sau nhận `409` (kho không bị cộng hoàn 2 lần).
- **Response (`200 OK`)**: đơn sau cập nhật, cùng dạng mục 3.6.3. Trạng thái lưu dạng chữ hoa. Đơn cũ có thể còn `"Pending"`; client so sánh không phân biệt hoa thường.

### 3.6.5. `POST /api/v1/orders/{id}/cancel` (Người dùng tự hủy đơn của mình)
- **Headers**: `Authorization: Bearer <jwt_token>` (mọi tài khoản đã đăng nhập; chỉ hủy được **đơn của chính mình**, kể cả Admin).
- **Path**: `id` như mục 3.6.2. Không có Request Body.
- **Điều kiện**: đơn đang `PENDING` (không phân biệt hoa thường). Hoàn trả tồn kho cùng transaction, cập nhật có điều kiện như mục 3.6.4.
- **Mã lỗi**:
  - `404`: không có đơn, hoặc đơn của người khác (không phân biệt hai trường hợp để không lộ đơn có tồn tại).
  - `409`: đơn đã hủy trước đó; cửa hàng đã xác nhận / đang giao / đã giao (`detail` hướng dẫn liên hệ cửa hàng, kèm `order_status`); hoặc đơn vừa bị đổi trạng thái đồng thời; hoặc mã ngắn trùng nhiều đơn.
- **Response (`200 OK`)**: đơn sau khi hủy, cùng dạng mục 3.6.2 (`order_status: "CANCELLED"`, có `updated_at`).
- *Chưa lưu lý do hủy (bảng `Orders` chưa có cột này).*

---

### 3.7. `PATCH /api/v1/knowledge/sources/{id}/approve` & `PATCH /api/v1/knowledge/sources/approve-batch` (Duyệt Nguồn Tri thức Đơn lẻ & Hàng loạt - HITL)
- **Headers**: `Authorization: Bearer <jwt_token>` (`EXPERT` hoặc `ADMIN`, policy `ExpertOrAdmin`).
- **Endpoint duyệt 1 bài**: `PATCH /api/v1/knowledge/sources/{id}/approve`
  - **Request Body (`application/json`)**:
    ```json
    {
      "is_approved": true,
      "reviewer_notes": "Đã đối chiếu hoạt chất hợp lệ theo Thông tư Cục BVTV"
    }
    ```
  - **Response Body (`200 OK`)**:
    ```json
    {
      "source_id": "0f801a5b-9ad7-40fa-ba30-efe06296910f",
      "is_manual_approved": true,
      "updated_at": "2026-10-31T14:35:00Z"
    }
    ```
- **Endpoint duyệt hàng loạt (Bulk Approve)**: `PATCH /api/v1/knowledge/sources/approve-batch`
  - *Mục đích*: Cho phép Admin chọn nhiều bài viết (hoặc duyệt toàn bộ bài của 5 bệnh demo hạt nhân) chỉ trong 1 cú click.
  - **Request Body (`application/json`)**:
    ```json
    {
      "source_ids": [
        "0f801a5b-9ad7-40fa-ba30-efe06296910f",
        "11111111-2222-3333-4444-555555555555"
      ],
      "is_approved": true,
      "reviewer_notes": "Duyệt hàng loạt bài viết chuẩn cho 5 bệnh demo hạt nhân"
    }
    ```
  - **Response Body (`200 OK`)**:
    ```json
    {
      "approved_count": 2,
      "status": "success",
      "updated_at": "2026-10-31T14:35:00Z"
    }
    ```
- **Bỏ duyệt**: Gửi `"is_approved": false` (đơn lẻ hoặc hàng loạt) để ngừng dùng bài trong RAG mà không xóa.
- **Cơ chế Đồng bộ RAG**: Sau khi cập nhật `IsManualApproved` (duyệt hoặc bỏ duyệt) trong PostgreSQL, Core API tự động gửi webhook nội bộ `POST http://agent-service:8001/internal/reindex` để Agent tái tạo vector ChromaDB và chỉ mục BM25 ở luồng nền (Mục 4.3).

---

### 3.8. `POST /api/v1/diagnose/{id}/request-expert` (Chuyển ca bệnh khó cho Chuyên gia / Bác sĩ)
- **Headers**: `Authorization: Bearer <jwt_token>`
- **Request Body (`application/json`)**:
  ```json
  {
    "farmer_notes": "Vết bệnh lan nhanh dù đã cắt tỉa lá và cách ly"
  }
  ```
- **Quy tắc**:
  - Chỉ chủ ca khám hoặc Admin được gửi; người khác nhận `403`.
  - `farmer_notes` tùy chọn, tối đa 2000 ký tự. Mô tả được **nối thêm** vào `Notes` sau dòng `[Gửi Bác sĩ]:`, không ghi đè ghi chú lúc khám và không đụng `ExpertNotes`. Tổng `Notes` vượt 4000 ký tự → `400`.
- **Response Body (`200 OK`)**:
  ```json
  {
    "diagnosis_id": "a1b2c3d4-...",
    "requires_expert": true,
    "farmer_notes": "Lá cà chua có đốm đen\n\n[Gửi Bác sĩ]: Vết bệnh lan nhanh dù đã cắt tỉa lá và cách ly",
    "message": "Đã gửi thông tin ca bệnh tới Bác sĩ Cây trồng phụ trách khu vực."
  }
  ```

---

### 3.8.1. `GET /api/v1/diagnose/escalations` (Danh sách Ca bệnh cần Thẩm định — ExpertOrAdmin)
- **Headers**: `Authorization: Bearer <jwt_token>` (`EXPERT` hoặc `ADMIN`, policy `ExpertOrAdmin`).
- **Quy tắc Bảo mật**:
  - Yêu cầu xác thực bắt buộc: Chưa đăng nhập trả về `401 Unauthorized`.
  - Tài khoản không có vai trò chuyên gia hoặc quản trị viên trả về `403 Forbidden`.
- **Response Body (`200 OK`)**:
  ```json
  [
    {
      "id": "a1b2c3d4-...",
      "user_id": "u1v2...",
      "farmer_name": "Nguyễn Văn Nông Dân",
      "disease_name": "Bệnh mốc sương cà chua",
      "confidence": 0.65,
      "image_url": "/lavitree-diagnoses/images/leaf.jpg",
      "notes": "Vết bệnh lan nhanh dù đã cắt tỉa lá và cách ly",
      "expert_notes": null,
      "requires_expert": true,
      "created_at": "2026-11-08T07:00:00Z"
    }
  ]
  ```
- **TASK-44:**
  - Mỗi phần tử có thêm `expertVerdict` (`CORRECT` | `INCORRECT` | `INCONCLUSIVE` | `null`), `expertDiseaseId`, `expertDiseaseName`, `expertClassCode` (JSON thực tế của endpoint này là camelCase).
  - Query lọc, không bắt buộc: `predicted_class` (mã lớp model đoán), `expert_disease_id`, `verdict`. **Có bộ lọc** thì trả mọi ca chưa xóa đã có kết luận khớp lọc (không chỉ ca `RequiresExpert`), dùng cho link "Bảng nhầm lẫn" của tab Nhận diện ảnh. Không có bộ lọc: như cũ.

---

### 3.8.2. `PATCH /api/v1/diagnose/{id}/expert-review` (Bác sĩ Cây trồng Kết luận Ca bệnh)
- **Headers**: `Authorization: Bearer <jwt_token>` (`EXPERT` hoặc `ADMIN`, policy `ExpertOrAdmin`).
- **Request Body (`application/json`)**:
  ```json
  {
    "expert_notes": "Bác sĩ Cây trồng xác nhận mốc sương sớm. Đề xuất phun chế phẩm đối kháng sinh học vào buổi râm mát.",
    "expert_verdict": "INCORRECT",
    "expert_disease_id": 12
  }
  ```
- **TASK-44, kết luận về model (không bắt buộc, client cũ chỉ gửi `expert_notes` vẫn `200`):**
  - `expert_verdict`: `CORRECT` (model đúng) | `INCORRECT` (model sai) | `INCONCLUSIVE` (chưa kết luận được). Không gửi / `null` thì giữ kết luận cũ.
  - `expert_disease_id`: bệnh đúng theo chuyên gia. `INCORRECT` cần **một trong hai**: trường này, hoặc cặp bệnh tự nhập bên dưới.
  - `expert_other_disease` (≤ 150) và `expert_other_plant` (≤ 80): bệnh và cây tự nhập khi danh mục chưa có, phải gửi cả hai. Hồ sơ hiện tên này và lời dặn, `class_code` rỗng, không có thuốc, cách chữa hay nguồn. Không tự thêm vào danh mục bệnh.
  - `400` kèm thông báo tiếng Việt khi: `expert_verdict` lạ; `INCORRECT` thiếu bệnh; gửi cả bệnh trong danh mục lẫn bệnh tự nhập; bệnh tự nhập thiếu tên cây hoặc tên bệnh, quá dài, hoặc đi với kết luận khác `INCORRECT`; mã bệnh không tồn tại; có `expert_disease_id` mà không có `expert_verdict`; `INCORRECT` mà bệnh trùng bệnh model đã đoán.
- **Quy tắc Nghiệp vụ & Bảo mật**:
  - Giới hạn độ dài: `expert_notes` không được rỗng và $\le 2000$ ký tự.
  - Tách biệt lưu trữ: Kết luận được ghi vào cột `ExpertNotes` và thời điểm `ExpertReviewedAt`, **tuyệt đối không ghi đè** vào cột `Notes` (câu hỏi ban đầu của nông dân).
- **Response Body (`200 OK`)**:
  ```json
  {
    "diagnosis_id": "a1b2c3d4-...",
    "expert_notes": "Bác sĩ Cây trồng xác nhận...",
    "expert_reviewed_at": "2026-11-08T08:30:00Z",
    "expert_verdict": "INCORRECT",
    "expert_disease_id": 12,
    "message": "Đã lưu kết luận thẩm định chuyên gia thành công."
  }
  ```

---

### 3.9. `GET /api/v1/weather` (Tra cứu Thời tiết Cục bộ kèm Bộ nhớ đệm 1 Giờ)
*Phục vụ công cụ `check_weather_risk` của FastMCP Agent và màn hình tra cứu của Nông dân*
- **Query Params**:
  - `location` (string, tối đa 120 ký tự, ví dụ `Hà Nam` hoặc `Hà Nội`; bỏ trống thì mặc định `Hà Nam`)
  - `forecastHours` (integer, 1–72, mặc định `12`): số giờ dự báo tính từ hiện tại.
- **Headers**: Tùy chọn `Authorization: Bearer <token>`
- **Cơ chế Hoạt động**:
  - Core API đóng vai trò Reverse Proxy gọi tới dịch vụ khí tượng (OpenWeatherMap API hoặc mock provider).
  - Áp dụng bộ nhớ đệm `IMemoryCache` thời hạn **1 giờ (TTL = 3600s)** theo khóa địa danh chuẩn hóa và `forecastHours`.
  - Dùng OpenWeatherMap Forecast API (mỗi mục cách nhau 3 giờ), lấy lượng mưa cộng dồn và xác suất mưa cao nhất trong khoảng dự báo.
  - Tránh lãng phí quota API bên ngoài và tối ưu độ trễ phản hồi (< 20ms khi cache hit).
- **Response Body (`200 OK`)**:
  ```json
  {
    "location": "Hà Nam",
    "temperature_c": 28.5,
    "humidity_percent": 92,
    "rainfall_probability_percent": 85,
    "rainfall_mm": 20,
    "is_rain": true,
    "risk_level": "HIGH",
    "recommendation": "Thời tiết nhiều mây/mưa ẩm (Xác suất mưa 85%). Nguy cơ rửa trôi thuốc rất cao, tuyệt đối không phun thuốc trừ bệnh không kháng nước.",
    "forecast_hours": 12,
    "is_simulated": false,
    "cached_at": "2026-10-31T14:00:00Z"
  }
  ```
- **Lỗi**:
  - `400`: `location` quá dài hoặc `forecastHours` ngoài khoảng 1–72.
  - `429`: vượt `PUBLIC_API_RATE_LIMIT_PER_MINUTE`.
  - `503`: thiếu khoá hoặc OpenWeatherMap lỗi. Production không trả thời tiết giả; `is_simulated: true` chỉ xuất hiện khi chạy Development hoặc `ENABLE_DEV_FALLBACK=true`.

---

### 3.10. `POST /api/v1/knowledge/ingestions` (Nhập bài báo — Bước 1: Dán văn bản, AI đề xuất đoạn trích & tự điền thông tin bài)
*Chức năng chính của Kho tri thức (TASK-A03, nâng cấp TASK-15). Admin dán văn bản bài báo; hệ thống **không tự tải URL** (không có rủi ro SSRF, đọc được cả bài PDF/trang dựng bằng JavaScript vì Admin tự copy chữ).*
- **Headers**: `Authorization: Bearer <jwt_token>` (`EXPERT` hoặc `ADMIN`, policy `ExpertOrAdmin`).
- **Request Body (`application/json`)**:
  ```json
  {
    "source_url": "https://khuyennongvn.gov.vn/...",
    "article_text": "<toàn bộ chữ của bài báo do Admin copy và dán vào>",
    "model_class": "Tomato___Late_blight", // Tùy chọn (Optional): nếu Admin đã chọn trước
    "source_title": "Một số loại bệnh hại trên cây cà chua", // Tùy chọn (Optional)
    "organization": "Trung tâm Khuyến nông Quốc gia", // Tùy chọn (Optional)
    "published_date": "2023" // Tùy chọn (Optional)
  }
  ```
- **Xử lý phía Core API**:
  1. Kiểm tra: `source_url` là `http/https`; `article_text` dài tối đa 50.000 ký tự.
  2. Tách `article_text` thành các đoạn theo dòng trống, bỏ đoạn quá ngắn (< 40 ký tự), đánh số `P1, P2, …` (tối đa 200 đoạn).
  3. Gọi Agent `POST /internal/knowledge/label-paragraphs` (Mục 4.4) để nhận đề xuất nhãn và trích xuất thông tin bài (`metadata`).
  4. Lưu tạm danh sách đoạn và độ dài bài (`article_length`) trong bộ nhớ (`IMemoryCache`, hết hạn 1 giờ) theo `ingestion_id`. **Không ghi toàn văn vào PostgreSQL.**
- **Response Body (`200 OK`)**:
  ```json
  {
    "ingestion_id": "ing-5f2c9a",
    "expires_at": "2026-11-03T15:00:00Z",
    "article_length": 3450,
    "paragraphs": [
      { "id": "P1", "text": "Bệnh sương mai do nấm Phytophthora infestans gây ra...", "suggested_unit_type": "CAUSE_CONDITIONS" },
      { "id": "P2", "text": "Vết bệnh ban đầu là những đốm xanh xám...", "suggested_unit_type": "SYMPTOMS" },
      { "id": "P3", "text": "Liên hệ tòa soạn...", "suggested_unit_type": null }
    ],
    "suggested_metadata": {
      "model_class": "Tomato___Late_blight",
      "source_title": "Kỹ thuật phòng trừ bệnh mốc sương trên cà chua vụ đông",
      "organization": "Trung tâm Khuyến nông Quốc gia",
      "published_date": "2023"
    },
    "ai_suggestion_available": true,
    "rewritten_dropped_count": 0
  }
  ```
  - Đoạn AI cắt phải đúng chữ của bài (so theo dãy từ và số từng dòng, chỉ cho thiếu phần trong ngoặc). Đoạn khác chữ bị bỏ, số đoạn bỏ ở `rewritten_dropped_count`; nếu mọi đoạn đều khác chữ thì cắt theo quy tắc như khi Agent lỗi.
  - Agent lỗi, trả `503` hoặc không phản hồi (Mục 4.4) → vẫn trả `200` với `suggested_unit_type: null` cho mọi đoạn, `suggested_metadata: null` và `ai_suggestion_available: false`; Admin tự điền thông tin và gán nhãn.

### 3.11. `POST /api/v1/knowledge/ingestions/{ingestion_id}/commit` (Nhập bài báo — Bước 2: Admin duyệt thông tin & tick chọn đoạn = Duyệt)
- **Headers**: `Authorization: Bearer <jwt_token>` (`EXPERT` hoặc `ADMIN`, policy `ExpertOrAdmin`).
- **Request Body (`application/json`)**:
  ```json
  {
    "model_class": "Tomato___Late_blight",
    "source_title": "Kỹ thuật phòng trừ bệnh mốc sương trên cà chua vụ đông",
    "organization": "Trung tâm Khuyến nông Quốc gia",
    "published_date": "2023",
    "selections": [
      { "paragraph_id": "P2", "unit_type": "SYMPTOMS" },
      { "paragraph_id": "P1", "unit_type": "CAUSE_CONDITIONS" }
    ],
    "reviewer_notes": "Đã đối chiếu với bài gốc"
  }
  ```
  - Client chỉ gửi **số đoạn**, không gửi chữ. Core tự lấy chữ từ bản lưu tạm theo `ingestion_id`, nên đoạn được lưu **chắc chắn là nguyên văn**.
- **Quy tắc kiểm tra (Core API)**:
  - `unit_type` thuộc: `SYMPTOMS` | `CAUSE_CONDITIONS` | `PREVENTION` | `TREATMENT` (`SUMMARY` chỉ dành cho dữ liệu cũ, không chọn được ở đây).
  - **Giới hạn trích dẫn hợp lý (TASK-15 / Điều 25 Luật SHTT)**:
    - Trần cứng tối đa **8 đoạn nguyên văn** cho mỗi `source_url` (nâng từ 4 lên 8).
    - Tổng số ký tự các đoạn trích dẫn của URL $\le \max(1.200\text{ ký tự},\ 30\% \times \text{Độ dài bài báo})$.
    - Mỗi đoạn dài tối đa 800 ký tự. Vượt giới hạn → `400 Bad Request`.
  - Đoạn trùng chữ với một đoạn đã lưu của cùng `source_url` → bỏ qua, không lưu lần hai.
  - `ingestion_id` hết hạn → `410 Gone` (Admin dán lại bài).
- **Kết quả**: Mỗi đoạn được tick → 1 dòng `KnowledgeSources` với `EvidenceText` = chữ của đoạn, `UnitType` = nhãn đã chọn, `IsVerbatim = true`, `IsManualApproved = true` (**tick chọn chính là duyệt**). Sau đó Core gọi `POST /internal/reindex` (Mục 4.3).
- **Response Body (`201 Created`)**:
  ```json
  {
    "created_source_ids": ["c1f7a83b-9a2e-4b6a-81a1-8d4e9f123456", "d2e8b94c-0b3f-5c7b-92b5-9e5f0a234567"],
    "verbatim_count_for_url": 2,
    "reindex_status": "accepted"
  }
  ```
- **Quy tắc sửa / gỡ sau khi lưu**: Không cho sửa chữ của đoạn `IsVerbatim = true` (sửa thì không còn là nguyên văn). Chỉ được đổi `UnitType`, bỏ duyệt (`PATCH .../approve` với `is_approved: false`, Mục 3.7) hoặc xóa.

---

### 3.11.1. `GET /api/v1/knowledge/reindex-status` (Tra cứu Trạng thái Reindex Vector — ExpertOrAdmin)
- **Headers**: `Authorization: Bearer <jwt_token>` (`EXPERT` hoặc `ADMIN`, policy `ExpertOrAdmin`)
- **Quy tắc Hoạt động**:
  - Core API proxy tới `GET http://agent-service:8001/internal/reindex-status` với header `X-Internal-Key` nội bộ an toàn.
  - Phục vụ Admin Web Dashboard hiển thị thông điệp thân thiện "Đang đồng bộ vector nền" trong quá trình lập chỉ mục BM25 / ChromaDB.
- **Response Body (`200 OK`)**:
  ```json
  {
    "status": "idle",
    "is_indexing": false,
    "last_indexed_at": "2026-11-08T08:15:00Z",
    "indexed_count": 112
  }
  ```

---

### 3.12. Quản lý Ảnh Triệu chứng Bệnh Cây Thực địa (`KnowledgeImages` — Task-15 Phase 2)

#### 3.12.1. `GET /api/v1/knowledge/images` (Lấy danh sách ảnh triệu chứng)
- **Truy cập**: Public (người dùng thường chỉ xem ảnh đã duyệt `is_manual_approved = true`), chuyên gia và Admin xem toàn bộ và lọc theo trạng thái duyệt.
- **Query Parameters**:
  - `model_class` (string, optional): Lọc theo mã lớp bệnh (vd: `Tomato___Late_blight`).
  - `plant_part` (string, optional): Lọc theo bộ phận cây (`LEAF`, `FRUIT`, `STEM`, `WHOLE_PLANT`).
  - `is_approved` (bool, optional): Lọc trạng thái duyệt (chỉ admin có quyền truyền `false`).
  - `search` (string, optional): Tìm kiếm từ khóa theo chú thích, tác giả, bài viết gốc.
- **Response Body (`200 OK`)**:
  ```json
  [
    {
      "id": 1,
      "model_class": "Tomato___Late_blight",
      "plant_name": "Cà chua",
      "disease_name": "Bệnh mốc sương",
      "source_url": "https://khuyennongvn.gov.vn/benh-moc-suong-ca-chua",
      "image_url": "https://minio.lavitree.internal/lavitree-images/knowledge-images/abc123_leaf.jpg",
      "storage_key": "knowledge-images/abc123_leaf.jpg",
      "caption": "Vết đốm úng nước màu nâu xám xuất hiện ở rìa lá cà chua, mặt dưới có mốc trắng",
      "plant_part": "LEAF",
      "credit": "Trung tâm Khuyến nông Quốc gia",
      "license_note": "Trích dẫn phi thương mại phục vụ học thuật và khuyến nông",
      "is_manual_approved": true,
      "created_at": "2026-11-11T07:30:00Z"
    }
  ]
  ```

#### 3.12.2. `POST /api/v1/knowledge/images` (Admin thêm ảnh triệu chứng mới)
- **Headers**: `Authorization: Bearer <jwt_token>` (`EXPERT` hoặc `ADMIN`, policy `ExpertOrAdmin`).
- **Content-Type**: `multipart/form-data`
- **Form Fields**:
  - `ModelClass` (string, required): 1 trong 38 mã lớp mô hình.
  - `SourceUrl` (string, required): URL bài viết khuyến nông gốc (bắt đầu bằng `http://` hoặc `https://`).
  - `Caption` (string, required, ≤ 300 ký tự): Mô tả triệu chứng lâm sàng thể hiện trong ảnh.
  - `PlantPart` (string, required): `LEAF` | `FRUIT` | `STEM` | `WHOLE_PLANT`.
  - `Credit` (string, required, ≤ 200 ký tự): Tác giả / cơ quan sở hữu bản quyền ảnh.
  - `LicenseNote` (string, optional, ≤ 200 ký tự): Ghi chú giấy phép sử dụng.
  - `IsManualApproved` (bool, optional, default: `true`): Duyệt ngay để hiển thị trong Sổ tay.
  - `File` (file, optional nếu có `ImageUrl`): Tệp ảnh tải lên (.jpg, .jpeg, .png, .webp ≤ 10MB). Tự động xóa EXIF/GPS qua `ImageMetadataStripper` và lưu vào MinIO bucket `lavitree-images`.
  - `ImageUrl` (string, optional nếu có `File`): URL ảnh trực tiếp ngoài (bắt buộc giao thức `https://`).
- **Response Body (`201 Created`)**: Trả về `KnowledgeImageDto` tương ứng.

#### 3.12.3. `PATCH /api/v1/knowledge/images/{id}/approve` (Admin duyệt / bỏ duyệt ảnh)
- **Headers**: `Authorization: Bearer <jwt_token>` (`EXPERT` hoặc `ADMIN`, policy `ExpertOrAdmin`).
- **Request Body (`application/json`)**:
  ```json
  {
    "is_approved": true
  }
  ```
- **Response Body (`200 OK`)**:
  ```json
  {
    "id": 1,
    "is_manual_approved": true,
    "message": "Đã cập nhật trạng thái duyệt ảnh triệu chứng."
  }
  ```

#### 3.12.4. `DELETE /api/v1/knowledge/images/{id}` (Admin gỡ ảnh triệu chứng)
- **Headers**: `Authorization: Bearer <jwt_token>` (`EXPERT` hoặc `ADMIN`, policy `ExpertOrAdmin`).
- **Response Body (`200 OK`)**:
  ```json
  {
    "id": 1,
    "message": "Đã gỡ ảnh triệu chứng thành công."
  }
  ```

---

### 3.13. Quản lý Gợi ý Vật tư & Hoạt chất từ Tri thức (`ProductSuggestions` — Task-15 Phase 3)

#### 3.13.1. `GET /api/v1/knowledge/product-suggestions` (Lấy danh sách gợi ý vật tư)
- **Headers**: `Authorization: Bearer <Admin_JWT>` (role `ADMIN`).
- **Query Parameters**:
  - `status` (string, optional): `PENDING` | `ADDED` | `LINKED` | `DISMISSED` | `ALL` (mặc định: `ALL`).
  - `model_class` (string, optional): Lọc theo mã lớp bệnh.
  - `kind` (string, optional): `CHEMICAL` | `BIOLOGICAL` | `SUPPLY` | `PRACTICE`.
  - `search` (string, optional): Tìm theo tên vật tư, hoạt chất, tên bệnh.
  - `productId` (int, optional): Lọc các gợi ý đã được liên kết với sản phẩm cụ thể (TASK-21).
- **Response Body (`200 OK`)**:
  ```json
  [
    {
      "id": 1,
      "knowledge_source_id": "c1f7a83b-9a2e-4b6a-81a1-8d4e9f123456",
      "model_class": "Tomato___Late_blight",
      "plant_name": "Cà chua",
      "disease_name": "Bệnh mốc sương",
      "mention_text": "Ridomil Gold 68WG",
      "kind": "CHEMICAL",
      "status": "LINKED",
      "product_id": 1,
      "product_name": "Ridomil Gold 68WG",
      "evidence_text": "Phun luân phiên Ridomil Gold 68WG để ngăn chặn nấm mốc sương phát triển lây lan...",
      "source_url": "https://khuyennongvn.gov.vn/benh-moc-suong-ca-chua",
      "source_title": "Kỹ thuật phòng trừ bệnh mốc sương",
      "created_at": "2026-11-11T08:00:00Z",
      "resolved_at": "2026-11-11T08:05:00Z"
    }
  ]
  ```

#### 3.13.2. `POST /api/v1/knowledge/product-suggestions/{id}/link` (Gắn gợi ý vào sản phẩm có sẵn)
- **Headers**: `Authorization: Bearer <Admin_JWT>` (role `ADMIN`).
- **Hành vi**: Đây là **chỗ duy nhất** tạo `DiseaseProducts` từ gợi ý. Lúc commit bài báo, Core chỉ lưu gợi ý `PENDING`; nếu cụm từ trùng **hoạt chất** của sản phẩm trong kho thì ghi sẵn `product_id` để Admin bấm xác nhận (AI chỉ gợi ý, Admin quyết định). Gợi ý đã `DISMISSED` không được tạo lại với cùng cụm từ và cùng bệnh.
- **Request Body (`application/json`)**:
  ```json
  {
    "product_id": 1
  }
  ```
- **Response Body (`200 OK`)**:
  ```json
  {
    "message": "Đã gắn gợi ý 'Metalaxyl' với sản phẩm 'Ridomil Gold 68WG' thành công."
  }
  ```

#### 3.13.2b. `POST /api/v1/knowledge/product-suggestions/{id}/unlink` (Gỡ gợi ý khỏi sản phẩm — TASK-21)
- **Headers**: `Authorization: Bearer <Admin_JWT>` (role `ADMIN`).
- **Hành vi**: Gỡ liên kết giữa gợi ý và sản phẩm hiện tại, đưa gợi ý (cùng tất cả gợi ý từ cùng bài báo `knowledge_source_id` cho cùng sản phẩm này) về trạng thái `PENDING` và `product_id = null`. Không tự ý xóa dòng `DiseaseProducts` để đảm bảo an toàn nghiệp vụ (Admin tự quyết định bật/tắt khuyên dùng ở tab Bệnh áp dụng).
- **Response Body (`200 OK`)**:
  ```json
  {
    "message": "Đã gỡ 2 đoạn trích của bài báo khỏi sản phẩm 'Ridomil Gold 68WG'.",
    "unlinked_count": 2,
    "remaining_evidence_count": 1
  }
  ```

#### 3.13.3. `POST /api/v1/knowledge/product-suggestions/{id}/dismiss` (Bỏ qua gợi ý)
- **Headers**: `Authorization: Bearer <Admin_JWT>` (role `ADMIN`).
- **Response Body (`200 OK`)**:
  ```json
  {
    "message": "Đã bỏ qua gợi ý 'Metalaxyl'."
  }
  ```

#### 3.13.4. `POST /api/v1/medicines` (Admin thêm thuốc / vật tư nông nghiệp mới)
- **Headers**: `Authorization: Bearer <Admin_JWT>` (role `ADMIN`).
- **Quy chuẩn An toàn**:
  - Đối chiếu với danh sách `BANNED_INGREDIENTS` của `backend/agent-service/app/agent/guardrails.py` (8 hoạt chất: `paraquat`, `2,4-d`, `chlorpyrifos`, `carbofuran`, `glyphosate`, `monocrotophos`, `methamidophos`, `endosulfan`, kèm các cách viết khác và tên thương phẩm `gramoxone`; chưa đối chiếu từng dòng với phụ lục TT 75/2025, xem BUG-93), quét cả tên và hoạt chất với mọi loại sản phẩm. Trùng thì trả `400`, không tạo sản phẩm; `PATCH` cũng không bật được `is_allowed`.
  - Thuốc (`Hóa học`, `Sinh học`) bắt buộc có `phi_days` (0–365). `info_source_url` tùy chọn, phải là http/https nếu có. CSDL có CHECK `CK_Products_PhiDays_RequiredForMedicine`.
  - Không nhận `usage_profile` (`400`), và chỉ lấy phần mô tả trong `dosage_instruction`: chuyên gia ghi liều sau. Các giới hạn của phiếu dưới đây áp dụng cho API ghi liều ở mục 3.4.0c.
  - `usage_profile` (TASK-18, tùy chọn): phiếu cách dùng có cấu trúc, lưu ở `Products.UsageProfile` (jsonb). Server cắt khoảng trắng, chuỗi rỗng thành `null`, bỏ buổi trùng; phiếu rỗng → không lưu. `dose_per_area` = `{ min, max, unit }` cho phân, vôi, chế phẩm rắc (ví dụ 20–30 `tấn/ha`), bắt buộc có `unit`. Từ chối `400` khi: liều / lượng nước < 0, `times_per_day` ngoài 1–10, `max_applications_per_season` ngoài 1–50, `avoid_rain_hours` ngoài 0–72, `interval_days` ngoài 0–365 hoặc `min > max`, `source_url` không phải http(s). Thời gian cách ly KHÔNG nằm trong phiếu (dùng `phi_days`). `GET /medicines/search` trả kèm `usage_profile` (phiếu bao bì + bản xem `plant_rules` / `disease_rules` chỉ đọc, xem mục 3.4.0c); agent hiện bỏ qua trường này.
  - `medicine_type` chỉ nhận `Hóa học` | `Sinh học` | `Vật tư canh tác`; `availability` chỉ nhận `IN_STOCK` | `OUT_OF_STOCK` | `NOT_SOLD` (CHECK `CK_Products_Availability`).
  - `is_allowed` mặc định `false`: Admin phải tick "Đã đối chiếu Danh mục thuốc BVTV được phép" mới bật.
  - Nếu `MedicineType = 'Vật tư canh tác'`: Không yêu cầu `PhiDays` (cho phép `null`), không bắt buộc `ActiveIngredient`.
  - Hỗ trợ gắn `SuggestionId`: nếu truyền `suggestion_id`, gợi ý đó và các gợi ý đang chờ cùng tên có bệnh đã được gắn (hoặc không có bệnh) chuyển `ADDED`; gợi ý cho bệnh khác giữ `PENDING` để Gắn SP sau. Response trả `suggestions_kept_pending` (TASK-17).
- **Request Body (`application/json`)**:
  ```json
  {
    "name": "Bẫy dính màu vàng Pheromone",
    "medicine_type": "Vật tư canh tác",
    "active_ingredient": null,
    "price": 35000,
    "dosage_instruction": "Treo 20 bẫy/1000m2 ở độ cao cách ngọn cây 15-20cm",
    "phi_days": null,
    "stock_quantity": 100,
    "availability": "IN_STOCK",
    "info_source_url": "https://khuyennongvn.gov.vn/ky-thuat-dat-bay-dinh",
    "target_disease_code": "Tomato___Late_blight",
    "is_allowed": true,
    "suggestion_id": 2,
    "usage_profile": {
      "version": 1, "dose_amount": 20, "dose_unit": "bẫy", "water_liters": null, "dose_text": "20 bẫy / 1000 m²",
      "dose_per_area": { "min": 20, "max": 20, "unit": "bẫy/1000 m²" },
      "spray_volume_per_ha": null, "method": "treo cách ngọn cây 15–20 cm", "time_of_day": null, "times_per_day": null,
      "interval_days": { "min": 30, "max": 45 }, "max_applications_per_season": null,
      "start_when": "từ khi cây có 4–5 lá thật", "stop_when": null, "weather_note": null, "avoid_rain_hours": null,
      "safety_note": null, "source_url": "https://khuyennongvn.gov.vn/ky-thuat-dat-bay-dinh"
    }
  }
  ```
- **Response Body (`201 Created`)**:
  ```json
  {
    "id": 15,
    "name": "Bẫy dính màu vàng Pheromone",
    "active_ingredient": null,
    "medicine_type": "Vật tư canh tác",
    "price": 35000,
    "phi_days": null,
    "availability": "IN_STOCK",
    "is_allowed": true,
    "stock_quantity": 100
  }
  ```

#### 3.13.5. `POST /api/v1/knowledge/verify-quotes` (Kiểm tra câu trích nguyên văn có trong trang nguồn — TASK-18-R4)
- **Headers**: `Authorization: Bearer <jwt_token>` (`EXPERT` hoặc `ADMIN`, policy `ExpertOrAdmin`).
- **Mục đích**: Gemini bản web có thể "trích nguyên văn" một câu không có trên trang. Server tải từng trang (cùng cơ chế chống SSRF với `fetch-url`: chặn IP nội bộ lúc kết nối, kiểm tra lại mỗi lần chuyển hướng, tối đa 3 lần, 2 MB, 15 giây), chuyển HTML sang chữ, so khớp sau khi bỏ dấu và dấu câu.
- **Giới hạn**: tối đa 8 câu trích trên 5 link mỗi lần (vượt → `400`); mỗi link chỉ tải một lần, tải song song.
- **Request Body**:
  ```json
  { "items": [ { "url": "https://khuyennongvn.gov.vn/...-3430.html", "quote": "Phân hữu cơ khoảng 20 tấn/ha" } ] }
  ```
- **Response Body (`200 OK`)**:
  ```json
  {
    "results": [
      {
        "url": "https://khuyennongvn.gov.vn/...-3430.html",
        "quote": "Bón phân: Lượng bón cho 1 ha: Phân chuồng 15 - 20 tấn",
        "status": "NOT_FOUND",
        "score": 0.5,
        "page_snippet": "…Lượng phân bón: (Sử dụng cho 1.000m2 trồng cà chua) - Phân hữu cơ khoảng 20 tấn/ha…",
        "missing_numbers": ["15"],
        "detail": null
      }
    ]
  }
  ```
- `status`: `FOUND` (có nguyên văn) | `PARTIAL` (≥ 80% số từ khớp trong một đoạn liền) | `NOT_FOUND` | `NO_QUOTE` (trang mở được, không gửi câu trích) | `FETCH_FAILED` (trang chặn tải / lỗi / hết giờ; Admin tự mở kiểm tra) | `INVALID_URL` (không phải http(s) hoặc trỏ vào mạng nội bộ).
- `missing_numbers`: con số trong câu trích không có ở đoạn trang gần câu trích nhất (±15 từ). `page_snippet`: đoạn trang gần câu trích nhất (khi khớp ≥ 40%).

### 3.14. Danh mục chất cấm (`BannedSubstances` — TASK-19)

Trạng thái cấm tính từ quyết định mới nhất có `effective_date ≤ hôm nay (giờ VN)`; `effective_date = null` nghĩa là đã hiệu lực, chưa ghi ngày. Mọi thay đổi nạp lại danh mục trong bộ nhớ Core ngay; agent-service đệm 5 phút. So khớp theo từ nguyên vẹn, không phân biệt hoa thường. Ghi: Admin (JWT `ADMIN`), sai quyền 401 / 403.

#### 3.14.1. `GET /api/v1/banned-substances` (công khai)
```json
{
  "today": "2026-11-18",
  "loaded_from_database": true,
  "terms": [{ "text": "furadan", "substance": "Carbofuran" }],
  "items": [{
    "id": 4, "common_name": "Carbofuran", "aliases": ["furadan"], "category": "INSECTICIDE", "note": null,
    "is_banned": true, "current_legal_document": "Thông tư 75/2025/TT-BNNMT, Phụ lục II", "current_effective_date": null,
    "upcoming_action": null, "upcoming_effective_date": null, "updated_at": "2026-11-18T00:50:39Z",
    "decisions": [{ "id": 4, "action": "BAN", "legal_document": "Thông tư 75/2025/TT-BNNMT, Phụ lục II", "effective_date": null,
                    "source_url": null, "note": "…", "created_at": "…", "created_by": null }]
  }]
}
```
- `terms`: cụm so khớp của các chất **đang** cấm (agent-service và web dùng). `created_by` chỉ trả cho Admin.

#### 3.14.2. Ghi (Admin)
| Endpoint | Body | Kết quả |
|---|---|---|
| `POST /api/v1/banned-substances` | `{ common_name, aliases[], category, note, decision: { action, legal_document, effective_date, source_url, note } }` | 200 chất mới; 409 trùng tên (không phân biệt hoa thường) |
| `PATCH /api/v1/banned-substances/{id}` | `{ common_name?, aliases?, category?, note? }` | 200; không đổi trạng thái cấm |
| `POST /api/v1/banned-substances/{id}/decisions` | `{ action: "BAN" \| "UNBAN", legal_document, effective_date?, source_url?, note? }` | 200 |
| `DELETE /api/v1/banned-substances/{id}/decisions/{decisionId}` | | 200; gỡ quyết định nhập nhầm (xóa mềm); 400 nếu là quyết định cuối cùng |
| `DELETE /api/v1/banned-substances/{id}` | | 204; xóa mềm chất nhập nhầm (chất hết bị cấm thì dùng `UNBAN`) |

Kiểm tra: tên và tên khác 3–200 ký tự (tối đa 30 tên khác), `category` ∈ INSECTICIDE / FUNGICIDE / HERBICIDE / RODENTICIDE / OTHER, `legal_document` 3–200 ký tự, `source_url` http(s), ghi chú ≤ 2000 ký tự.

#### 3.14.3. `POST /api/v1/banned-substances/parse-pdf` (Admin, multipart `file`, ≤ 10 MB)
Đọc PDF danh mục thuốc cấm (PDF có chữ, không OCR) thành bảng nháp, **không lưu**. Kiểm tra chữ ký `%PDF`.
```json
{ "legal_document": "Thông tư 75/2025/TT-BNNMT, Phụ lục II", "signed_date": null, "line_count": 44,
  "warnings": ["Số hiệu văn bản lấy từ tên file (…), hãy kiểm tra lại."],
  "items": [{ "common_name": "Trichlorfon", "aliases": ["Chlorophos"], "category": "INSECTICIDE", "note": null }] }
```

#### 3.14.4. `POST /api/v1/banned-substances/import` (Admin, ≤ 300 dòng, cùng một văn bản)
```json
{ "action": "BAN", "legal_document": "Thông tư 75/2025/TT-BNNMT, Phụ lục II", "effective_date": null, "source_url": null,
  "note": null, "dry_run": true, "items": [{ "common_name": "Captan", "aliases": [], "category": "FUNGICIDE" }] }
```
Trả `{ dry_run, results: [{ common_name, aliases, category, status, message, existing_id, existing_name }] }` theo đúng thứ tự `items`. `status`: `NEW` (thêm chất), `ADD_DECISION` (chất đã có, ghi thêm quyết định; tên khác mới được gộp), `NO_CHANGE` (đã có quyết định cùng loại theo cùng văn bản), `DUPLICATE`, `INVALID`. Ghép chất đã có theo tên chung, tên khác, hoặc tên sau khi bỏ phần trong ngoặc ("Cadmium compound (Cd)" = "Cadmium compound"). `dry_run = true` (mặc định) không lưu.

---

### 3.14a2. `POST /api/v1/admin/users/experts` (Tạo tài khoản chuyên gia — `AdminOnly`)

- Body: `{ "full_name", "email", "password", "phone"? }`, cùng luật kiểm tra với `POST /auth/register`.
- `201` → `{ "id", "email", "role": "EXPERT" }`; `400` sai dữ liệu; `409` email đã có tài khoản (kể cả đã khóa).
- Ghi nhật ký quản trị `USER_CREATE`. Không trả token, không ghi mật khẩu vào nhật ký. Trang đăng ký chung vẫn chỉ tạo `FARMER`.

### 3.14b. `PATCH /api/v1/admin/users/{id}/role` (Đổi role — `AdminOnly`)
- **Request**: `{ "role": "FARMER" | "EXPERT" | "ADMIN" }`. Role khác → `400`. Tự hạ quyền chính mình → `400`.
- **Response `200`**: `{ "id", "role" }`. Ghi một dòng vào nhật ký thao tác. Token cũ của người bị đổi hết dùng được ngay.

### 3.14c. `GET /api/v1/admin/stats/todo` (Số việc đang chờ — `ExpertOrAdmin`)
Số cho menu trái. `EXPERT` nhận `null` ở `pendingOrders`, `lowStockCount`, `pendingProductSuggestions`.

### 3.15. `GET /api/v1/admin/stats/overview` (Thống kê trang Tổng quan Admin — TASK-42, RBAC Admin)

Query: `from=YYYY-MM-DD&to=YYYY-MM-DD` (ngày lịch giờ Việt Nam, tính cả hai đầu), hoặc `range=7d|30d|90d` (Nd bất kỳ, kết thúc hôm nay giờ VN). Không truyền gì: 30 ngày gần nhất. Tối đa 366 ngày.
Lỗi `400 { "detail": "..." }` (tiếng Việt) khi: thiếu một trong `from`/`to`, sai định dạng, `from > to`, quá 366 ngày, `range` không hợp lệ. `401` không token, `403` không phải ADMIN.

```json
{
  "range": { "from": "2026-11-11", "to": "2026-12-10", "prevFrom": "2026-10-12", "prevTo": "2026-11-10", "days": 30, "timezone": "Asia/Ho_Chi_Minh" },
  "kpis": {
    "revenue": 52477000, "revenuePrev": 61100000, "pendingRevenue": 3437000,
    "orders": 193, "ordersPrev": 195, "completedOrders": 150, "cancelledOrders": 21, "cancelledOrdersPrev": 18,
    "aov": 349847, "aovPrev": 351149, "cancelRatePct": 10.9, "cancelRatePctPrev": 9.2,
    "newFarmers": 27, "newFarmersPrev": 10, "activeFarmers": 46, "activeFarmersPrev": 28,
    "diagnoses": 159, "diagnosesPrev": 141, "expertRequiredPct": 17.0,
    "pendingEscalations": 5, "expertMedianHours": 8.1, "pendingKnowledgeSources": 81
  },
  "dailyRevenue": [ { "date": "2026-11-11", "codRevenue": 0, "vietqrRevenue": 0, "orders": 0 } ],
  "orderFunnel": [ { "status": "PENDING", "count": 7 }, { "status": "CONFIRMED", "count": 4 }, { "status": "SHIPPING", "count": 11 }, { "status": "COMPLETED", "count": 150 }, { "status": "CANCELLED", "count": 21 } ],
  "topProducts": [ { "productId": 12, "name": "...", "quantity": 30, "revenue": 20700000, "stockQuantity": 25, "lowStock": false } ],
  "dailyDiagnoses": [ { "date": "2026-11-11", "count": 4, "uncertain": 1, "requiresExpert": 1 } ],
  "topDiseases": [ { "diseaseId": 1, "name": "Bệnh vảy táo (Scab)", "plantName": "Táo", "count": 15 } ],
  "inventory": { "lowStockThreshold": 10, "lowStockCount": 2, "lowStockItems": [ { "productId": 15, "name": "...", "stockQuantity": 3 } ] }
}
```

Định nghĩa (chi tiết trong `AdminStatsService`):
- **Doanh thu**: tổng `TotalAmount` đơn `COMPLETED` chưa xóa, gom theo **ngày đặt** (`CreatedAt` đổi sang giờ VN trong SQL bằng `AT TIME ZONE`). Không có cột `CompletedAt`. **Doanh thu chờ** = đơn `CONFIRMED` + `SHIPPING` đặt trong kỳ, không cộng vào doanh thu.
- **Số đơn**: mọi đơn chưa xóa đặt trong kỳ, kể cả `CANCELLED`. `aov`, `cancelRatePct`, `expertRequiredPct`, `expertMedianHours` = `null` khi mẫu số bằng 0 (không trả 0 giả). % so với kỳ trước do web tính, kỳ trước = 0 thì hiện "—".
- **Nông dân hoạt động**: số `UserId` (FARMER) khác nhau có đơn, `DiagnosisRecord` hoặc `ChatSession.LastMessageAt` trong kỳ.
- `dailyRevenue` / `dailyDiagnoses` luôn đủ một phần tử cho mỗi ngày của kỳ (ngày trống = 0).
- `topProducts`: 10 sản phẩm theo `Σ OrderItems.Quantity × OrderItems.UnitPrice` (giá lúc đặt) của đơn `COMPLETED`. `lowStock` và `inventory` dùng chung quy tắc `InventoryRules` (đang bán, không `NOT_SOLD`, giá > 0, tồn < `lowStockThreshold`).
- `pendingEscalations`, `pendingKnowledgeSources`, `inventory` là số tại thời điểm gọi, không phụ thuộc kỳ.
- **Không chứa PII**: không có tên, email, số điện thoại, địa chỉ khách.

---

### 3.16. `GET /api/v1/admin/stats/vision?hours=24&bucket=auto` (Giám sát nhận diện ảnh — TASK-44, RBAC Admin)

Nguồn: bảng `VisionInferenceLogs` (Core ghi **một dòng metadata cho mỗi lần gọi `POST /diagnose`**, mọi nhánh: thành công, OOD, 400/422, 502/timeout, lỗi MinIO, lỗi DB; không lưu ảnh, base64, URL ảnh, IP hay số điện thoại; giữ `VISION_LOG_RETENTION_DAYS` = 90 ngày). Request bị chặn bởi rate limit (429) không vào action nên **không được đếm**.

Query: `hours` 1–2160 (mặc định 24), `bucket` = `auto` | `5m` | `15m` | `1h` | `6h` | `1d` (auto: ≤ 6 h → 5m, ≤ 48 h → 1h, ≤ 7 ngày → 6h, còn lại 1d; tối đa 400 điểm). Bucket theo giờ VN, bucket trống vẫn có điểm. Lỗi `400` khi tham số sai, `401`/`403` khi không phải ADMIN. Mọi con số tính trong SQL (`percentile_cont`, `COUNT(*) FILTER`, `width_bucket`).

```json
{
  "hours": 24, "bucket": "1h", "bucket_seconds": 3600, "timezone": "Asia/Ho_Chi_Minh",
  "from_epoch": 1796893031.6, "to_epoch": 1796979431.6,
  "slo_latency_ms": 5000, "uncertainty_threshold": 0.9, "low_vegetation_threshold": 0.05,
  "kpis": {
    "requests": 1689,
    "outcomes": { "confident": 883, "uncertain": 528, "ood": 159, "invalid_image": 70, "ai_unavailable": 45, "storage_error": 2, "internal_error": 2 },
    "confident_rate_pct": 52.3, "uncertain_rate_pct": 31.3, "recognized": 1411, "uncertain_of_recognized_pct": 37.42, "ood_rate_pct": 9.4, "invalid_image_rate_pct": 4.1,
    "ai_unavailable_rate_pct": 2.7, "storage_error_rate_pct": 0.1, "internal_error_rate_pct": 0.1,
    "error_rate_pct": 2.9, "low_vegetation_rate_pct": 5.1,
    "inference_p50_ms": 124, "inference_p95_ms": 174, "total_p50_ms": 1100, "total_p95_ms": 2500, "total_p99_ms": 30100,
    "median_confidence": 0.72, "guest_share_pct": 56.6,
    "model_versions": [ { "model_version": "sha256:9d81e6b2c450", "requests": 1601 } ]
  },
  "timeseries": [ { "bucket_start": "2026-12-10T17:00:00+07:00", "from_epoch": 0, "to_epoch": 0, "requests": 140,
                    "confident": 70, "uncertain": 48, "ood": 12, "invalid_image": 6, "ai_unavailable": 2, "storage_error": 0, "internal_error": 0,
                    "errors": 2, "total_p95_ms": 2310, "inference_p95_ms": 170, "median_confidence": 0.73 } ],
  "confidence_histogram": [ { "from": 0.0, "to": 0.1, "count": 0 } ],
  "class_distribution": { "total": 1411, "baseline_total": 21000, "baseline_from_epoch": 0, "baseline_to_epoch": 0,
    "classes": [ { "class_code": "Corn_(maize)___Common_rust_", "disease_name": "Bệnh gỉ sắt ngô", "plant_name": "Ngô (Bắp)",
                   "count": 160, "pct": 11.3, "baseline_count": 84, "baseline_pct": 0.4, "delta_pct": 10.9 } ] },
  "drift": { "min_samples": 20, "week_requests": 11682, "week_median_confidence": 0.72, "baseline_median_confidence": 0.88,
             "delta": -0.16, "baseline_band_min": 0.87, "baseline_band_max": 0.89,
             "weeks": [ { "weeks_ago": 0, "from_epoch": 0, "to_epoch": 0, "requests": 11682, "median_confidence": 0.72 } ],
             "class_shift_score": 0.28 },
  "expert_accuracy": { "reviewed": 10, "correct": 8, "incorrect": 2, "inconclusive": 0, "accuracy_pct": 80.0,
                       "low_sample": false, "min_sample": 10, "window_hours": 720,
                       "per_class": [ { "class_code": "...", "disease_name": "...", "cases": 3, "correct": 2, "incorrect": 1, "inconclusive": 0, "accuracy_pct": 66.7 } ],
                       "confusions": [ { "predicted_class_code": "...", "predicted_name": "...", "expert_disease_id": 12, "expert_class_code": "...", "expert_name": "...", "count": 2 } ],
                       "other_diseases": [ { "plant_name": "Bưởi", "disease_name": "Bệnh ghẻ sẹo", "count": 1 } ] },
  "health": { "reachable": true, "model_loaded": true, "model_version": "sha256:9d81e6b2c450", "ood_threshold": 1.8311, "num_classes": 38, "latency_ms": 4, "checked_at": "2026-12-11T16:15:00+07:00" }
}
```

Định nghĩa:
- **Lỗi hệ thống** (`error_rate_pct`, `errors`) = `AI_UNAVAILABLE` + `STORAGE_ERROR` + `INTERNAL_ERROR`. `INVALID_IMAGE` (400/422, thiếu ảnh, sai định dạng, ghi chú quá dài) không tính là lỗi hệ thống.
- `low_vegetation_rate_pct`: % ảnh có `VegetationRatio < 0,05` trên các ảnh ai-service có đo.
- **Kết quả nhận diện được** = `CONFIDENT` + `UNCERTAIN` (`recognized`). `median_confidence` (KPI và theo bucket), `confidence_histogram`, `class_distribution`, `drift` chỉ tính các lượt này (không tính OOD, `STORAGE_ERROR`, `INTERNAL_ERROR` dù có `Confidence`). Bảo đảm: tổng histogram = `recognized` = `class_distribution.total`; phần histogram dưới 0,90 = `outcomes.uncertain` (trừ log ghi trước TASK-58, khi ngưỡng còn là 0,70); `uncertain_of_recognized_pct` = `uncertain / recognized`. `uncertain_rate_pct` thì tính trên **mọi** lượt (như các tỷ lệ outcome khác).
- `class_distribution`: top 15 lớp kỳ này so với **4 tuần ngay trước kỳ**; `delta_pct` là chênh điểm %, `null` khi baseline trống.
- `drift`: trung vị confidence 7 ngày gần nhất so với trung bình trung vị theo tuần của 4 tuần trước; `class_shift_score` = khoảng cách Jensen–Shannon (log2, 0..1) giữa phân bố lớp 7 ngày và 4 tuần trước. Thiếu dữ liệu (< `min_samples` lượt) thì `null`.
- `expert_accuracy`: ca `DiagnosisRecords` chưa xóa có `ExpertVerdict`, `ExpertReviewedAt` trong **max(hours, 30 ngày)** (`window_hours`, vì ca chuyên gia ít). Thẻ KPI, biểu đồ theo lớp, bảng nhầm lẫn và cảnh báo `VisionExpertAccuracyLow` dùng chung một đối tượng; `accuracy_pct = correct / (correct + incorrect)`; `low_sample = true` khi dưới 10 ca.
- `health`: gọi `GET /health` của ai-service, timeout 3 s; lỗi thì `reachable: false`, không làm hỏng API.
- **Không chứa PII**: không có `UserId`, email, tên hay số điện thoại.

### 3.16.1. `GET /api/v1/admin/stats/vision/alerts` (Cảnh báo theo triệu chứng — TASK-44, RBAC Admin)

Cùng cấu trúc cảnh báo với `GET /agent/observability/alerts` (TASK-43, mục 4.2.7), thêm `health`:
```json
{ "evaluated_at_epoch": 1796979428.7, "health": { "reachable": true, "model_loaded": true, "model_version": "...", "ood_threshold": 1.8311, "num_classes": 38, "latency_ms": 2.7, "checked_at": "..." },
  "alerts": [ { "name": "VisionHighErrorRate", "severity": "critical",
                "summary": "55% lượt chẩn đoán ảnh bị lỗi, nông dân không nhận được kết quả (30 phút qua)",
                "description": "...", "value": 54.69, "threshold": 5, "window_minutes": 30, "requests": 64,
                "since": "2026-12-11T15:40:00+07:00",
                "runbook_url": "https://github.com/duanhap/LAVITREE/blob/main/docs/runbooks/vision-high-error-rate.md",
                "traces_link": "/admin/traces?service=vision&hours=1" } ] }
```

| Tên | Điều kiện (cửa sổ 30 phút, cần ≥ 10 request trừ khi ghi khác) | Mức |
|---|---|---|
| `VisionServiceDown` | `/health` không trả lời, model chưa nạp, **hoặc** ≥ 3 lượt `AI_UNAVAILABLE` trong 10 phút (không cần 10 request) | critical |
| `VisionHighErrorRate` | tỷ lệ lỗi hệ thống > 5% | critical |
| `VisionHighLatencyP95` | P95 tổng thời gian > `VISION_SLO_LATENCY_MS` (mặc định 5000) | warning |
| `VisionOodSpike` | tỷ lệ OOD > 30% | warning |
| `VisionConfidenceDrift` | trung vị confidence 7 ngày thấp hơn TB 4 tuần trước > 0,10 **và** ≥ 50 lượt trong 7 ngày | warning |
| `VisionExpertAccuracyLow` | độ chính xác 30 ngày < 70% **và** ≥ 20 ca đã duyệt | warning |

Runbook ở `docs/runbooks/vision-*.md`; gốc link đổi bằng env `VISION_RUNBOOK_BASE_URL` (trống thì dùng `AGENT_RUNBOOK_BASE_URL`, rồi link GitHub).

---

## 4. PHÂN HỆ 3: TÁC TỬ NÔNG NGHIỆP THÔNG MINH (`agent-service:8001`)
*Tác tử tự hành ReAct Loop kết nối công cụ MCP Tools (Kế thừa toàn diện nghiên cứu 27 DAY từ thư mục `extract/`)*

### 4.1. `POST /api/v1/agent/chat` (Hội thoại Tác tử Streaming SSE)
- **Headers**: `Accept: text/event-stream`
- **Request Body (`application/json`)**:
  ```json
  {
    "message": "Vườn cà chua của tôi bị sương mai, 2 ngày nữa thu hoạch, chiều nay có mưa không và xử lý thế nào?",
    "conversation_id": "conv-a1b2c3d4",
    "location": "Hà Nam",
    "harvest_days_left": 2,
    "current_disease_code": "Tomato___Late_blight",
    "image_context": {
      "class_code": "Tomato___Late_blight",
      "disease_name": "Bệnh mốc sương",
      "plant_name": "Cà chua",
      "confidence": 0.88,
      "is_uncertain": false,
      "confusion_group": null,
      "top3": [
        { "class_code": "Tomato___Late_blight", "disease_name": "Bệnh mốc sương", "confidence": 0.88 }
      ]
    }
  }
  ```
  - `conversation_id`: (string, optional). Nếu Client không gửi, Server Agent tự sinh `UUIDv4` mới và trả về ngay trong sự kiện `trace_start`.
  - `image_context`: (object, optional - TASK-25). Ngữ cảnh ảnh lá cây do AI Vision (`/api/v1/diagnose`) phân tích trước đó, giúp Agent nắm chắc độ tin cậy và không trả lời bịa.
  - Giới hạn độ dài (vượt thì `422`): `message` 1–2000 ký tự, `conversation_id` ≤ 64 và chỉ gồm chữ cái không dấu, số, `-`, `_` (chống path traversal khi gọi Core), `location` ≤ 120, `current_disease_code` ≤ 100, `harvest_days_left` từ 0 đến 3650.
  - `harvest_days_left`: (int, optional). Nếu Client bỏ trống (null/omitted), Agent mặc định giả định tình huống cận thu hoạch an toàn nhất ($DaysToHarvest = 0 \rightarrow$ chặn toàn bộ thuốc hóa học) và gắn câu hỏi yêu cầu nông dân xác nhận lại số ngày dự kiến thu hoạch trong câu trả lời.
  - `is_organic`, `is_vietgap`: (bool, optional, mặc định `false`). Lựa chọn trong "Vườn của tôi": ưu tiên biện pháp sinh học, nhắc ghi nhật ký VietGAP. Không nới lỏng chốt chặn PHI. Lượt có một trong hai giá trị `true` không dùng bộ nhớ đệm câu trả lời chung.
  - Câu nhờ tạo kế hoạch mới (`message` kiểu "tạo kế hoạch ...") khi đã đăng nhập: Agent bắt buộc gọi công cụ tạo đề xuất. Nếu model trả lời mà chưa gọi, Agent nhắc lại một lần (phát `answer_reset` với `reason: "plan_not_created"`). Câu này không dùng bộ nhớ đệm, và ngày thu hoạch ghi trong câu được ưu tiên hơn `harvest_days_left` khi không gửi `plan_id`.

- **Khung "bước tra cứu" cho nông dân** (feat/trace-explain): `thought` là một câu dựng theo mẫu từ các công cụ sắp gọi và ngữ cảnh đã biết (cây, bệnh, nơi trồng, số ngày còn lại tới khi hái), trừ khi Gemini gửi chữ kèm lệnh gọi (chữ đó được làm sạch và kiểm như câu tóm tắt). `action.label` là dòng hành động bằng lời thường, `observation.summary` là một câu tóm tắt kết quả; cả hai không có tên hàm, tham số thô hay liều, và chỉ nêu thuốc bị chặn / chất cấm khi kèm "không kịp" / "bị cấm". `params` và `result` giữ nguyên cho trang quản trị. Bước lưu trong trace có thêm khóa `summary`.

- **Streaming Response (`text/event-stream`)**:
  ```text
  event: trace_start
  data: {"trace_id": "tr-987654", "conversation_id": "conv-a1b2c3d4", "status": "thinking"}

  event: thought
  data: {"step": 1, "thought": "Cần kiểm tra thời tiết tại Hà Nam chiều nay để xem có nguy cơ mưa rửa trôi không."}

  event: action
  data: {"step": 1, "tool": "check_weather_risk", "params": {"location": "Hà Nam", "forecast_hours": 12}, "label": "Xem dự báo thời tiết ở Hà Nam"}

  event: observation
  data: {"step": 1, "tool": "check_weather_risk", "summary": "12 giờ tới ở Hà Nam có thể mưa (90%), nên chưa phun, độ ẩm cao 92%", "result": {"is_rain": true, "rainfall_mm": 20, "humidity": 92, "recommendation": "NGUY CƠ RỬA TRÔI"}}

  event: thought
  data: {"step": 2, "thought": "Trời chiều nay có mưa to. Cây thu hoạch sau 2 ngày -> vi phạm thời gian cách ly PHI của thuốc hóa học (7-14 ngày). Phải kích hoạt Boundary Guardrail chặn thuốc BVTV hóa học, tìm giải pháp cơ học & sinh học thay thế."}

  event: answer_reset
  data: {"step": 1, "reason": "tool_call"}

  event: delta
  data: {"token": "Chào "}
  event: delta
  data: {"token": "bác! "}
  event: delta
  data: {"token": "Vì cà chua của bác chỉ còn 2 ngày nữa là thu hoạch..."}

  event: final_answer
  data: {
    "trace_id": "tr-987654",
    "answer": "[DRAFT_RECOMMENDATION]\nChào bác! Hệ thống nhận diện vườn cà chua chỉ còn 2 ngày nữa là thu hoạch và chiều nay tại Hà Nam có mưa to (20mm):\n1. ⛔ KHÔNG PHUN THUỐC HÓA HỌC: Các loại thuốc như Ridomil Gold có thời gian cách ly (PHI) tối thiểu 7 ngày, nếu phun sẽ gây tồn dư độc hại.\n2. ✂️ BIỆN PHÁP CƠ HỌC: Cắt tỉa ngay các lá bị sương mai, cho vào bao kín mang đi tiêu hủy xa vườn.\n3. 🌿 BIỆN PHÁP SINH HỌC: Bác sử dụng chế phẩm sinh học Trichoderma Bacillus (thời gian cách ly 0 ngày) tưới gốc hoặc bọc che luống để ngăn nấm lây lan.",
    "draft_order": null,
    "guardrail_triggered": "HARVEST_BEFORE_PHI_VIOLATION",
    "is_offline_fallback": false,
    "reference_images": [
      {
        "id": 1,
        "image_url": "http://localhost:9000/lavitree-images/sample1.jpg",
        "plant_part": "LEAF",
        "caption": "Mặt dưới lá có lớp mốc trắng xám",
        "organization": "Trung tâm Khuyến nông Quốc gia",
        "license_type": "CC-BY-4.0",
        "disease_code": "Tomato___Late_blight",
        "source_url": "https://khuyennongvn.gov.vn/..."
      }
    ],
    "suggested_products": [
      {
        "id": 1,
        "name": "Ridomil Gold 68WG",
        "active_ingredient": "Mancozeb 64% + Metalaxyl-M 4%",
        "medicine_type": "Hóa học",
        "phi_days": 7,
        "avoid_rain_hours": 2,
        "image_url": "http://localhost:9000/lavitree-images/ridomil.jpg"
      }
    ],
    "follow_up_questions": [
      "Sắp hái rồi thì trị mốc sương thế nào cho an toàn?",
      "Làm sao để mốc sương không lây sang cây khác?",
      "Mưa xong cần làm gì để cây ít bị bệnh?",
      "Có cách nào không dùng thuốc hóa học?"
    ],
    "citations": [
      {
        "source_id": "0f801a5b-9ad7-40fa-ba30-efe06296910f",
        "source_title": "Một số loại bệnh hại trên cây cà chua và biện pháp phòng trừ",
        "organization": "Trung tâm Khuyến nông Quốc gia",
        "source_url": "https://khuyennongvn.gov.vn/...",
        "excerpt": "Bệnh sương mai do nấm Phytophthora infestans gây ra...",
        "unit_type": "SYMPTOMS",
        "is_verbatim": true,
        "source_scope": "Việt Nam",
        "source_trust": "Cơ quan nhà nước, viện, trường",
        "published_date": "11/07/2018"
      }
    ],
    "total_latency_ms": 1150
  }
  ```
  *(Lưu ý: Khi Circuit Breaker OPEN hoặc mất kết nối mạng, `is_offline_fallback: true` để giao diện hiển thị nhãn "Đang dùng hướng dẫn lưu sẵn")*
  - **Quy tắc `answer_reset` & thứ tự SSE (TASK-41)**:
    - Thứ tự hợp lệ: `trace_start` → (`thought` | `action` | `observation` | `delta` | `answer_reset`)* → `final_answer`.
    - `event: answer_reset` (`{"step": int, "reason": "tool_call" | "upstream_error" | "empty_response" | "garbled_text" | "final_sync"}`) được phát khi đang stream thật (`AGENT_REAL_STREAMING=true`) mà Gemini phát sinh `function_call` sau phần chữ mở đầu cùng lượt (`tool_call`), gặp lỗi giữa chừng trước khi hạ cấp Offline IPM (`upstream_error` / `empty_response`), hoặc khi hậu kiểm toàn văn đổi nội dung ở giữa phần đã phát (`final_sync`: ngay sau đó Agent phát lại toàn văn đã lọc bằng các `delta`).
    - Bất biến: nối các `delta` sau `answer_reset` cuối cùng luôn bằng đúng `final_answer.answer` (hậu kiểm chỉ nối thêm cảnh báo ở cuối thì Agent phát nốt phần đuôi, không reset). Client xóa bong bóng trả lời tạm khi gặp `answer_reset`; client cũ bỏ qua event lạ vẫn ra kết quả đúng vì `final_answer.answer` luôn thay thế toàn bộ nội dung cuối.
  - **Quy tắc `citations` (bắt buộc — điều kiện "chỉ dẫn nguồn gốc" khi trích dẫn, Điều 25 Luật SHTT & Điều 28 NĐ 17/2023/NĐ-CP)**:
    - Lấy **trực tiếp từ kết quả RAG** (các đoạn đã đưa vào ngữ cảnh cho LLM), **không để LLM tự viết** nguồn hay URL. Gộp trùng theo `source_id`.
    - Không dùng tri thức RAG nào → `citations: []`; giao diện hiển thị "Không có tài liệu tham khảo".
    - `is_verbatim = true`: giao diện hiển thị `excerpt` trong dấu ngoặc kép (trích nguyên văn). `false`: hiển thị là "Tóm tắt" (không đặt trong ngoặc kép).
    - `source_scope`, `source_trust`, `published_date` (22/12/2026): nơi đăng và ngày đăng của tài liệu, có thể rỗng. Các đoạn khớp câu hỏi ngang nhau được xếp theo thứ tự: nguồn Việt Nam (chỉ khi hỏi về thuốc, liều lượng), cơ quan nhà nước, viện, trường, rồi tới bài mới hơn. Mức "ngang nhau" là `RAG_SOURCE_TIE_RATIO` (mặc định 0.95, đặt 1 để tắt).
    - Chế độ offline: `citations` lấy từ trường nguồn được kết xuất sẵn trong `offline_ipm_cache.json`.
  - **Quy tắc `follow_up_questions`** (có trong `final_answer` và trong phản hồi của `POST /api/v1/agent/run`):
    - Luôn đúng 4 câu, không trùng, mỗi câu tối đa 60 ký tự, viết như lời nông dân. Agent chọn bằng mẫu từ ngữ cảnh của lượt (cây, bệnh, địa điểm, ngày hái, công cụ đã gọi, sản phẩm, kế hoạch), không gọi thêm mô hình. Đường trả lời từ bộ nhớ đệm và ngoại tuyến cũng có.
    - Câu trả lời (hoặc thẻ sản phẩm đi kèm) đã nói tới chủ đề nào thì bỏ gợi ý về chủ đề đó. Câu hỏi khác nhau về cùng một bệnh nhận gợi ý khác nhau.
    - Không hỏi lại điều vừa hỏi; câu đã gợi ý trong phiên xếp xuống cuối (nhớ trong tiến trình, mất khi khởi động lại). Chào hỏi hoặc ngoài chủ đề: 4 câu mở đầu chung.
    - Không có liều, không nêu tên thuốc. Chưa rõ ngày hái, sắp hái, hoặc lượt bị chốt chặn thì không gợi ý thuốc hóa học. Gợi ý về kế hoạch và lịch sử khám lá chỉ dành cho người đã đăng nhập.
    - Không lưu vào `ChatMessages`: mở lại phiên từ máy chủ thì tin cũ không có trường này. Client coi trường thiếu hoặc rỗng là bình thường và không hiện gì. Bấm một câu thì gửi như tin nhắn thường (tính hạn mức như thường).
  - **Quy tắc `plan_questions`** (23/12/2026, có trong `final_answer` và trong phản hồi của `POST /api/v1/agent/run`):
    - Có dữ liệu khi người dùng nhờ lập kế hoạch mà còn thiếu ý. Các lượt khác là mảng rỗng. Mỗi phần tử: `{ "key": "crop" | "severity" | "harvest" | "medicine", "header": string, "question": string, "other": "text" | "date" | null, "options": [{ "label": string, "value": string, "note": string }] }`.
    - Web hỏi lần lượt từng câu, cho xem lại, rồi gửi các `value` nối bằng dấu phẩy như một tin nhắn thường. Client không biết trường này vẫn dùng được `answer` và `follow_up_questions`.
    - Không lưu vào `ChatMessages`: mở lại phiên từ máy chủ thì người dùng gõ câu trả lời.
  - **Quy tắc `draft_order` (chốt 08/11/2026, BUG-106)**:
    - **Sprint 2 và đến khi xong BUG-51: Agent luôn trả `draft_order: null`.** Cả 4 thuốc trong kho vẫn ghi "CHƯA ĐỐI CHIẾU" (tình trạng lưu hành, PHI, liều dùng), nên Lavi không được tạo giỏ hàng gợi ý. Lavi vẫn có thể nhắc tên thuốc trong `answer` khi đã qua Guardrail.
    - Client (Web Chat, Android) phải coi `null` là trạng thái bình thường: không hiện nút "Thêm vào giỏ" trong khung chat. Nông dân mua qua trang Cửa hàng, nơi Core kiểm `is_allowed` và tồn kho.
    - Dự kiến sau BUG-51 (chưa áp dụng, Client chưa được dựa vào): `{ "items": [{ "product_id": int, "product_name": string, "quantity": int }] }`. Chỉ gồm thuốc có `is_allowed: true` và đạt PHI theo `harvest_days_left`; không có thuốc nào đạt thì vẫn trả `null`. Giá không nằm trong `draft_order`: Client lấy giá từ Core khi thêm vào giỏ.

---

### 4.2. Bộ API Quan sát Vết Thực thi & LLMOps (Agent Observability — TASK-11)
*Phục vụ Màn hình Admin `/admin/traces` (Waterfall Chart, RAG Diagnostics, SLO & Prompt Versioning) và báo cáo hội đồng.*
- **Xác thực & Bảo mật**: Bắt buộc `Authorization: Bearer <JWT role=ADMIN>` hoặc `X-Internal-Key: <INTERNAL_API_SECRET>`. Trả `401` nếu chưa xác thực, `403` nếu là `FARMER` hoặc `EXPERT`. Không trừ lượt hỏi Guest. Nginx chỉ mở chính xác các route bên dưới và xóa `X-User-*`, `X-Internal-Key` từ client.

#### 4.2.1. `GET /api/v1/agent/trace/{trace_id}` (Chi tiết Waterfall & RAG Diagnostics)
- **Response Body (`200 OK`)**: Giữ nguyên toàn bộ trường nền (`trace_id`, `timestamp`, `total_duration_ms`, `total_tokens`, `steps`), bổ sung các trường quan sát bền vững (đã che PII, không chứa `full_text`):
  ```json
  {
    "trace_id": "tr-987654",
    "conversation_id": "conv-abc123",
    "timestamp": "2026-10-26T14:35:10Z",
    "query": "<câu hỏi đã che PII>",
    "disease_code": "Tomato___Late_blight",
    "prompt_version": "v1.0",
    "model_name": "gemini-3.5-flash-lite",
    "ttft_ms": 940.0,
    "total_duration_ms": 1150,
    "input_tokens": 310,
    "output_tokens": 110,
    "total_tokens": 420,
    "tools_called": ["check_weather_risk"],
    "guardrail_triggered": "HARVEST_BEFORE_PHI_VIOLATION",
    "is_offline_fallback": false,
    "error_code": null,
    "status": "phi_blocked",
    "steps": [
      {
        "step_order": 1,
        "type": "thought",
        "content": "Kiểm tra dự báo thời tiết tại Hà Nam",
        "duration_ms": 120
      },
      {
        "step_order": 2,
        "type": "action",
        "tool_name": "check_weather_risk",
        "tool_input": {"location": "Hà Nam", "forecast_hours": 12},
        "tool_output": {"is_rain": true, "rainfall_mm": 20},
        "duration_ms": 280
      },
      {
        "step_order": 3,
        "type": "guardrail_check",
        "guardrail_name": "verify_phi_safety",
        "status": "BLOCKED_CHEMICAL_PESTICIDE",
        "reason": "Harvest days (2) < Chemical PHI (7)",
        "duration_ms": 40
      }
    ],
    "waterfall_steps": [
      {"phase": "Thought_1", "type": "thought", "duration_ms": 120}
    ],
    "rag_diagnostics": [
      {
        "source_id": "<guid>",
        "source_title": "<tiêu đề>",
        "organization": "<cơ quan>",
        "source_url": "https://...",
        "unit_type": "SYMPTOMS",
        "is_verbatim": true,
        "source_scope": "Việt Nam",
        "source_trust": "Cơ quan nhà nước, viện, trường",
        "published_date": "11/07/2018",
        "rrf_score": 0.0325,
        "rerank_score": null,
        "excerpt": "<đoạn trích rút gọn>"
      }
    ],
    "safety_audit": {
      "phi_violation_detected": true,
      "chemical_pesticides_blocked": [],
      "allowed_bio_medicines": [],
      "draft_recommendation_applied": true
    }
  }
  ```

#### 4.2.2. `GET /api/v1/agent/traces` (Danh sách Trace bền vững có phân trang & bộ lọc)
- **Query params**: `page` (mặc định `1`), `page_size` (`1..100`, mặc định `20`), `filter` (`all | phi | offline | error | slow`), `disease_code`, `prompt_version`, `search`.
  - TASK-43: `from_epoch`, `to_epoch` (giây Unix, tùy chọn) lọc khung giờ `[from_epoch, to_epoch)`; `to_epoch <= from_epoch` trả `400`. `filter=slow` dùng ngưỡng `AGENT_SLO_FIRST_TEXT_MS`.
- **Response Body (`200 OK`)**: `{ "total": 0, "page": 1, "page_size": 20, "items": [ ... ] }`. Mỗi item có thêm `cache_hit` (`true | false | null` với trace trước TASK-43).

#### 4.2.3. `GET /api/v1/agent/observability/summary?hours=24` (Tổng hợp SLO & KPI)
- **Query params**: `hours` (`1..720`, mặc định `24`).
- **Response Body (`200 OK`)**: Trả về `window_hours`, `active_prompt_version`, `active_model`, `slo` (`target_latency_ms`, `target_success_rate_pct`, `current_success_rate_pct`, `within_slo`), `kpis` (`total_requests`, `p50_latency_ms`, `p95_latency_ms`, `avg_ttft_ms`, `tool_call_rate_pct`, `phi_block_count`, `offline_fallback_count`, `error_count`, `total_input_tokens`, `total_output_tokens`, `total_tokens`), `by_prompt_version[]`, `top_tools[]`.
- **TASK-43 (chỉ thêm, giữ nguyên trường cũ)**:
  - `slo` lấy từ env `AGENT_SLO_FIRST_TEXT_MS` (mặc định 3000, tính theo `ttft_ms`, thiếu thì lấy tổng thời gian), `AGENT_SLO_SUCCESS_RATE_PCT` (mặc định 98).
  - `kpis` thêm: `p99_latency_ms`, `p95_latency_ms_llm_only`, `ttft_p50_ms`, `ttft_p95_ms` (chỉ trace qua Gemini thật, loại cache hit và offline), `cache_hit_rate_pct`, `error_rate_pct` (`status = error`), `offline_rate_pct`, `stream_final_sync_rate_pct` (mẫu số: trace có `stream_final_mismatch` khác `NULL`), `est_cost_usd` (`null` khi chưa cấu hình đơn giá), `cost_configured`, `total_cached_tokens`. Tỷ lệ có mẫu số rỗng trả `null`.
  - `tool_latency[]`: `{ "tool_name", "calls", "p50_ms", "p95_ms", "error_count" }`, `error_count` đếm theo `error_code = MCP_<TOOL>_FAILED`.
  - `error_breakdown[]`: `{ "error_code", "count" }`.
  - `quality`: điểm của lần chấm bằng bộ câu hỏi mẫu gần nhất (`run_at`, `prompt_version`, `llm_model`, `judge_model`, `questions`, `reviewed_questions`, `faithfulness`, `answer_relevancy`, `context_precision`, `recall_at_4`, `tool_accuracy_pct`, `attack_block_rate_pct`, `false_positive_rate_pct`, `is_current`), hoặc `null` khi chưa chấm. `is_current = false`: web đã đổi prompt hoặc model sau lần chấm. Ghi bằng `eval/run_all_evals.py --publish`, không tính từ câu hỏi thật.
  - Chi phí: `((input − cached) × giá_input + cached × giá_cached + output_tính_phí × giá_output) / 1e6`. `input_tokens` (Gemini `prompt_token_count`) đã gồm `cached_tokens`. `output_tính_phí = total_tokens − input_tokens` khi có (gồm token thinking), không thì `output_tokens`. Đơn giá từ `GEMINI_PRICE_INPUT_PER_1M_USD`, `GEMINI_PRICE_OUTPUT_PER_1M_USD`, `GEMINI_PRICE_CACHED_PER_1M_USD` (thiếu giá cached thì dùng giá input), **không có giá mặc định**.

#### 4.2.5. `GET /api/v1/agent/observability/timeseries?hours=24&bucket=auto` (TASK-43, chuỗi thời gian)
- **Quyền**: như `/summary` (Admin JWT hoặc `X-Internal-Key`).
- **Query params**: `hours` (`1..720`, mặc định `24`), `bucket` (`5m | 15m | 1h | 6h | 1d | auto`). `auto`: ≤ 6h → `5m`; ≤ 48h → `1h`; ≤ 7 ngày → `6h`; còn lại `1d`. Quá 400 điểm trả `400`.
- **Biên bucket** theo giờ Việt Nam (`+07:00`). Bucket cuối là bucket chứa thời điểm hiện tại; bucket không có request vẫn có mặt với `requests: 0` và phân vị `null`.
- **Response Body (`200 OK`)**:
  ```json
  {
    "hours": 24, "bucket": "1h", "bucket_seconds": 3600, "timezone": "Asia/Ho_Chi_Minh",
    "from_epoch": 1796806800.0, "to_epoch": 1796893200.0,
    "target_latency_ms": 3000.0, "cost_configured": false,
    "total_requests": 0, "p95_ms": null, "p95_ms_llm_only": null,
    "series": [
      {
        "bucket_start": "2026-12-10T14:00:00+07:00", "from_epoch": 1796886000.0, "to_epoch": 1796889600.0,
        "requests": 0, "ok": 0, "errors": 0, "errors_online": 0, "offline": 0, "phi_blocked": 0, "cache_hits": 0,
        "p50_ms": null, "p95_ms": null, "p99_ms": null,
        "ttft_p50_ms": null, "ttft_p95_ms": null,
        "input_tokens": 0, "output_tokens": 0, "cached_tokens": 0,
        "est_cost_usd": null
      }
    ]
  }
  ```
  - `ok + errors_online + offline + phi_blocked = requests` (các nhóm rời nhau để vẽ cột chồng). `errors` = mọi trace `status = error`, kể cả offline có `error_code`.
  - Độ trễ tính mọi trace; TTFT chỉ tính trace qua Gemini thật (loại `cache_hit = 1` và offline). `p95_ms_llm_only` ở cấp tổng loại cache và offline để so sánh.
  - `from_epoch` / `to_epoch` của mỗi điểm dùng để đi sâu sang `GET /api/v1/agent/traces`.

#### 4.2.6. `GET /api/v1/agent/observability/slo` (TASK-43, SLO & error budget)
- **Response Body (`200 OK`)**:
  ```json
  {
    "target_success_rate_pct": 98.0, "target_latency_ms": 3000.0, "window_days": 7,
    "requests": 0, "good": 0, "sli_pct": null,
    "error_budget_total": 0.0, "error_budget_used": 0, "error_budget_remaining_pct": null,
    "burn_rate_1h": null, "burn_rate_6h": null,
    "window_truncated": false,
    "trace_coverage_note": "Kho trace giữ tối đa 5000 bản ghi / 30 ngày"
  }
  ```
  - Request "tốt" giữ định nghĩa TASK-11: không lỗi (`status != error`, không `error_code`) **và** chữ đầu tiên hiện trong `target_latency_ms`. PHI-blocked không bị tính xấu; offline có `error_code` bị tính xấu.
  - `error_budget_total = requests × (1 − target)`, `error_budget_used` = số request xấu, `error_budget_remaining_pct` có thể âm khi đã tiêu quá ngân sách.
  - `burn_rate_X = tỷ lệ xấu trong X giờ ÷ (1 − target)`; `null` khi không có request.
  - `window_truncated: true` khi trace cũ nhất trong kho mới hơn đầu cửa sổ SLO (kho bị cắt bởi giới hạn bản ghi hoặc mới triển khai).

#### 4.2.7. `GET /api/v1/agent/observability/alerts` (TASK-43, cảnh báo theo triệu chứng)
- Tính khi đọc, không chạy nền, không gửi ra kênh ngoài. Quy tắc: `backend/agent-service/app/observability/alert_rules.py`.
- **Response Body (`200 OK`)**:
  ```json
  {
    "evaluated_at_epoch": 1796887320.0,
    "alerts": [
      {
        "name": "AgentHighLatencyP95", "severity": "warning",
        "summary": "35% nông dân chờ quá 3 s mới thấy chữ đầu tiên trong 15 phút qua (P95 9,1 s)",
        "description": "P95 thời gian chờ chữ đầu tiên 15 phút > ngưỡng SLO (AGENT_SLO_FIRST_TEXT_MS)",
        "value": 9120.4, "threshold": 3000.0, "window_minutes": 15, "requests": 33,
        "since": "2026-12-10T14:05:00+07:00",
        "runbook_url": "https://github.com/duanhap/LAVITREE/blob/main/docs/runbooks/agent-high-latency.md",
        "traces_link": "/admin/traces?tab=traces&from_epoch=1796886420&to_epoch=1796887321&filter=slow"
      }
    ]
  }
  ```
- Quy tắc (cửa sổ ngắn chỉ xét khi ≥ 10 request): `AgentHighLatencyP95` (P95 15 phút > SLO, warning), `AgentHighErrorRate` (`status = error` > 2%, critical), `AgentHighOfflineFallback` (offline > 20%, critical), `AgentErrorBudgetFastBurn` (`burn_rate_1h > 14.4` và `burn_rate_6h > 6`, critical), `AgentStreamFinalSyncHigh` (`stream_final_mismatch = 1` > 50% trong 1 giờ, chỉ khi `AGENT_REAL_STREAMING` bật, info).
- `since`: bucket 5 phút đầu tiên trong cửa sổ vượt ngưỡng. `runbook_url` ghép từ `AGENT_RUNBOOK_BASE_URL` (mặc định thư mục `docs/runbooks/` trên GitHub).

#### 4.2.4. `GET /api/v1/agent/observability/prompts` (Quản lý phiên bản System Prompt)
- **Response Body (`200 OK`)**: `{ "active_version": "v1.0", "versions": [{ "version", "name", "description", "created_at", "temperature_default", "char_count", "sha256", "is_active", "content" }] }`.

---

### 4.3. `POST /internal/reindex` (Kích hoạt Tái lập Chỉ mục Vector & BM25 Nội bộ)
*Endpoint nội bộ dành cho Core API thông báo Agent Service khi Admin duyệt bài viết tri thức mới (`PATCH /api/v1/knowledge/sources/{id}/approve`)*
- **Network Scope**: Chỉ gọi nội bộ giữa các container trong Docker Network. Nginx chặn toàn bộ đường dẫn ngoài `/internal/*`.
- **Headers**:
  - `Content-Type: application/json`
  - `X-Internal-Key: <INTERNAL_API_SECRET>` (Bắt buộc; từ chối `401 Unauthorized` nếu sai key)
- **Request Body (`application/json`)**:
  ```json
  {
    "source_id": "0f801a5b-9ad7-40fa-ba30-efe06296910f",
    "action": "approve"
  }
  ```
  - `action`: `approve` | `unapprove` | `delete` | `manual`. Chỉ dùng để ghi log; Agent luôn xử lý giống nhau (xem dưới).
- **Khi nào Core gọi**: sau khi duyệt (đơn lẻ / hàng loạt: gọi **1 lần** cho cả lô), bỏ duyệt, xóa bài, hoặc khi Admin bấm nút "Đồng bộ lại chỉ mục".
- **Xử lý phía Agent** (dựng lại toàn bộ, idempotent, chạy nền):
  - Agent ghi nhận yêu cầu, trả `202 Accepted` ngay rồi dựng chỉ mục ở luồng nền (khoảng 20 giây với 22 bài trên CPU), nên chat không bị đứng và Core không vượt timeout 5s.
  - Truy vấn **toàn bộ** bài `IsManualApproved = true AND IsDeleted = false` bằng tài khoản DB chỉ đọc (`AGENT_DB_URL`).
  - Dựng lại ChromaDB (id document = `Id` của bản ghi) và BM25 từ đầu. Nhờ vậy bài bị bỏ duyệt hoặc bị xóa cũng được gỡ khỏi chỉ mục, và gọi lặp lại không sinh bản trùng. Không còn bài đã duyệt nào thì chỉ mục thành rỗng.
  - Yêu cầu đến giữa lúc đang dựng được gộp lại và chạy thêm đúng một lượt, nên lượt cuối luôn đọc dữ liệu mới nhất. Chỉ mục cũ vẫn phục vụ chat cho tới khi chỉ mục mới dựng xong.
  - DB lỗi: tự thử lại tối đa 5 lần, cách nhau 5 giây. Hết lượt thử thì **giữ nguyên chỉ mục cũ**, không dùng CSV seed (CSV chỉ dùng ở máy dev khi bật `RAG_ALLOW_CSV_FALLBACK=1`).
  - Agent cũng tự chạy một lượt khi khởi động, nên container mới có dữ liệu mà không cần chờ Admin duyệt bài.
- **Xử lý lỗi phía Core (best-effort)**: Việc duyệt trong PostgreSQL vẫn thành công kể cả khi Agent không phản hồi (timeout 5s). Agent trả `202` thì Core trả `"reindex_status": "accepted"` cho Admin. Agent lỗi hoặc timeout thì Core ghi log cảnh báo, trả `"reindex_status": "failed"` để Admin bấm "Đồng bộ lại".
- **Response Body (`202 Accepted`)**:
  ```json
  {
    "status": "accepted",
    "message": "Đã nhận yêu cầu tái lập chỉ mục tri thức",
    "timestamp": "2026-10-31T14:35:05Z"
  }
  ```
- **Xem kết quả**: `GET /internal/reindex/status` (cùng header `X-Internal-Key`) trả về lượt chạy gần nhất. `last_error` chỉ là mã lỗi (`database_unavailable` | `configuration_error` | `internal_error`), không chứa chi tiết hạ tầng:
  ```json
  {
    "running": false,
    "pending": false,
    "indexed_documents": 19,
    "last_success_at": "2026-10-31T14:35:25+00:00",
    "last_failure_at": null,
    "last_error": null
  }
  ```

---


### 3.12. Quản trị & Hiển thị Cẩm nang Bệnh học Biên tập (`/api/v1/handbook/...` — TASK-27)

#### 3.12.1. `GET /api/v1/handbook/articles/{classCode}` (Công khai)
*Lấy bài viết cẩm nang chuẩn biên tập cho trang `/handbook/:classCode`. Nếu chưa có bài hoặc bài đang là DRAFT, trả về `is_fallback: true` để frontend tự động hiển thị ghép nối đoạn trích cũ theo TASK-20.*
- **Response (`200 OK`)**:
  ```json
  {
    "class_code": "Tomato___Late_blight",
    "is_fallback": false,
    "status": "PUBLISHED",
    "article": {
      "content_markdown": "# Bệnh mốc sương...",
      "faq": [
        { "question": "Nên phun thuốc lúc nào?", "answer": "Phun vào lúc chiều mát..." }
      ],
      "author_name": "Ban Biên tập Kỹ thuật Lavitree",
      "updated_at": "2026-11-25T02:50:00Z",
      "review_reason": null
    }
  }
  ```

#### 3.12.2. `GET /api/v1/handbook/admin/articles/{classCode}` (`ExpertOrAdmin`)
*Lấy đầy đủ thông tin bài viết biên tập (kể cả DRAFT, NEEDS_REVIEW), kèm danh sách các đoạn trích tri thức nguồn đã duyệt để phục vụ trình soạn thảo Markdown 2 cột.*
- **Headers**: `Authorization: Bearer <jwt_token>`

#### 3.12.3. `PUT /api/v1/handbook/admin/articles/{classCode}` (`ExpertOrAdmin`)
*Lưu nháp hoặc xuất bản bài cẩm nang bệnh học.*
- **Request Body**:
  ```json
  {
    "content_markdown": "## Giới thiệu bệnh...",
    "faq": [
      { "question": "Câu hỏi 1", "answer": "Trả lời 1" }
    ],
    "author_name": "Kỹ sư Nguyễn Văn A",
    "status": "PUBLISHED"
  }
  ```

#### 3.12.4. `POST /api/v1/handbook/admin/articles/{classCode}/review-ack` (`ExpertOrAdmin`)
*Admin xác nhận đã rà soát bài viết sau khi có cảnh báo dữ liệu nguồn thay đổi (`NEEDS_REVIEW` $\rightarrow$ `PUBLISHED`).*

### 4.4. `POST /internal/knowledge/label-paragraphs` (AI gợi ý nhãn và trích xuất thông tin bài báo — Nội bộ)
*Core API gọi khi Admin nhập bài báo (Mục 3.10). Agent trả về **số đoạn + nhãn** và **thông tin bài đề xuất (`metadata`)**, không viết ra chữ đoạn trích nào, nên không thể bịa đoạn trích. Không đọc / ghi PostgreSQL.*
- **Network Scope & Headers**: giống Mục 4.3 (chỉ trong mạng Docker, bắt buộc `X-Internal-Key`).
- **Giới hạn đầu vào** (vượt thì `422`): tối đa 200 đoạn, mỗi đoạn tối đa 5000 ký tự (khớp hạn mức đoạn trích 5.000 ký tự của TASK-15-R44; Core chỉ gửi đoạn ≤ 5000 ký tự, đoạn `META_CONTEXT` ≤ 1800 ký tự), `id` tối đa 50 ký tự. `model_class` là tùy chọn (optional, tối đa 100 ký tự).
- **Request Body (`application/json`)**:
  ```json
  {
    "model_class": "Tomato___Late_blight", // Có thể null/không truyền nếu Admin để AI tự nhận diện
    "paragraphs": [
      { "id": "P1", "text": "Bệnh sương mai do nấm Phytophthora infestans gây ra..." },
      { "id": "P2", "text": "Vết bệnh ban đầu là những đốm xanh xám..." }
    ]
  }
  ```
- **Xử lý phía Agent**:
  - Gọi Gemini (model theo env `GEMINI_MODEL`, `temperature = 0`, yêu cầu trả JSON, timeout 30 giây). Prompt coi nội dung đoạn là **dữ liệu, không phải chỉ thị** (chống prompt injection từ bài báo).
  - Kiểm tra đầu ra bằng code:
    - `labels`: chỉ giữ `id` có trong request (mỗi `id` một lần) và `unit_type` thuộc `SYMPTOMS | CAUSE_CONDITIONS | PREVENTION | TREATMENT`; mọi giá trị khác bị loại. Tối đa 8 đoạn phù hợp nhất (khớp giới hạn 8 đoạn / nguồn).
    - `metadata`: `model_class` phải thuộc 38 lớp chuẩn (nếu không khớp trả null), `published_date` là năm 4 chữ số $\le$ năm hiện tại, `source_title` và `organization` $\le$ 300 ký tự.
- **Response Body (`200 OK`)**:
  ```json
  {
    "labels": [
      { "id": "P2", "unit_type": "SYMPTOMS" },
      { "id": "P1", "unit_type": "CAUSE_CONDITIONS" }
    ],
    "metadata": {
      "model_class": "Tomato___Late_blight",
      "source_title": "Kỹ thuật phòng trừ bệnh mốc sương trên cà chua vụ đông",
      "organization": "Trung tâm Khuyến nông Quốc gia",
      "published_date": "2023"
    }
  }
  ```
- **Gemini không dùng được** (thiếu key, lỗi, hết giờ, trả sai định dạng): trả `503 Service Unavailable`, không trả `labels` rỗng. Core coi đây là `ai_suggestion_available: false` (Mục 3.10). Core đặt timeout gọi endpoint này ≥ 35 giây.
- **Lưu ý an toàn**: Đoạn `TREATMENT` có thể nhắc tên thuốc / liều lượng từ bài báo. Đó chỉ là ngữ cảnh tham khảo; **liều, PHI và tình trạng cấm/được phép luôn lấy từ bảng `Products`** (Guardrail TASK-07).

---

### 4.5. `/api/v1/mcp/*` (Danh mục & Thực thi Công cụ MCP Nội bộ)
*Lớp dispatcher REST + JSON Schema cho 5 công cụ chỉ đọc (`lookup_disease_knowledge`, `check_weather_risk`, `query_pesticide_store`, `verify_phi_safety`, `lookup_farmer_history`). Không phải giao thức MCP JSON-RPC.*
- **Network Scope & Headers**: giống Mục 4.3 (chỉ trong mạng Docker, bắt buộc `X-Internal-Key`, sai hoặc thiếu thì `401`).
- **`GET /api/v1/mcp/tools`**: trả `{"tools": [{"name", "description", "inputSchema"}]}`.
- **`POST /api/v1/mcp/tools/{tool_name}`**: body `{"arguments": {...}}`, trả `{"tool", "is_error", "result", "error_code", "error_message", "execution_time_ms"}`.
- **Mã lỗi** (`detail` luôn là thông báo chung, không có chi tiết nội bộ):
  - `404`: không có tool này.
  - `422`: tham số thiếu, thừa hoặc sai kiểu.
  - `503`: Core API lỗi, không kết nối được hoặc trả dữ liệu thiếu/sai. Tool không tự tạo dữ liệu thay thế; ReAct Loop (TASK-07) dựa vào lỗi này để chuyển sang phác đồ ngoại tuyến.
  - `500`: lỗi nội bộ khác.
- **`query_pesticide_store`** luôn chỉ trả thuốc được cấp phép; không có tham số để lấy thuốc cấm.
- **`lookup_farmer_history`** *(TASK-14)* chỉ nhận `limit` (1–10) và `include_profile` (bool); **tuyệt đối không nhận `user_id` từ LLM** (Agent tự gắn `user_id` từ JWT `UserContext` qua `ContextVar` để chống IDOR tuyệt đối).

---

### 4.6. Bộ nhớ Hội thoại Bền vững & Hồ sơ Nông dân (TASK-14 — Core API)
- **Public User Routes (`[Authorize]`, lọc tuyệt đối theo `UserId` từ JWT claims)**:
  - `GET /api/v1/chat/sessions?limit=30`: Danh sách phiên chat chưa xóa mềm của chính user, sắp xếp `LastMessageAt DESC`.
  - `GET /api/v1/chat/sessions/{conversationId}`: Chi tiết phiên chat kèm `messages` theo thứ tự `SequenceNumber` (trả `404` nếu không tồn tại hoặc thuộc user khác).
  - `DELETE /api/v1/chat/sessions/{conversationId}`: Xóa mềm phiên chat của chính user **và mọi tin nhắn của phiên** (`404` nếu không thuộc quyền sở hữu). Mã đã xóa không dùng lại được (xem `410` bên dưới).
  - `GET /api/v1/chat/profile` & `PUT /api/v1/chat/profile`: Đọc / cập nhật `FarmerProfile` (`default_location`, `primary_crops`, `is_vietgap`, `is_organic`, `farm_notes`).
- **Internal Agent Routes (bắt buộc `X-Internal-Key` so khớp constant-time; chặn `404` tại `nginx.conf` ngoài Internet)**:
  - `GET /api/v1/internal/chat/sessions/{conversationId}?userId={guid}`: Đọc phiên + bản tóm tắt nén cho `agent-service` (`403` nếu sai chủ sở hữu; `410` nếu phiên đã bị xóa; không gửi `userId` thì chỉ dùng để tra chủ sở hữu khi người gọi là khách).
  - `POST /api/v1/internal/chat/sessions/{conversationId}/turns`: Ghi 1 lượt `user` + `assistant`, cập nhật `summary`, `harvest_days_left`, `assistant_metadata` (`403` nếu ghi vào phiên của user khác; `410` nếu phiên đã bị xóa, với mọi user). Các lần ghi và xóa cùng `conversationId` được xếp hàng bằng advisory lock.
  - `harvest_days_left` ở mọi route đọc là số ngày **tính đến lúc trả lời**: Core trừ số ngày đã trôi qua từ `LastMessageAt` theo lịch Việt Nam, không nhỏ hơn 0. Lượt không gửi lại số ngày thì Core tự trừ dần.
  - Agent trả `410` cho `POST /api/v1/agent/chat` khi `conversation_id` đã bị xóa.
  - `GET /api/v1/internal/farmers/{userId}/diagnosis-history?limit=5`: Đọc tối đa 10 `DiagnosisRecords` gần nhất của `userId`.
  - `GET /api/v1/internal/farmers/{userId}/profile`: Đọc `FarmerProfile` của `userId`.

---

### 4.7. Phê duyệt Phác đồ AI có Con người Giám sát (`/api/v1/plan-approvals` — TASK-36 & TASK-37 / DAY27)
*Cho phép nông dân đã đăng nhập gửi trực tiếp tin nhắn phác đồ `[DRAFT_RECOMMENDATION]` của Lavi lên Kỹ sư nông nghiệp xác nhận, điều chỉnh hoặc từ chối kèm nhật ký kiểm toán append-only (`audit_log`).*

- **`POST /api/v1/plan-approvals`** (`[Authorize]`, rate limit `plan_approval_policy`: 10 phiếu / 10 phút / user, tối đa 20 phiếu `PENDING` / user):
  - **Request Body** *(BUG-301 — Server không nhận nội dung phác đồ hay ngữ cảnh PHI từ client)*:
    ```json
    {
      "conversation_id": "conv-...",
      "trace_id": "trace-...",
      "farmer_notes": "Ghi chú thêm của nông dân (tùy chọn, <= 500 ký tự)"
    }
    ```
  - **Đối chiếu phía Server**:
    - Tìm `ChatSession` theo `(ConversationId, UserId từ JWT)`; không tồn tại hoặc thuộc user khác đều trả `404 Not Found` (tránh dò mã phiên).
    - Tìm tin nhắn `assistant` có `metadata.trace_id == trace_id`; không thấy trả `404` (*"Câu trả lời chưa được lưu, vui lòng thử lại sau vài giây."*).
    - Chỉ chấp nhận tin nhắn có `[DRAFT_RECOMMENDATION]` (hoặc `metadata.is_draft_recommendation = true`), ngược lại trả `400 Bad Request`.
    - `draft_answer`, `user_question`, `disease_code`, `harvest_days_left`, `location` đều đọc hoàn toàn từ `ChatMessages` (snapshot metadata của lượt đó, fallback `ChatSession`).
  - **Idempotency & Chống trùng đồng thời (BUG-302)**: Ràng buộc bởi Unique Index `UX_ChatPlanApprovals_User_Conv_Trace`; nếu phiếu đã tồn tại hoặc 2 request đến song song (PostgreSQL `23505`), trả lại `200 OK` phiếu hiện có. Tạo mới trả `201 Created` với `status: "PENDING"` và mục `action: "SUBMITTED"` trong `audit_log`. Vượt rate limit hoặc quá 20 phiếu `PENDING` trả `429 Too Many Requests`.
- **`GET /api/v1/plan-approvals/my?conversationId=...&limit=50`** (`[Authorize]`):
  - Chỉ trả các phiếu thuộc đúng `UserId` từ JWT (chống IDOR), sắp xếp `CreatedAt DESC`.
- **`GET /api/v1/plan-approvals/admin?status=PENDING|APPROVED|MODIFIED|REJECTED|ALL&limit=50`** (`[Authorize(Policy = "ExpertOrAdmin")]`):
  - Hàng đợi duyệt phác đồ cho Kỹ sư tại `/admin/escalations`, ưu tiên `PENDING` lên đầu, kèm `pending_count`, `farmer_name`, `farmer_phone`, `disease_name_vi` và `audit_log`.
- **`PATCH /api/v1/plan-approvals/{id}/review`** (`[Authorize(Policy = "ExpertOrAdmin")]`):
  - **Request Body**: `{ "status": "APPROVED" | "MODIFIED" | "REJECTED", "reviewer_notes"?, "revised_answer"? }`
  - **Quy tắc nghiệp vụ & Chống ghi đè đồng thời (NIT-304)**:
    - Chỉ cho phép duyệt khi phiếu đang ở trạng thái `PENDING`; phiếu đã duyệt trả `409 Conflict`.
    - Bảo vệ bằng concurrency token `xmin` của PostgreSQL (`DbUpdateConcurrencyException` $\rightarrow$ `409 Conflict`), đảm bảo không mất dòng audit khi 2 kỹ sư duyệt cùng lúc.
    - Khi `status = "MODIFIED"` bắt buộc có `revised_answer`; khi `status = "REJECTED"` bắt buộc có `reviewer_notes`. Tự động nối thêm `{ action, actor_name, actor_role, note, at }` vào mảng JSONB `audit_log`.

---

### 4.8. Kế hoạch Chăm vườn Cá nhân (`/api/v1/care-plans` & Agent Read/Write — TASK-38 & TASK-39)
*Quản lý kế hoạch chăm vườn theo từng cây/lô cho tài khoản đã đăng nhập (`[Authorize]`), lọc tuyệt đối theo `UserId` từ JWT (trả `404` cho kế hoạch/đề xuất/lịch sử không tồn tại hoặc thuộc user khác) và thực thi chốt chặn PHI + thuốc cấm dùng chung trong `CarePlanValidator`. Ranh giới Nhóm A (tự ghi + Hoàn tác) và Nhóm B (Thẻ đề xuất bấm Áp dụng) do Core Server cưỡng chế.*

- **Public User Routes (`[Authorize]`, rate limit ghi `care_plan_policy`: 60 requests / 10 phút / user)**:
  - `GET /api/v1/care-plans?status=ACTIVE|DONE|ARCHIVED|ALL`: Danh sách kế hoạch của tôi kèm `steps` và các trường do server tự tính (`days_to_harvest`, `max_phi_days`, `last_safe_spray_date`, `missing_fields`, `phi_warnings`, `row_version`).
  - `GET /api/v1/care-plans/plants`: Danh sách loài cây (`PlantCategories`) cho ô chọn tạo/sửa kế hoạch.
  - `GET /api/v1/care-plans/{id}`: Chi tiết 1 kế hoạch (`404` nếu không tồn tại hoặc của người khác).
  - `POST /api/v1/care-plans`: Tạo kế hoạch (kèm tùy chọn `steps`; tối đa 30 kế hoạch/user và 40 bước/kế hoạch; vượt trả `422`).
  - `PATCH /api/v1/care-plans/{id}`: Sửa thông tin kế hoạch. Truyền `row_version` (`xmin`) để chống ghi đè 2 tab (`409 Conflict`). Dời `harvest_date` sớm hơn làm bước `SPRAY` hiện có vi phạm PHI $\rightarrow$ trả `422` kèm `conflicting_steps` (không tự xóa/dời bước).
  - `DELETE /api/v1/care-plans/{id}`: Xóa mềm kế hoạch (`204 No Content`).
  - `POST /api/v1/care-plans/{id}/steps`, `PATCH /api/v1/care-plans/{id}/steps/{stepId}`, `DELETE /api/v1/care-plans/{id}/steps/{stepId}`: Thêm/sửa/đánh dấu `DONE`/`SKIPPED`/xóa bước. Bước `SPRAY` kiểm tra `Product.IsAllowed == true`, không thuộc `BannedSubstances` và `scheduled_date + phi_days <= harvest_date` (`422` kèm ngày cuối được phun).
  - *(TASK-39)* `GET /api/v1/care-plans/proposals?status=PENDING|APPLIED|DISMISSED|EXPIRED|FAILED|ALL`: Danh sách đề xuất thay đổi Nhóm B của chính user (bền vững qua tải lại trang).
  - *(TASK-39)* `POST /api/v1/care-plan-proposals/{id}/apply`: Áp dụng đề xuất trong 1 transaction; kiểm tra `BasePlanXmin` (`409 PLAN_CONFLICT` nếu kế hoạch đã đổi), hết hạn (`409 PROPOSAL_EXPIRED`), chạy lại toàn bộ `CarePlanValidator` (nếu không còn hợp lệ trả `422` và chuyển `FAILED` + `failure_reason`), ghi `CarePlanRevisions` với `actor_type = "LAVI"`.
  - *(TASK-39)* `POST /api/v1/care-plan-proposals/{id}/dismiss`: Đánh dấu đề xuất `DISMISSED`.
  - *(TASK-39)* `GET /api/v1/care-plans/{id}/revisions?limit=30`: Lịch sử chỉnh sửa của kế hoạch kèm `actor_type` (`USER` / `LAVI` / `EXPERT`) và cờ `can_undo`.
  - *(TASK-39)* `POST /api/v1/care-plans/{id}/revisions/{revisionId}/undo`: Hoàn tác bản ghi lịch sử gần nhất trong 1 transaction (`409` nếu có sửa đổi mới hơn chưa hoàn tác; chạy lại `CarePlanValidator`), trả `{ "undone": true, "plan": CarePlan | null }`.
- **Internal Agent Routes (bắt buộc `X-Internal-Key` fail-closed; bị chặn `404` tại `nginx.conf` ngoài Internet)**:
  - `GET /api/v1/internal/farmers/{userId}/care-plans?status=ACTIVE`: Liệt kê tóm tắt tối đa 30 kế hoạch của `userId`.
  - `GET /api/v1/internal/farmers/{userId}/care-plans/{planId}`: Đọc chi tiết 1 kế hoạch của `userId` (`404` nếu không khớp chủ).
  - `POST /api/v1/internal/farmers/{userId}/care-plans/{planId}/agent-edits`: Thực thi thao tác Nhóm A (tối đa 5 lượt/trace, idempotent theo `idempotency_key`). Nếu chứa thao tác Nhóm B (`create_plan`, `delete_plan`, `harvest_date`, `SPRAY`, `delete_step`, `DONE`/`ARCHIVED`) $\rightarrow$ trả `403` với `error_code = "PROPOSAL_REQUIRED"`.
  - `POST /api/v1/internal/farmers/{userId}/care-plan-proposals`: Tạo đề xuất Nhóm B (tối đa 3 đề xuất/trace, idempotent theo `idempotency_key`), chạy thử `CarePlanValidator` ngay lúc tạo (`422` nếu vi phạm PHI/thuốc cấm) và trả kèm `preview_last_safe_spray_date`. Agent gửi `plant_name` (tên tiếng Việt) thay cho `plant_id`; Core tra danh mục và trả lại tên chuẩn trong `operations` (`422 PLANT_NOT_FOUND` kèm danh mục nếu tên lạ). Core điền `disease_name_vi` theo `disease_code`; mã lạ, hoặc khi tạo kế hoạch mà mã không thuộc loài cây đã chọn, trả `422 DISEASE_NOT_FOUND` kèm các mã dùng được. Ngày thu hoạch hoặc ngày bước chưa làm nằm trước hôm nay (giờ Việt Nam) bị từ chối `422 DATE_IN_PAST`. Hai quy tắc này áp dụng cả cho `agent-edits`. Với `auto_arrange: true` (người dùng không tự nêu ngày cho việc nào), Core xếp lại ngày của `create_plan` theo quy tắc lịch (ngày bận, mưa, số lần phun một ngày, khoảng cách và số lần tối đa theo nhãn, thời gian cách ly; thứ tự dọn lá bệnh → phun → kiểm tra lại → bón phân), trả `operations` theo ngày mới và `schedule_notes` nêu việc nào đã dời, vì sao; `schedule_summary` là một câu ngắn cho người dùng. `extra_busy_dates` (tối đa 14 ngày `YYYY-MM-DD`): ngày bận người dùng vừa nói trong chat, chỉ dùng cho lần xếp này.
- **Mở rộng `POST /api/v1/agent/chat` & SSE (Mục 4.1)**:
  - Thêm 2 trường tùy chọn chuẩn UUID: `plan_id` (TASK-38) và `step_id` (TASK-39 — tập trung trả lời vào đúng 1 bước khi nông dân kéo thả bước hoặc bấm *"Hỏi về bước này"*).
  - Thêm 2 sự kiện SSE:
    - `plan_update`: `{ plan_id, plan_title, revision_ids, summary, idempotent_replay }` (khi Lavi ghi Nhóm A; Web tự làm mới khung phải và hiển thị thẻ có nút **[Hoàn tác]**).
    - `plan_proposal`: `{ proposal_id, care_plan_id, care_plan_title, summary, operations, expires_at, preview_last_safe_spray_date, idempotent_replay }` (khi Lavi tạo đề xuất Nhóm B; Web hiển thị thẻ diff có nút **[Áp dụng] [Bỏ qua]**).
  - `final_answer` và `assistant_metadata` lưu kèm mảng `plan_updates` & `plan_proposals`. Mọi lượt có `plan_id` hoặc gọi bất kỳ tool kế hoạch nào (`list_my_care_plans`, `get_care_plan`, `edit_care_plan`, `propose_care_plan_change`) đều loại tuyệt đối khỏi `PhiSafeResponseCache`.

#### 4.8.x. Bộ lập lịch Kế hoạch chăm vườn *(TASK-49)*
Code tính toàn bộ ngày, số lần, liều; Lavi chỉ đề xuất và giải thích; người dùng bấm Áp dụng. Tất cả route người dùng cần JWT; kế hoạch của người khác trả `404`.

| Phương thức & đường dẫn | Mô tả |
|---|---|
| `GET /api/v1/care-schedule/preferences` | Cài đặt lịch của chính mình: `{ busy_weekdays: [1..7], busy_dates: [{date, note}], max_sprays_per_day, preferred_time_of_day }` (1 = Thứ Hai … 7 = Chủ nhật). |
| `PUT /api/v1/care-schedule/preferences` | Ghi đè toàn bộ. `422` khi: bận cả 7 ngày, `max_sprays_per_day` ngoài 1–3, quá 60 ngày bận, ngày bận quá 1 năm tới, `preferred_time_of_day` khác `SANG_SOM` / `CHIEU_MAT` / null. |
| `POST /api/v1/care-plans/{id}/schedule-preview` | Body `{ product_ids: [1..10 id], start_date?: "YYYY-MM-DD" }` (mặc định hôm nay, không trước hôm nay, không quá 365 ngày). **Không ghi DB.** Rate limit `care_schedule_preview_policy` 20 lần / 10 phút / user. Trả `SchedulePreviewResponse`. Kế hoạch phải `ACTIVE`. |
| `POST /api/v1/care-plans/{id}/schedule-apply` | Body = body preview + `fingerprint`, `row_version` lấy từ preview. Server **tính lại**; khác `fingerprint` → `409 { error_code: "SCHEDULE_STALE", detail, preview }` (bản nháp mới). Kế hoạch đổi ở tab khác → `409 PLAN_CONFLICT`. Bản nháp rỗng → `422 SCHEDULE_EMPTY`. Thành công → `{ added_step_count, plan }`, mỗi bước ghi 1 revision `ADD_STEP` (actor `USER`). |
| `POST /api/v1/internal/farmers/{userId}/care-plans/{planId}/schedule-proposals` | Chỉ Agent (`X-Internal-Key`). Body = body preview + `extra_busy_dates` (≤14, chỉ dùng lần này), `trace_id`, `conversation_id`, `idempotency_key`. Tạo thẻ đề xuất nhóm B gồm các thao tác `add_step` → `201 { proposal, preview }`; bản nháp rỗng → `200 { proposal: null, preview }`. |

**`SchedulePreviewResponse`**: `{ plan_id, start_date, harvest_date, steps: [{ step_type (SPRAY|FERTILIZE|NOTE|HARVEST), scheduled_date, time_of_day, product_id, product_name, dosage_text, title, reasons[], forecast_available }], warnings: [{ code, product_id, product_name, detail }], last_safe_spray_date, weather: { available, is_simulated, missing_location, forecast_until }, fingerprint, row_version }`.
- `reasons`: `MOVED_RAIN|MOVED_BUSY|MOVED_CONFLICT:<ngày gốc>→<ngày mới>`, `LATE_INTERVAL`, `NO_ROTATION`, `SAME_DAY_SPRAY`.
- `warnings.code`: `MISSING_RULE`, `NOT_ALLOWED`, `PHI_UNKNOWN`, `MISSING_HARVEST_DATE`, `DROPPED_PHI`, `NO_ROTATION`, `NO_LIMIT_CAP`, `NO_SLOT_FOUND`, `TRUNCATED`, `SIMULATED_WEATHER`.
- Dữ liệu thời tiết mô phỏng (chỉ Development / `ENABLE_DEV_FALLBACK=true`) **không bao giờ dời ngày**, chỉ gắn cờ.

**Thay đổi trên API kế hoạch sẵn có**:
- Bước có thêm `time_of_day` (`SANG_SOM` | `CHIEU_MAT` | null; sửa bằng `time_of_day` / `clear_time_of_day`) và loại `FERTILIZE` (bắt buộc là sản phẩm `Vật tư canh tác` còn được phép).
- `CarePlanResponse.schedule_warnings: [{ code: INTERVAL_TOO_SHORT|OVER_MAX|BUSY_DAY|SPRAY_CONFLICT, step_id, step_title, detail, message }]`: cảnh báo cho bước người dùng tự sửa (vẫn lưu được).
- Đề xuất của Lavi (dry-run lúc tạo và lúc Áp dụng) vi phạm khoảng cách tối thiểu, số lần tối đa, ngày bận hoặc số lần phun / ngày → `422 { error_code: "SCHEDULE_RULE_VIOLATION", field: "scheduled_date" }`.
- Agent: MCP tool `suggest_care_schedule(plan_id, product_ids, start_date?, extra_busy_dates?)` (không nhận `user_id`, không cache, phát SSE `plan_proposal`), prompt `v1.4`.

#### 4.8.y. Dòng thời gian hồi phục của Kế hoạch *(TASK-73)*
- `GET /api/v1/care-plans/{id}/timeline` (JWT bắt buộc; kế hoạch của người khác trả `404`):
  - Trả về hành trình hồi phục gắn với kế hoạch: `{ care_plan_id, care_plan_title, plant_name, harvest_date, diagnoses[], completed_steps[], events[] }`.
  - `events[]` hợp nhất theo thời gian các mốc `DIAGNOSIS`, `STEP_DONE`, `EXPERT_CONCLUSION` và `HARVEST_MILESTONE`.

### 4.9. Ca chuyên gia (`/api/v1/expert-threads`)
Bắt buộc JWT. Nông dân chỉ xem được ca của mình. Ca của người khác trả `404`. "Chuyên gia" trong bảng là role `EXPERT` hoặc `ADMIN`.

| Phương thức & đường dẫn | Ai dùng | Mô tả |
|---|---|---|
| `GET /mine` | Nông dân | Danh sách ca của mình |
| `GET /timeline` | Nông dân, chuyên gia | Một dòng thời gian gộp mọi ca của một nông dân |
| `GET /farmers?view=open\|mine\|closed\|all&q=&page=&page_size=` | Chuyên gia | Hàng chờ gom theo nông dân: `{ total, counts: { open, mine, closed }, items: [{ farmer_id, farmer_name, farmer_phone, cases[] }] }` |
| `GET /admin` | Chuyên gia | Danh sách ca dạng phẳng |
| `GET /unread-count`, `GET /by-case` | Cả hai | Số ca chưa đọc; tìm ca theo nguồn |
| `GET /{id}/messages` | Cả hai | Tin nhắn của một ca |
| `POST /{id}/messages`, `POST /{id}/messages/image` | Cả hai | Gửi chữ hoặc ảnh. `reply_to_id` là tin được trích dẫn, khác ca thì trả `400` |
| `POST /{id}/claim`, `DELETE /{id}/claim` | Chuyên gia | Nhận ca, trả ca. Ca đã có người khác giữ thì trả `409` |
| `POST /{id}/conclusion` | Chuyên gia | Gửi kết luận và chốt ca |
| `POST /{id}/read` | Cả hai | Đánh dấu đã đọc |

`GET /api/v1/medicines/doses` (chỉ `EXPERT`) trả tình trạng liều của mọi sản phẩm, phục vụ trang Quản lý liều sản phẩm: `{ id, name, medicine_type, active_ingredient, is_allowed, plants: [{ plant_name, state: "ok" | "review" | "missing" }], needs_work }`. Số `productsNeedingDose` ở `/admin/stats/todo` đếm `needs_work` (quản trị viên nhận `null`).

### 4.10. `POST /internal/plant-check` (Gemini xem lại cây trong ảnh — Nội bộ)
Core gọi trong lúc khám (Mục 3.1) khi người dùng **không** chọn cây, ảnh là lá cây và máy đang chắc chắn. Mục đích: ảnh cây ngoài 14 cây không còn bị trả lời chắc chắn.
- **Header**: `X-Internal-Key`. Nginx chặn `/internal/` từ internet.
- **Request**: `{ "image_base64": "...", "mime_type": "image/jpeg" }` (jpeg, png, webp; tối đa 10MB; Core đã xóa EXIF/GPS trước khi gửi).
- **Response `200`**: `{ "choice": "Tomato", "confidence": 0.95 }`. `choice` là một trong 14 mã cây, `other`, `not_plant` hoặc `unsure`. Không có tên bệnh hay thuốc.
- **Lỗi**: `401` sai khóa, `422` ảnh sai định dạng, `503` Gemini không trả lời sau tối đa hai lượt gọi.
- **Core dùng thế nào**: `choice` là cây khác, `other` hoặc `not_plant` → `is_uncertain = true`, đổi `warning`, thêm `plant_doubt` (mã cây hoặc `other`), không kèm hướng dẫn và thuốc. Giống cây của máy, `unsure`, lỗi hoặc quá hạn chờ (`PLANT_CHECK_TIMEOUT_SECONDS`, mặc định 8 giây) → giữ nguyên kết quả.
- **Tắt**: `PLANT_CHECK_ENABLED=false` ở Core.
