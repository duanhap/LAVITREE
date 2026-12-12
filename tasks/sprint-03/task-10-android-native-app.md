# TASK-10: Hoàn thiện ứng dụng Android Native (Kotlin, Jetpack Compose, CameraX)

* **Sprint**: Sprint 3
* **Phân hệ**: `mobile/android`
* **Trạng thái**: `[/] IN PROGRESS` *(PR 1–3 đã merge; E2E trên Emulator với DB local đã chạy ở TASK-35 ngày 12/12/2026, chờ review. Còn 2 điểm mở: OOD để lọt ảnh trong nhà ở ai-service, chưa thử điện thoại thật)*
* **Người phụ trách**: Thành viên A / AI Agent
* **Độ ưu tiên**: `P0 - Bắt buộc cốt lõi`
* **Nhánh Git**: `feat/task-10-android-native-app`, tách thẳng từ `origin/main` (PR #83 và #84 đã merge):
  ```bash
  git fetch origin
  git switch --no-track -c feat/task-10-android-native-app origin/main
  ```
  Không `checkout main` cũ. Không stash / sửa / commit file migration `20261201185610_*` đang sửa dở (chỉ mất BOM).
* **Chia 3 PR**: PR 1 = Pha 1–2 · PR 2 = Pha 3 · PR 3 = Pha 4–5. Xong mỗi PR thì DỪNG chờ review; không tự commit/push (`.harness/AGENTS.md` mục 2.8). Nhánh của PR 2, PR 3 tách từ `origin/main` sau khi PR trước đã merge, đặt tên `feat/task-10-android-chat`, `feat/task-10-android-handbook-store`.

---

## 1. BỐI CẢNH & MỤC TIÊU (CONTEXT & OBJECTIVES)

### Hiện trạng mã nguồn Android (kế thừa Sprint 2 — TASK-A04)
- Đã có khung dự án Gradle 8.6 (AGP 8.4.1, Kotlin 1.9.23, Compose BOM 2024.04.01, CameraX 1.3.3, Coil 2.6.0, Retrofit 2.11.0, OkHttp 4.12.0, ExifInterface 1.3.7), Design Tokens (`Color.kt`, `Theme.kt`, `Type.kt`) và font `Be Vietnam Pro`, ảnh thương hiệu (`lavitree_logo.webp`, `lavi_avatar.webp`, `lavi_3d_happy.webp`), cấu hình `BuildConfig.API_BASE_URL` và `network_security_config.xml` (release bắt buộc HTTPS, debug cho phép HTTP tới `10.0.2.2`/`localhost`).
- Đã có nguyên mẫu 4 màn hình (`HomeScreen`, `ScanScreen`, `DiagnosisResultScreen`, `ChatScreen`) và tiện ích xoay/nén EXIF `ImagePreparation.kt`, nhưng còn dang dở nhiều hạng mục cốt lõi chuyển từ Sprint 2:
  - **BUG-102**: `ScanScreen` mới chỉ chọn ảnh từ thư viện; chưa xin quyền Camera lúc chạy, chưa gắn CameraX `PreviewView` và khung ngắm chuẩn 15–20cm.
  - **BUG-58**: `ImagePreparation.kt` đã có mã nguồn xoay EXIF, nén JPEG ≤ 1600px nhưng chưa kiểm chứng luồng chụp thật / chọn ảnh dọc.
  - **BUG-103**: Đã đổi chữ ở `HomeScreen`, cần kiểm tra hiển thị thực tế khi chạy app.
  - **BUG-104**: Chưa chạy thử luồng khám lá E2E trên Emulator / thiết bị thật và xác nhận Logcat không rò rỉ `Authorization` hoặc nội dung ảnh.
  - **BUG-108**: `ChatScreen` chưa đọc stream SSE thật; nút Sổ tay/Lịch sử ở Home chưa có route đích; `DiagnosisResultScreen` chưa nối vào `NavHost`.
  - **Thiếu đồng bộ với Web Portal & API Sprint 3**: Chưa có Bottom Navigation 5 tab, chưa có Đăng nhập/Đăng ký/Lưu JWT an toàn, chưa có Sổ tay bệnh học (ưu tiên Cẩm nang biên tập TASK-27 + fallback TASK-20), chưa có Lịch sử khám cá nhân & gửi chuyên gia, chưa có Cửa hàng vật tư (`unit`, `resolved_usage` TASK-32, giỏ hàng, đặt COD, đơn hàng của tôi), chưa đồng bộ phiên chat `/api/v1/chat/sessions` & Hồ sơ vườn `/api/v1/chat/profile` (TASK-14), và còn một số lỗi chuẩn UI (`Color(0x...)` cứng trong `ChatScreen.kt`, lộ mã bệnh `___` trong `DiagnosisResultScreen.kt` & `ChatScreen.kt`).

### Mục tiêu
Hoàn thiện ứng dụng Android Native đạt chất lượng sản phẩm đồng nhất với Web Portal, tối ưu thao tác 1 tay ngoài đồng ruộng (vùng chạm ≥ 48dp, cỡ chữ ≥ 16sp cho nội dung, sáng dễ đọc ngoài nắng), không chứa màn hình Admin (`docs/spec/screens.md`), không hardcode secret/domain, và tuân thủ chặt chẽ kiến trúc **MVVM + StateFlow** tách lớp rõ ràng.

### Tài liệu tham chiếu (SSOT)
- Quy tắc dự án: `.harness/AGENTS.md`, `.harness/workflow.md`, `.harness/task-template.md`
- Danh mục màn hình & quy tắc nghiệp vụ: `docs/spec/screens.md`
- Hệ thống thiết kế & ánh xạ Material 3: `docs/architecture/ui-ux.md` (Mục 2–8, 11–13)
- Hợp đồng API mới nhất: `docs/architecture/api-contracts.md` (Mục 3.1–3.6, 3.8, 3.12, 4.1, 4.6)
- Đối chiếu Web Portal & Core API thực tế: `frontend/web/src/app/AppShell.tsx`, `frontend/web/src/pages/`, `backend/core-api/src/Lavitree.Api/Controllers/`

---

## 2. ĐẶC TẢ KỸ THUẬT (SPECIFICATIONS)

### Kiến trúc phân tầng (MVVM + StateFlow + Manual DI)
```text
mobile/android/app/src/main/java/com/ptit/lavitree/
├── LavitreeApplication.kt          # Khởi tạo AppContainer (Manual DI gọn nhẹ, không cần KAPT/Hilt)
├── MainActivity.kt                 # Edge-to-edge light status bar, gắn LavitreeApp(container)
├── LavitreeApp.kt                  # Scaffold gốc + Bottom Navigation 5 tab + LavitreeNavHost
├── di/
│   └── AppContainer.kt             # Khởi tạo TokenStorage, CartStorage, ApiClient, Repositories
├── data/
│   ├── local/
│   │   ├── TokenStorage.kt         # Lưu JWT & UserDto mã hóa bằng Android Keystore (lỗi mã hóa: chỉ giữ trong RAM)
│   │   └── CartStorage.kt          # Lưu giỏ hàng theo từng tài khoản (userId / guest)
│   ├── api/
│   │   ├── ApiClient.kt            # OkHttp REST + SSE client, AuthInterceptor, 401 handler, resolveMediaUrl
│   │   ├── LavitreeApiService.kt   # Toàn bộ endpoint Retrofit (Auth, Diagnose, Handbook, Store, Orders, Chat)
│   │   └── AgentSseClient.kt       # POST /api/v1/agent/chat streaming SSE qua OkHttp, hỗ trợ hủy (Dừng)
│   ├── model/
│   │   ├── AuthModels.kt           # Login, Register, AuthResponse, UserDto
│   │   ├── DiagnosisModels.kt      # DiagnoseResponse, Top3, History, HistoryDetail, RequestExpert, DiagnosisStatus
│   │   ├── ChatModels.kt           # ChatRequest + ImageContext, SSE events, Citations, ReferenceImages, SuggestedProducts, Sessions, FarmerProfile
│   │   ├── HandbookModels.kt       # DiseaseSummary, DiseaseDetail, HandbookArticle, KnowledgeSource, KnowledgeImage
│   │   ├── StoreModels.kt          # MedicineItem + unit + resolved_usage, MedicineDetail, Evidence, CartItem, Order DTOs
│   │   └── ApiErrorParser.kt       # Chuẩn hóa lỗi 400/401/403/404/409/410/422/429/5xx sang tiếng Việt thân thiện
│   └── repository/
│       ├── AuthRepository.kt
│       ├── DiagnosisRepository.kt
│       ├── ChatRepository.kt
│       ├── HandbookRepository.kt
│       └── StoreRepository.kt
├── viewmodel/
│   ├── AuthViewModel.kt            # Trạng thái đăng nhập/khách, đăng nhập, đăng ký, /auth/me, đăng xuất
│   ├── DiagnoseViewModel.kt        # Luồng chụp/chọn ảnh, EXIF prep, chẩn đoán, chia sẻ kết quả, gửi chuyên gia
│   ├── ChatViewModel.kt            # Stream SSE, dừng stream, đính kèm ảnh lá, đồng bộ phiên chat & Hồ sơ vườn
│   ├── HandbookViewModel.kt        # Lọc 14 cây / 40 mục, chi tiết ưu tiên Cẩm nang biên tập + fallback TASK-20
│   ├── HistoryViewModel.kt         # Danh sách phân trang & chi tiết ca khám cá nhân
│   └── StoreViewModel.kt           # Danh mục vật tư, chi tiết sản phẩm, giỏ hàng, đặt COD, đơn hàng của tôi
└── ui/
    ├── theme/
    │   ├── Color.kt                # Toàn bộ Design Tokens (cấm Color(0x...) ngoài file này)
    │   ├── Theme.kt                # LavitreeTheme + LocalLavitreeStatusColors (tắt Dynamic Color)
    │   └── Type.kt                 # Be Vietnam Pro typography scale
    ├── components/
    │   ├── BottomNavBar.kt         # 5 tab cố định: Khám lá · Sổ tay · Trợ lý · Cửa hàng · Tài khoản
    │   ├── ResultStatusBadge.kt    # 4 trạng thái chuẩn classes.md (Icon + chữ + token màu)
    │   ├── ImageCompareSlider.kt   # Thanh kéo so sánh Ảnh gốc ↔ Grad-CAM + chú giải bắt buộc
    │   ├── StateViews.kt           # Skeleton loading, EmptyState, ErrorState + nút Thử lại
    │   ├── MarkdownText.kt         # Hiển thị Markdown an toàn (heading, bold, list, link — không chạy HTML thô)
    │   └── FormatUtils.kt          # Tiền tệ VNĐ, ngày giờ, %, lọc mã bệnh `___`, tên tiếng Việt công cụ Agent
    ├── diagnose/
    │   └── ImagePreparation.kt     # Xoay EXIF, resize ≤ 1600px, nén JPEG 90%, xóa GPS/EXIF (BUG-58)
    ├── navigation/
    │   └── Routes.kt               # Khai báo hằng số route an toàn, hỗ trợ truyền classCode/orderId/productId
    └── screens/
        ├── auth/
        │   ├── LoginScreen.kt
        │   └── RegisterScreen.kt
        ├── home/
        │   └── HomeScreen.kt       # Hub Khám lá (nút chụp/chọn nhanh + lối tắt, đồng bộ BUG-103)
        ├── scan/
        │   ├── ScanScreen.kt       # CameraX live preview + khung ngắm 15–20cm + chọn Gallery + nhập ghi chú (BUG-102)
        │   └── CameraViewfinder.kt # Thành phần CameraX tách gọn (flash, đổi camera, chụp ảnh, xử lý từ chối quyền)
        ├── result/
        │   └── DiagnosisResultScreen.kt  # Đúng thứ tự 8 khối chuẩn screens.md Mục 4 + gửi chuyên gia + Hỏi Lavi
        ├── chat/
        │   ├── ChatScreen.kt             # Khung Chat SSE, đính kèm ảnh lá, thanh ngữ cảnh, nút Dừng
        │   ├── ChatBubbleComponents.kt   # ReasoningSteps, GuardrailAlert đỏ, DraftBanner, Citations, ProductCards, ReferenceImages
        │   ├── ChatSessionsSheet.kt      # Danh sách phiên chat /api/v1/chat/sessions (chuyển/xóa/tạo phiên mới)
        │   └── FarmProfileSheet.kt       # Chỉnh sửa Hồ sơ vườn /api/v1/chat/profile (địa phương, cây chính, VietGAP/Hữu cơ)
        ├── handbook/
        │   ├── HandbookListScreen.kt     # 14 loài cây (FilterChip) + tìm kiếm + danh sách 40 mục (gồm lớp khỏe)
        │   └── HandbookDetailScreen.kt   # Ưu tiên Cẩm nang biên tập + FAQ; fallback đoạn trích + ảnh thực địa + sản phẩm
        ├── history/
        │   ├── HistoryListScreen.kt      # Lịch sử khám phân trang (yêu cầu đăng nhập)
        │   └── HistoryDetailScreen.kt    # Chi tiết ca khám (W-08), gửi chuyên gia, hỏi Lavi
        ├── store/
        │   ├── StoreListScreen.kt        # Danh mục vật tư (lọc loại, PHI ≤ 3, kháng mưa, theo bệnh) + badge giỏ hàng
        │   ├── ProductDetailScreen.kt    # Chi tiết vật tư (unit, liều theo cây/bệnh, PHI, căn cứ bài báo, thêm giỏ)
        │   ├── CartCheckoutSheet.kt      # Giỏ hàng + form đặt hàng COD chuẩn validation SĐT VN
        │   └── OrdersScreen.kt           # Đơn hàng của tôi (danh sách, chi tiết, hủy đơn PENDING)
        └── account/
            └── AccountScreen.kt          # Khách (lợi ích + nút Đăng nhập/Đăng ký) / Đã đăng nhập (hồ sơ + lối tắt + Đăng xuất)
```

### Danh sách file tác động
- `[Chỉnh sửa]`: `mobile/android/app/build.gradle.kts` *(thêm `okhttp-sse`, dependencies unit test; không dùng `security-crypto` vì đã bị ngừng phát triển)*
- `[Chỉnh sửa]`: `mobile/android/app/src/main/AndroidManifest.xml` *(đăng ký `LavitreeApplication`, `uses-feature camera required=false`, icon `@drawable/lavitree_logo`; `allowBackup="false"` + `dataExtractionRules` chặn cloud backup và device transfer; bỏ `READ_MEDIA_IMAGES` / `READ_EXTERNAL_STORAGE` vì dùng Photo Picker)*
- `[Chỉnh sửa]`: `mobile/android/app/src/main/res/values/themes.xml` *(đồng bộ `statusBarColor` sang `#2E6B3F`)*
- `[Chỉnh sửa]`: `mobile/android/app/src/main/java/com/ptit/lavitree/MainActivity.kt`, `LavitreeApp.kt`
- `[Chỉnh sửa]`: `mobile/android/app/src/main/java/com/ptit/lavitree/ui/theme/Color.kt`, `Theme.kt` *(chuẩn hóa token brand mint & status colors)*
- `[Chỉnh sửa]`: `mobile/android/app/src/main/java/com/ptit/lavitree/data/api/ApiClient.kt`, `LavitreeApiService.kt`
- `[Chỉnh sửa]`: `mobile/android/app/src/main/java/com/ptit/lavitree/data/model/DiagnosisModels.kt`, `ChatModels.kt`
- `[Chỉnh sửa]`: `mobile/android/app/src/main/java/com/ptit/lavitree/ui/diagnose/ImagePreparation.kt` *(thêm kiểm tra kích thước/định dạng trước khi nén & hỗ trợ `File` đầu vào từ CameraX; thêm EXIF `TRANSPOSE` / `TRANSVERSE`; bỏ `printStackTrace()`)*
- `[Chỉnh sửa]`: `mobile/android/app/src/main/java/com/ptit/lavitree/ui/screens/home/HomeScreen.kt`, `scan/ScanScreen.kt`, `result/DiagnosisResultScreen.kt`, `chat/ChatScreen.kt`
- `[Thêm mới]`: Toàn bộ các file trong `di/`, `data/local/`, `data/api/AgentSseClient.kt`, `data/model/` (`AuthModels`, `HandbookModels`, `StoreModels`, `ApiErrorParser`), `data/repository/`, `viewmodel/`, `ui/components/`, `ui/navigation/`, `ui/screens/` (`auth/`, `scan/CameraViewfinder.kt`, `chat/` phụ trợ, `handbook/`, `history/`, `store/`, `account/`)
- `[Chỉnh sửa]`: `docs/architecture/api-contracts.md` *(mục 4.1: `image_context` theo đúng code; mục 3.4.1 nếu còn lệch `plantId`/`search`)*
- `[Chỉnh sửa]`: `docs/spec/screens.md` *(mục 2: bổ sung màn Đăng nhập/Đăng ký, Cửa hàng, Chi tiết vật tư, Giỏ hàng/COD, Đơn hàng — hiện mới có M-01 đến M-05)*
- `[Thêm mới]`: `mobile/android/app/src/main/java/com/ptit/lavitree/ui/diagnose/ImageQualityChecker.kt` *(FEAT-01: độ sáng + độ nét)*
- `[Thêm mới]`: `mobile/android/app/src/main/res/xml/data_extraction_rules.xml`
- `[Thêm mới]`: Unit tests tại `mobile/android/app/src/test/java/com/ptit/lavitree/` (`DiagnosisStatusTest.kt`, `AgentSseParserTest.kt`, `FormatAndValidationTest.kt`, `ImageQualityCheckerTest.kt`, `AuthInterceptorTest.kt`)

### Lưu ý tương thích hợp đồng API thực tế (đối chiếu trực tiếp Backend Controllers)
1. **Nhất quán đặt tên JSON giữa các Controller**:
   - `AuthController`, `DiagnoseController`, `OrdersController`, `MedicinesController`, `ChatHistoryController`: trả **snake_case**.
   - `DiseasesController` (`GET /api/v1/diseases`, `GET /api/v1/diseases/by-class/{classCode}`): trả **camelCase** (`classCode`, `plantName`, `commonNameVi`, `pathogenType`, `pathogenName`, `approvedKnowledgeCount`, `handbookStatus`, `treatmentPlans`, `products`), tham số tìm kiếm là `keyword`. DTO Android khai báo `@SerializedName(value = "classCode", alternate = ["class_code"])` để bền vững với cả hai dạng.
   - `HandbookController` (`GET /api/v1/handbook/articles/{classCode}`): trả phẳng ở cấp gốc (`is_fallback`, `title`, `summary`, `content_markdown`, `author_name`, `faq_json` dạng chuỗi JSON, `status`, `review_reason`, `updated_at`). DTO Android giải mã `faq_json` an toàn (không crash nếu rỗng hoặc lỗi định dạng).
   - `Agent Service` (`final_answer` SSE): `suggested_products` dùng khóa `product_id`, `product_name`, `active_ingredient`, `image_url`, `phi_days`, `rain_resistant`, `availability`; `reference_images` dùng `image_url`, `caption`, `plant_part`, `credit`, `license_note`, `source_url`; `draft_order` hiện luôn `null` theo BUG-106 (Android xử lý `null` là bình thường, không hiện nút "Thêm vào giỏ" tự động trong khung chat).
   - `GET /api/v1/diseases`: `plantId` là **Int**, từ khóa tên `keyword`. Sửa `LavitreeApiService.kt` hiện đang khai báo `plantId: String` + `search`, xóa comment "plantId là GUID".
   - `image_context` gửi theo `ImageContext` trong `backend/agent-service/app/main.py`: `class_code` **bắt buộc**, cùng `disease_name`, `plant_name`, `confidence` (0–1), `is_uncertain`, `confusion_group`, `top3` (tối đa 3; mỗi mục bắt buộc `class_code` và `confidence`). Ví dụ cũ ở `api-contracts.md` mục 4.1 thiếu `class_code` → 422.
2. **An toàn xác thực & mạng (bắt buộc)**:
   - Mã hóa/giải mã token lỗi → xóa bản lưu, chỉ giữ token trong RAM. **Cấm** lưu JWT dạng thường.
   - `AuthInterceptor` chỉ gắn JWT khi scheme + host + port trùng `API_BASE_URL`; không gửi cho host ảnh/nguồn bên ngoài (kể cả Coil, redirect).
   - `401` của `/auth/login` là sai thông tin đăng nhập, không phải hết phiên. Chỉ xóa phiên khi request bị 401 mang đúng token **đang lưu** (tránh phản hồi trễ xóa phiên mới).
   - SSE dùng `OkHttpClient` riêng, `readTimeout` ≥ 300 giây (khớp `proxy_read_timeout` của nginx). Đăng xuất / đổi tài khoản phải hủy stream đang chạy.
3. **An toàn hiển thị**:
   - Mọi chuỗi hiển thị cho nông dân đi qua `FormatUtils.cleanDatasetCodes(...)` — tuyệt đối không để lộ chuỗi `___` (như `Tomato___Late_blight`).
   - Toàn bộ màu trong UI lấy từ `MaterialTheme.colorScheme` hoặc `LocalLavitreeStatusColors.current`; tuyệt đối không viết `Color(0x...)` ngoài `Color.kt`.
   - Mascot Lavi chỉ xuất hiện đúng ngữ cảnh cho phép (`ui-ux.md` Mục 13.4): avatar chat, màn chào Chat, trạng thái khách chưa đăng nhập/trống; **tuyệt đối không đặt mascot đang cười ở màn Kết quả chẩn đoán hay màn lỗi/cảnh báo đỏ**.

### Xử lý tình huống biên (Edge Cases & Error Handling)
- **Từ chối quyền Camera (BUG-102)**: Hiện giải thích rõ ràng + nút mở Cài đặt quyền ứng dụng, đồng thời vẫn cho phép chọn ảnh từ Thư viện ảnh bình thường.
- **Ảnh chụp dọc / dung lượng lớn (BUG-58)**: Xoay theo thẻ EXIF Orientation, thu nhỏ cạnh dài ≤ 1600px, nén JPEG 90%, xóa file tạm trong `cacheDir` ngay sau khi upload xong (`finally`).
- **Ảnh tối / rung mờ (FEAT-01)**: Cảnh báo **trước khi gửi**, có nút "Chụp lại" và "Vẫn gửi"; áp dụng cho cả ảnh chụp, ảnh thư viện và ảnh đính kèm Chat. Ngưỡng là hằng số có ghi cách chọn; chưa đo trên ảnh thật thì ghi `[Chưa hiệu chỉnh]`.
- **Ảnh không phải lá (OOD)**: Chỉ hiện nhãn ⚪ + `warning` + nút "Chụp lại"; ẩn hoàn toàn tên bệnh, Grad-CAM, phác đồ IPM, vật tư gợi ý và nguồn kiểm chứng (`screens.md` Mục 4).
- **Khách vãng lai (Guest)**: Khám lá bình thường (hiển thị ảnh local + Grad-CAM data URL nếu server trả về, kèm gợi ý *"Đăng nhập để lưu lịch sử"*); vào Lịch sử hoặc Đặt hàng → mời đăng nhập và quay lại đúng màn sau khi đăng nhập; Chat hết 5 lượt/ngày (`429`) → hiển thị thông báo rõ ràng kèm nút Đăng nhập, không hiện lỗi kỹ thuật.
- **Token hết hạn / bị thu hồi (`401`)**: Xóa JWT đã lưu, đặt lại trạng thái về Khách, thông báo *"Phiên đăng nhập đã hết hạn"* và chuyển tới màn Đăng nhập.
- **Mất mạng giữa lúc stream SSE**: Giữ nguyên phần nội dung đã nhận, hiện cảnh báo *"Kết nối bị gián đoạn"* kèm nút *"Thử lại"*, không tự gửi lại câu hỏi. Phiên chat đã bị xóa (`410 Gone`) hoặc không thuộc về người dùng (`403`, ví dụ khách đang chat rồi đăng nhập) → bỏ `conversation_id` cũ, mời tạo cuộc trò chuyện mới, giữ câu hỏi trong ô nhập để người dùng tự gửi lại.
- **Giỏ hàng & Hủy đơn**: Không cho đặt sản phẩm `NOT_SOLD` / hết hàng; kiểm tra SĐT di động VN 10 số (`03/05/07/08/09`); nút Hủy đơn chỉ hiển thị khi trạng thái `PENDING` (so sánh không phân biệt hoa thường) và có hộp thoại xác nhận; lỗi `409 Conflict` hiển thị rõ lý do từ server.

---

## 3. KẾ HOẠCH BẺ NHỎ THỰC THI (COOKING PHASES)

- [x] **Pha 1 — Nền tảng Điều hướng, Xác thực JWT & Hạ tầng Mạng** *(xong trong PR 1)*:
  - Cập nhật `app/build.gradle.kts`, `AndroidManifest.xml`, `themes.xml`, `Color.kt`/`Theme.kt`.
  - Xây dựng `AppContainer`, `TokenStorage` (Android Keystore, quy tắc ở mục 2), `CartStorage`, `ApiClient` (REST + SSE + `AuthInterceptor` + xử lý `401` + `resolveMediaUrl`), `ApiErrorParser`, `FormatUtils`, `StateViews`, `MarkdownText`.
  - Dựng Bottom Navigation 5 tab (`Khám lá · Sổ tay · Trợ lý · Cửa hàng · Tài khoản`), `LavitreeNavHost`, `AuthViewModel`, `LoginScreen`, `RegisterScreen`, chế độ Khách vãng lai rõ ràng.
- [x] **Pha 2 — Luồng Khám lá E2E (CameraX, EXIF & Màn Kết quả chuẩn SSOT)** *(xong trong PR 1)*:
  - Viết `ImageQualityChecker.kt` + unit test (FEAT-01: cảnh báo ảnh tối / rung mờ trước khi gửi).
  - Nâng cấp `ImagePreparation.kt` (hỗ trợ cả `Uri` gallery và `File` từ CameraX, đảm bảo BUG-58).
  - Xây dựng `CameraViewfinder.kt` (xin quyền Camera lúc chạy, CameraX `PreviewView` + `ImageCapture`, khung ngắm 15–20cm, đèn flash, nút chụp & fallback Gallery — đóng BUG-102).
  - Làm mới `HomeScreen.kt` (đóng BUG-103) và `ScanScreen.kt` kết nối `DiagnoseViewModel` + `DiagnosisRepository` (có ô ghi chú tùy chọn).
  - Viết lại `DiagnosisResultScreen.kt` đúng tuyệt đối thứ tự 8 khối trong `screens.md` Mục 4: câu miễn trừ → `ResultStatusBadge` + cảnh báo → Top-1 & Top-3 → `ImageCompareSlider` (ảnh gốc ↔ Grad-CAM) → phác đồ IPM N bước + nhãn cách ly → Vật tư gợi ý (ẩn nếu khỏe mạnh, thu gọn nếu `uncertain`) → Nguồn kiểm chứng → nút *"Hỏi Lavi về bệnh này"* (truyền `classCode` + tên bệnh), *"Xem trong Sổ tay"*, *"Nhờ chuyên gia thẩm định"* (`POST /api/v1/diagnose/{id}/request-expert`) & *"Khám ảnh khác"*.
- [x] **Pha 3 — Trợ lý AI Lavi trên Mobile (Streaming SSE, Rich Cards, Persistent Sessions & Hồ sơ vườn)** *(xong trong PR 2)*:
  - Xây dựng `AgentSseClient.kt` đọc stream `POST /api/v1/agent/chat` với nút **Dừng** (`Call.cancel()`), đóng BUG-108.
  - Xây dựng `ChatViewModel.kt` & `ChatRepository.kt`: bước suy luận (`ReasoningSteps` thu gọn), banner chữ `[DRAFT_RECOMMENDATION]` (không có nút tạo đơn vì `draft_order` luôn `null`), cảnh báo đỏ PHI đặt **trên** câu trả lời, nhãn ngoại tuyến `[Đang dùng hướng dẫn lưu sẵn]`, trích dẫn nguồn gọn có mở liên kết, thẻ sản phẩm gợi ý (`suggested_products` bấm mở chi tiết sản phẩm), ảnh triệu chứng minh họa (`reference_images` có phóng to & ghi nguồn).
  - Hỗ trợ đính kèm ảnh lá trong Chat (đi qua `ImagePreparation` → `POST /api/v1/diagnose` → gắn `image_context`; chặn gọi Agent nếu OOD/lỗi).
  - Khi đã đăng nhập: đồng bộ danh sách phiên chat (`ChatSessionsSheet` qua `/api/v1/chat/sessions`), mở lại tin nhắn cũ, xóa phiên, và chỉnh sửa Ngữ cảnh vườn / Hồ sơ vườn (`FarmProfileSheet` qua `/api/v1/chat/profile`).
- [x] **Pha 4 — Sổ tay Bệnh học & Lịch sử Khám lá Cá nhân** *(xong trong PR 3)*:
  - Xây dựng `HandbookListScreen.kt` (lọc theo 14 loài cây + tìm kiếm từ khóa cho 40 mục Sổ tay: 38 lớp AI nhận diện + 2 lớp `HANDBOOK_ONLY`, gồm cả lớp cây khỏe; không lộ `class_code`).
  - Xây dựng `HandbookDetailScreen.kt`: ưu tiên tải `GET /api/v1/handbook/articles/{classCode}` (hiển thị bài biên tập Markdown + mục Hỏi đáp FAQ + tên tác giả/ngày cập nhật), tự động fallback sang dữ liệu ghép đoạn trích (`GET /api/v1/diseases/by-class/{classCode}` + `GET /api/v1/knowledge/sources` + `GET /api/v1/knowledge/images`) khi `is_fallback = true`; kèm danh sách sản phẩm liên quan và nút *"Hỏi Lavi về bệnh này"*.
  - Xây dựng `HistoryListScreen.kt` (phân trang `GET /api/v1/diagnose/history`, yêu cầu đăng nhập) và `HistoryDetailScreen.kt` (`GET /api/v1/diagnose/history/{id}`, hiển thị kết luận bác sĩ `expert_notes` nếu có, nút gửi chuyên gia và nút hỏi Lavi).
- [x] **Pha 5 — Cửa hàng Vật tư Nông nghiệp, Giỏ hàng/Đặt COD & Trang Tài khoản** *(xong trong PR 3)*:
  - Xây dựng `StoreListScreen.kt`: tải `GET /api/v1/medicines/search`, bộ lọc loại vật tư (`Sinh học`, `Hóa học`, `Vật tư canh tác`), PHI ≤ 3 ngày, kháng mưa, lọc theo bệnh (hiển thị `resolved_usage` khi lọc theo bệnh + luôn hiển thị đơn vị tính `unit`).
  - Xây dựng `ProductDetailScreen.kt`: tải `GET /api/v1/medicines/{id}` và `GET /api/v1/medicines/{id}/evidence`, hiển thị liều bao bì và liều phân giải theo cây/bệnh, cảnh báo PHI, căn cứ bài báo khuyến nông, nút thêm vào giỏ hàng (ẩn/khóa với hàng `NOT_SOLD` hoặc hết tồn kho).
  - Xây dựng `CartCheckoutSheet.kt` (giỏ hàng + form đặt COD qua `POST /api/v1/orders`) và `OrdersScreen.kt` (`GET /api/v1/orders`, chi tiết đơn, tự hủy đơn `PENDING` qua `POST /api/v1/orders/{id}/cancel`).
  - Xây dựng `AccountScreen.kt` đồng bộ với `AccountPage.tsx` (Khách vs Đã đăng nhập, lấy hồ sơ từ `/api/v1/auth/me`, lối tắt Lịch sử, Đơn hàng, Trợ lý, Cửa hàng, Đăng xuất).
- [x] **Pha 6 — Kiểm thử & Nghiệm thu (Verify)** *(chạy ở cuối MỖI PR cho phần của PR đó, không dồn hết về cuối)*:
  - **An toàn dữ liệu**: Core tự chạy migration khi khởi động và đặt COD tạo đơn thật → E2E chỉ dùng DB test cục bộ, đặt rõ `SUPABASE_CONNECTION_STRING` trỏ DB test trước khi chạy Core. Cấm chạy E2E trên Supabase / `lavitree.io.vn`.
  - Viết và chạy bộ unit test (`./gradlew testDebugUnitTest`): kiểm tra `DiagnosisStatus`, `cleanDatasetCodes`, SSE parser, format/validation, DTO deserialization.
  - Chạy build sạch (`./gradlew assembleDebug` và `./gradlew assembleRelease` nếu có HTTPS URL mặc định), đảm bảo 0 lỗi biên dịch.
  - Quét bảo mật & quy chuẩn giao diện: không có secret/domain hardcode, không có `Color(0x...)` ngoài `Color.kt`, không lộ mã `___`, không log `Authorization`/ảnh vào Logcat.
  - Chạy kiểm thử thật trên Android Emulator kết nối Core + Agent chạy cục bộ với DB test (đóng BUG-104, BUG-58, BUG-102, BUG-103, BUG-108) hoặc ghi rõ mục chưa có điều kiện đo (ví dụ chụp dọc trên máy vật lý nếu chỉ chạy Emulator).

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG (ACCEPTANCE CRITERIA & RECEIPTS)
> ⚠️ **BẮT BUỘC ĐẠT ĐƯỢC ĐỂ CHUYỂN TRẠNG THÁI SANG DONE:**

- [x] `./gradlew testDebugUnitTest` pass 100% *(Toàn bộ PR 1–3: 26/26 test PASS)*.
- [x] `./gradlew assembleDebug` biên dịch thành công, 0 lỗi *(kèm `./gradlew assembleRelease` + `lintVitalRelease` đạt ở PR 3)*.
- [x] Kiểm tra tĩnh: 0 mã màu `Color(0x...)` ngoài `ui/theme/Color.kt`; 0 secret/IP cá nhân hardcode; 0 chuỗi mã bệnh `___` hiển thị thô ra UI; 0 `printStackTrace()`.
- [x] Đủ 5 tab điều hướng hoạt động trơn tru, không có callback rỗng hay crash điều hướng *(toàn bộ 5 tab & màn chi tiết đã nối dữ liệu API thật, không còn màn placeholder)*.
- [x] Nghiệm thu chạy thực tế trên Emulator với API chạy thật + DB test (Đăng nhập, Khám lá + OOD + EXIF, Chat SSE + Dừng + Phiên chat/Hồ sơ vườn, Sổ tay biên tập/fallback, Lịch sử, Cửa hàng + Đặt COD + Đơn hàng của tôi). *(Đã chạy 12/12/2026 ở TASK-35, 39/39 unit test PASS; kết quả từng bước và ảnh: `task-35-android-acceptance-fixes.md` mục 4. Hạn chế: OOD chặn ảnh bàn tay nhưng để lọt ảnh phòng trong nhà; flash và camera máy thật `[Chưa thực hiện]`)*.
- [x] JWT: không có bản plaintext trên thiết bị (`TokenStorage` mã hóa AES-256-GCM qua Android Keystore, lỗi thì xóa đĩa và chỉ giữ RAM; `allowBackup="false"` + `data_extraction_rules.xml`), không gửi tới host khác (kể cả sau redirect 302 và Coil), sai mật khẩu không bị báo hết phiên (`AuthInterceptorTest` 4/4 PASS).
- [x] FEAT-01: ảnh tối và ảnh mờ đều bị cảnh báo trước khi gửi (`ImageQualityCheckerTest` 3/3 PASS; ngưỡng `[Chưa hiệu chỉnh]` trên ảnh thực địa).
- [x] `git diff --name-only origin/main...HEAD` không chứa file migration *(không đụng file `20261201185610_*` đang sửa dở trong working tree)*.
- [x] Bằng chứng kiểm thử PR 1 (Receipts — chạy thực tế trên JDK 17.0.11 Temurin, AGP 8.4.1, Kotlin 1.9.23):
  ```text
  # 1. Unit tests + Debug APK (tại mobile/android/)
  .\gradlew.bat testDebugUnitTest assembleDebug --no-daemon
  > Task :app:compileDebugKotlin
  > Task :app:compileDebugUnitTestKotlin
  > Task :app:testDebugUnitTest
  > Task :app:packageDebug
  > Task :app:assembleDebug
  BUILD SUCCESSFUL in 2m 9s
  45 actionable tasks: 13 executed, 32 up-to-date

  # Chi tiết JUnit XML (mobile/android/app/build/test-results/testDebugUnitTest/):
  - AuthInterceptorTest:     tests="4" skipped="0" failures="0" errors="0" (0.292s)
  - DiagnosisStatusTest:     tests="6" skipped="0" failures="0" errors="0" (0.035s)
  - FormatAndValidationTest: tests="7" skipped="0" failures="0" errors="0" (0.030s)
  - ImageQualityCheckerTest: tests="3" skipped="0" failures="0" errors="0" (0.004s)
  => Tổng PR 1: 20/20 PASS

  # 2. Release APK + Lint Vital (tại mobile/android/)
  .\gradlew.bat assembleRelease --no-daemon
  > Task :app:compileReleaseKotlin
  > Task :app:lintVitalAnalyzeRelease
  > Task :app:lintVitalReportRelease
  > Task :app:lintVitalRelease
  > Task :app:assembleRelease
  BUILD SUCCESSFUL in 4m 3s
  50 actionable tasks: 26 executed, 24 up-to-date

  # 3. Kiểm tra tĩnh mã nguồn mobile/android/app/src/main/java:
  - Color(0x ngoài Color.kt: 0 kết quả
  - printStackTrace(): 0 kết quả
  - Mã bệnh ___ trong code UI screens: 0 kết quả (chỉ có 1 dòng KDoc giải thích trong ChatScreen.kt)
  - Secret / API key / JWT hardcode: 0 kết quả

  # 4. Kiểm tra Emulator / thiết bị:
  - Máy dev có 4 AVD: Pixel_3a_API_34, Pixel_5_API_32, Pixel_7a, Pixel_9a (ghi "0 AVD" trước đây là sai). E2E chạy ở TASK-35 trên AVD riêng `task35` (API 34).

  # 5. Nghiệm thu PR 2 (Pha 3 — nhánh feat/task-10-android-chat):
  .\gradlew.bat testDebugUnitTest assembleDebug --no-daemon
  > Task :app:compileDebugKotlin
  > Task :app:assembleDebug
  > Task :app:compileDebugUnitTestKotlin
  > Task :app:testDebugUnitTest
  BUILD SUCCESSFUL in 1m 9s
  45 actionable tasks: 11 executed, 34 up-to-date

  # Chi tiết JUnit XML PR 2 (23/23 PASS, 0 failures, 0 errors):
  - AgentSseParserTest:      tests="3" skipped="0" failures="0" errors="0" (0.395s)
  - AuthInterceptorTest:     tests="4" skipped="0" failures="0" errors="0" (0.025s)
  - DiagnosisStatusTest:     tests="6" skipped="0" failures="0" errors="0" (0.003s)
  - FormatAndValidationTest: tests="7" skipped="0" failures="0" errors="0" (0.013s)
  - ImageQualityCheckerTest: tests="3" skipped="0" failures="0" errors="0" (0.004s)
  => Kiểm tra tĩnh PR 2: 0 Color(0x ngoài Color.kt, 0 printStackTrace(), 0 ___ trong UI screens, 0 secret hardcode.

  # 6. Nghiệm thu PR 3 (Pha 4–5 — nhánh feat/task-10-android-handbook-store):
  .\gradlew.bat testDebugUnitTest assembleDebug assembleRelease --no-daemon
  > Task :app:compileDebugKotlin
  > Task :app:compileReleaseKotlin
  > Task :app:testDebugUnitTest
  > Task :app:assembleDebug
  > Task :app:lintVitalAnalyzeRelease
  > Task :app:lintVitalRelease
  > Task :app:assembleRelease
  BUILD SUCCESSFUL in 3m 58s
  94 actionable tasks: 21 executed, 73 up-to-date

  # Chi tiết JUnit XML PR 3 (26/26 PASS, 0 failures, 0 errors):
  - AgentSseParserTest:         tests="3" skipped="0" failures="0" errors="0" (0.351s)
  - AuthInterceptorTest:        tests="4" skipped="0" failures="0" errors="0" (0.027s)
  - DiagnosisStatusTest:        tests="6" skipped="0" failures="0" errors="0" (0.003s)
  - FormatAndValidationTest:    tests="7" skipped="0" failures="0" errors="0" (0.013s)
  - HandbookAndStoreModelsTest: tests="3" skipped="0" failures="0" errors="0" (0.013s)
  - ImageQualityCheckerTest:    tests="3" skipped="0" failures="0" errors="0" (0.003s)
  => Kiểm tra tĩnh PR 3: 0 Color(0x ngoài Color.kt, 0 printStackTrace(), 0 ___ lộ trên UI (chỉ 1 dòng KDoc), 0 secret hardcode.
  ```

---

## 5. NHẬT KÝ THỰC HIỆN (EXECUTION NOTES)
- *03/12/2026*: Khảo sát xong toàn bộ tài liệu SSOT (`screens.md`, `ui-ux.md`, `api-contracts.md`), mã nguồn Android hiện có (`mobile/android/`), Web Portal (`frontend/web/src/`) và đối chiếu trực tiếp các Controller của Core API & Agent Service. Lập phiếu giao việc `tasks/sprint-03/task-10-android-native-app.md` chờ duyệt trước khi tách nhánh và viết mã.
- *03/12/2026 (review)*: Claude đối chiếu phiếu với code `origin/main`, sửa: cách tách nhánh, chia 3 PR, `image_context`, lưu/gửi JWT, FEAT-01, SSE timeout + 403, tham số `/diseases`, 38 lớp / 40 mục, DB test cho E2E. Chưa build hoặc chạy Android ở bước review.
- *05/12/2026 (PR 1 — Pha 1–2)*: Tách nhánh `feat/task-10-android-native-app` trực tiếp từ `origin/main` (`323947f`), giữ nguyên không đụng file migration `20261201185610_*`. Hoàn thiện Pha 1–2 + cập nhật `docs/spec/screens.md` và `docs/architecture/api-contracts.md` + 20/20 unit test PASS + `assembleDebug` & `assembleRelease` (`lintVitalRelease`) BUILD SUCCESSFUL. Đã commit (`6109497`), push và mở PR #85 theo xác nhận người dùng (đã merge vào `main`).
- *05/12/2026 (PR 2 — Pha 3)*: Tách nhánh `feat/task-10-android-chat` trên nền PR 1, hoàn thiện Trợ lý AI Lavi (SSE streaming + nút Dừng + bước suy luận + cảnh báo đỏ PHI trên câu trả lời + banner `[DRAFT_RECOMMENDATION]` + nhãn ngoại tuyến + trích dẫn + thẻ sản phẩm + ảnh minh họa + đính kèm ảnh lá qua `/diagnose` → `image_context` + đồng bộ `/api/v1/chat/sessions` & `/api/v1/chat/profile`). Unit test 23/23 PASS, `assembleDebug` BUILD SUCCESSFUL. Đã commit (`220c20d`), push và mở PR #86 theo xác nhận người dùng.
- *05/12/2026 (PR 3 — Pha 4–5)*: Tách nhánh `feat/task-10-android-handbook-store`, hoàn thiện Sổ tay Bệnh học (14 loài cây / 40 mục, ưu tiên Cẩm nang biên tập `/api/v1/handbook/articles/{classCode}` + FAQ + fallback đoạn trích TASK-20 + ảnh thực địa), Lịch sử khám lá cá nhân phân trang & chi tiết W-08 (kết luận bác sĩ, gửi chuyên gia), Cửa hàng vật tư (`unit`, `resolved_usage` TASK-32, chi tiết & căn cứ bài báo, giỏ hàng theo user, đặt COD `/api/v1/orders`, Đơn hàng của tôi + tự hủy `PENDING`), nối hoàn chỉnh toàn bộ 5 tab & màn chi tiết trong `LavitreeApp.kt`. Unit test 26/26 PASS, `assembleDebug` + `assembleRelease` (`lintVitalRelease`) BUILD SUCCESSFUL. Dừng chờ review trước khi commit/push PR 3. E2E trên Emulator/máy thật với DB test cục bộ còn `[Chưa thực hiện]`.
- *12/12/2026 (TASK-35)*: Chạy E2E 7 bước trên Emulator với stack local, sửa BUG-201, NIT-202, NIT-203 và 4 lỗi phát hiện khi chạy thật. Chi tiết: `tasks/sprint-03/task-35-android-acceptance-fixes.md`.
