# TASK-35: Nghiệm thu TASK-10 Android — sửa lỗi review & chạy E2E thật trên Emulator
* **Sprint**: Sprint 3
* **Phân hệ**: mobile
* **Trạng thái**: `[/] IN PROGRESS` *(xong mã, test, build và 7 bước E2E trên Emulator; chờ review. Còn `[Chưa thực hiện]`: điện thoại thật)*
* **Người phụ trách**: AI Agent (Gemini)
* **Độ ưu tiên**: P0 - Bắt buộc cốt lõi (TASK-10 chỉ được đóng `[x] DONE` khi phiếu này xong)

---

## 1. BỐI CẢNH & MỤC TIÊU

- **Mô tả ngắn**: Claude đã review TASK-10 ngày 06/12/2026, gồm:
  - PR 1 #85 (đã merge) và PR 2 #86 (nhánh `feat/task-10-android-chat`, commit `220c20d`), đọc mã và tự build lại;
  - PR 3 (chưa commit), chỉ quét nhanh.

  Chất lượng tổng thể tốt. Riêng các phần bảo mật Keystore/JWT same-origin, xử lý 403/410/429, EXIF, FEAT-01 và màu theo theme đều đúng phiếu. Phiếu này gom **các lỗi review tìm thấy** và **phần nghiệm thu thật còn thiếu** (E2E trên Emulator), để đóng TASK-10.
- **Kết quả Claude tự kiểm tra lại trên PR 2** (worktree tạm, JDK 17, `ANDROID_HOME` trỏ SDK cục bộ):
  ```
  ./gradlew --no-daemon testDebugUnitTest assembleDebug
  BUILD SUCCESSFUL in 2m 2s
  Unit test: 3 + 4 + 6 + 7 + 3 = 23 test, 0 failures, 0 errors (đọc từ app/build/test-results/testDebugUnitTest/*.xml)
  ```
  PR 3: chưa build lại, mới đọc mã tĩnh.
- **Tài liệu tham chiếu**:
  - `tasks/sprint-03/task-10-android-native-app.md` (mục 2 Bảo mật, mục 4 Tiêu chí nghiệm thu)
  - `docs/architecture/ui-ux.md` mục 13.4 (mascot Lavi)
  - `.harness/AGENTS.md`, `.harness/workflow.md`

---

## 2. ĐẶC TẢ KỸ THUẬT — DANH SÁCH LỖI CẦN SỬA

### BUG-201 (P1) — Nút "Dừng" không hủy được request SSE khi server đang im lặng
- **File**: `mobile/android/app/src/main/java/com/ptit/lavitree/data/api/AgentSseClient.kt`, hàm `streamChat` (khoảng dòng 164–243).
- **Hiện trạng**:
  - Trong `callbackFlow`, `call.execute()` và vòng `source.readUtf8Line()` là lời gọi **chặn luồng**, chạy trước `awaitClose { call.cancel() }`.
  - `ChatViewModel.stopStreaming()` chỉ gọi `activeStreamJob?.cancel()`. Coroutine bị hủy, nhưng luồng IO vẫn kẹt trong `readUtf8Line()`. `isActive` chỉ được kiểm tra lại khi có dòng mới.
  - `catch (CancellationException)` không bao giờ chạy trong lúc đang chặn, vì đọc socket không ném `CancellationException`.
- **Hậu quả**:
  - Khi Agent đang suy nghĩ lâu (Gemini thinking, gọi tool), bấm "Dừng" thì UI ngừng nhận tin, nhưng kết nối HTTP vẫn mở tới khi server gửi dòng tiếp theo hoặc hết `readTimeout` 300 giây.
  - Server vẫn chạy hết lượt và vẫn tốn quota Gemini.
  - Đăng xuất hoặc đổi phiên cũng không cắt stream ngay. Điều này trái mục 2 của TASK-10: "Đăng xuất / đổi tài khoản phải hủy stream đang chạy".
- **Hướng sửa** (gợi ý, được chọn cách tương đương):
  ```kotlin
  fun streamChat(request: ChatRequest): Flow<AgentSseEvent> = callbackFlow {
      val call = sseOkHttpClient.newCall(httpRequest)
      // Đăng ký hủy TRƯỚC khi chặn luồng: vòng đọc chạy trong coroutine con
      launch(Dispatchers.IO) {
          try {
              call.execute().use { response -> /* giữ nguyên logic đọc + parse hiện tại */ }
              close()
          } catch (t: Throwable) {
              if (!call.isCanceled()) trySend(AgentSseEvent.StreamError(ApiErrorParser.parseException(t)))
              close()
          }
      }
      awaitClose { call.cancel() } // collector hủy -> channel đóng -> cancel socket -> read ném IOException
  }
  ```
  - Khi đã `call.isCanceled()` thì **không** phát `StreamError`. Người dùng tự bấm Dừng không phải là lỗi.
- **Test bắt buộc** (thêm vào `app/src/test/...`, dùng `mockwebserver` đã có sẵn trong `build.gradle.kts`):
  1. `MockWebServer` trả header `200 text/event-stream`, gửi 1 sự kiện, rồi treo thân phản hồi (ví dụ `throttleBody` rất chậm hoặc `SocketPolicy` giữ kết nối).
  2. Thu flow, nhận sự kiện đầu, rồi hủy job thu.
  3. Assert: job kết thúc trong < 2 giây (`withTimeout(2_000)`), và `call` đã bị hủy. Test này phải **FAIL trên mã cũ** và PASS trên mã mới. Ghi cả hai kết quả vào mục 5.

### NIT-202 (P2) — Mascot ở trạng thái rỗng dùng sai ảnh
- **File**: `mobile/android/app/src/main/java/com/ptit/lavitree/ui/components/StateViews.kt`, `EmptyStateView`, dòng `R.drawable.lavi_3d_happy`.
- **Hiện trạng**: `ui-ux.md` mục 13.4 quy định `EmptyState` dùng `lavi-full-512` (cao khoảng 120px). Còn `lavi-3d-happy-720` dành cho hero trang chủ và màn chào Chat. Android hiện chưa có asset `lavi_full`.
- **Hướng sửa**: copy `frontend/web/src/assets/brand/lavi-full-512.webp` thành `mobile/android/app/src/main/res/drawable-nodpi/lavi_full.webp`, rồi đổi `EmptyStateView` sang dùng ảnh này.
- **Đã kiểm, KHÔNG phải lỗi**: Màn kết quả chẩn đoán gọi `EmptyStateView(showMascot = false)`, còn `ErrorStateView` dùng icon `CloudOff`. Cả hai đúng quy định cấm mascot ở màn kết quả và trang lỗi. Giữ nguyên.

### NIT-203 (P2) — Đặt COD: thiếu chặn bấm 2 lần ở tầng ViewModel (PR 3)
- **File**: `mobile/android/app/src/main/java/com/ptit/lavitree/viewmodel/StoreViewModel.kt`, hàm `submitCodOrder`.
- **Hiện trạng**: Chỉ UI khóa nút (`enabled = !cartState.isSubmittingOrder`). ViewModel không tự chặn. Core `POST /api/v1/orders` không có idempotency, nên 2 lần gọi sẽ tạo **2 đơn thật**.
- **Hướng sửa**: đầu hàm thêm `if (_cartOrdersState.value.isSubmittingOrder) return` và đặt `_cartOrdersState.update { it.copy(isSubmittingOrder = true, checkoutError = null) }` **đồng bộ trước `viewModelScope.launch`** (ngay sau khi qua bước validate) để chặn cả 2 lời gọi liên tiếp trong cùng frame. Thêm 1 unit test gọi `submitCodOrder` 2 lần liên tiếp và assert repository chỉ được gọi 1 lần.
- Idempotency phía Core nằm ngoài phạm vi phiếu này. Chỉ ghi nhận vào mục 5 nếu thấy cần.

### Ghi chú phiếu TASK-10 sai thực tế
- `task-10-android-native-app.md` ghi *"Thư mục AVD cục bộ hiện trống (0 AVD)"*. Thực tế máy dev có sẵn AVD:
  - `Pixel_3a_API_34`
  - `Pixel_5_API_32`
  - `Pixel_7a`
  - `Pixel_9a`

  Kiểm tra bằng `emulator -list-avds` trong `%ANDROID_HOME%\emulator`. Sửa lại dòng này khi cập nhật phiếu.

---

## 3. KẾ HOẠCH THỰC THI

> **Quy tắc nhánh**: Không trộn phiếu này vào commit PR 3.
> 1. Chờ PR 2 #86 và PR 3 được người dùng duyệt và merge vào `main`.
> 2. Tách nhánh mới: `git switch --no-track -c fix/task-35-android-acceptance origin/main`.
> 3. Nếu người dùng muốn sửa BUG-201 trước khi merge #86, làm commit riêng trên `feat/task-10-android-chat` và hỏi lại trước khi push.
>
> Không commit hoặc push khi chưa có xác nhận của người dùng.

- [x] **Pha 1**: Sửa BUG-201 kèm test hủy stream. Ghi bằng chứng test FAIL trên mã cũ và PASS trên mã mới.
- [x] **Pha 2**: Sửa NIT-202 (asset `lavi_full`) và NIT-203 (chặn bấm 2 lần kèm test).
- [x] **Pha 3**: Chạy `./gradlew testDebugUnitTest assembleDebug assembleRelease`. Dán stdout thật.
- [x] **Pha 4 — E2E trên Điện thoại thật (ưu tiên) hoặc Emulator với stack cục bộ + DB test**:
  - **An toàn dữ liệu (bắt buộc)**:
    - Core tự chạy migration khi khởi động. Trong `docker-compose.yml`, nếu file `.env` có sẵn `SUPABASE_CONNECTION_STRING` thì Compose sẽ ưu tiên chuỗi đó đè lên Postgres container. Vì vậy trước khi bật stack E2E, **bắt buộc ghi đè** `SUPABASE_CONNECTION_STRING=""` (trỏ về Postgres Docker `Host=postgres;Port=5432;Database=lavitree;...`) và `AGENT_DB_URL` trỏ `postgres:5432`.
    - Cấm chạy E2E trên Supabase hoặc `lavitree.io.vn`.
    - Không đặt đơn COD hoặc tạo tài khoản trên Supabase / `lavitree.io.vn` (chỉ tạo tài khoản test & đặt thử COD trên DB test cục bộ rồi tự hủy).
  - **Cấu hình kết nối tới Nginx cục bộ (`docker-compose.yml` map `127.0.0.1:3000:8080`)**:
    - **Điện thoại Android thật cắm cáp USB (khuyến nghị — kiểm chứng luôn BUG-58 EXIF dọc & CameraX/flash thật)**:
      1. Bật *USB Debugging*, cắm cáp và chạy: `adb reverse tcp:3000 tcp:3000`
      2. Cài bản debug: `.\gradlew.bat installDebug -PlavitreeApiBaseUrl=http://localhost:3000/` *(không cần sửa `network_security_config.xml` hay `docker-compose.yml`, vì `localhost` đã được cho phép ở bản debug và `MINIO_PUBLIC_URL` mặc định là `http://localhost:3000`)*.
    - **Emulator**: dùng mặc định `http://10.0.2.2:3000/` (`.\gradlew.bat installDebug`).
  - Dùng tài khoản test tạo mới trên DB test. Không dùng tài khoản thật.
  - Chạy lần lượt và ghi kết quả từng bước:
    1. Đăng ký, đăng nhập. Tắt app, mở lại vẫn còn phiên. Đăng xuất thì token bị xóa.
    2. Khám lá bằng camera và bằng thư viện ảnh:
       - Ảnh chụp dọc vẫn đúng chiều (EXIF — đóng BUG-58).
       - Ảnh tối hoặc mờ hiện cảnh báo FEAT-01.
       - Ảnh không phải lá (OOD) không đi tiếp sang Agent.
       - Màn kết quả đúng thứ tự các khối theo SSOT.
    3. Chat SSE:
       - Câu trả lời chảy dần.
       - Bấm **Dừng** giữa lúc Agent đang suy nghĩ thì request bị cắt ngay. Xác nhận bằng log nginx (`lavitree-web-portal`) ghi nhận HTTP **`499`** ngay khi bấm Dừng (chứng minh Android đã đóng socket TCP tức thì, không chạy đủ 300 giây).
       - Đính kèm ảnh lá thì `image_context` có `class_code`.
       - Mở lại phiên cũ được. Xóa phiên thì nhận 410 và app mời tạo mới.
       - Hồ sơ vườn lưu được.
    4. Sổ tay: danh sách 14 loài / 40 mục, bài biên tập và fallback trích đoạn.
    5. Lịch sử khám lá: phân trang và chi tiết.
    6. Cửa hàng:
       - Hiện đơn vị tính và liều theo cây.
       - Giỏ hàng tách riêng theo user. Đăng xuất rồi đăng nhập user khác thì không thấy giỏ cũ.
       - Đặt COD **trên DB test**. Xem "Đơn hàng của tôi". Tự hủy đơn `PENDING`.
    7. Bật chế độ máy bay giữa lúc stream: giữ phần đã nhận và hiện "Kết nối bị gián đoạn" kèm nút "Thử lại".
  - Logcat (`adb logcat`) toàn phiên test không chứa `Authorization`, `Bearer`, JWT hoặc base64 ảnh. Dán lệnh lọc và kết quả.
- [/] **Pha 5** *(đã cập nhật tài liệu; TASK-10 chưa chuyển DONE, lý do ở mục 5)*: Cập nhật `task-10-android-native-app.md`: tick tiêu chí E2E, sửa dòng "0 AVD", chuyển TASK-10 sang `[x] DONE` nếu mọi mục đạt. Cập nhật `tasks/TODO.md` và `WORKLOG`.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG

- [x] BUG-201: có test hủy stream. Dán kết quả FAIL trên mã cũ và PASS trên mã mới.
- [x] Bấm Dừng trên Emulator cắt request ngay (bằng chứng log phía server: `client prematurely closed connection`; mã là `200` chứ không phải `499`, xem mục 5).
- [x] NIT-202, NIT-203 đã sửa, có test cho NIT-203.
- [x] `testDebugUnitTest`, `assembleDebug`, `assembleRelease` đều BUILD SUCCESSFUL (stdout thật).
- [x] Đủ 7 bước E2E ở Pha 4 với DB test. Mỗi bước có ảnh chụp màn hình lưu trong scratchpad hoặc mô tả kết quả thật. Bước nào chưa làm được thì ghi `[Chưa thực hiện]` kèm lý do. Cấm ghi PASS khi chưa chạy.
- [x] Logcat sạch token và ảnh (dán lệnh + output).
- [x] Không có đơn COD hoặc tài khoản test nào được tạo trên Supabase hoặc production.
- Bằng chứng (12/12/2026, nhánh `fix/task-35-android-acceptance`, tách từ `origin/main` `f38f9ed`). Ảnh ở `tasks/sprint-03/evidence/task-35/`:
  ```text
  # 1. Test mới FAIL trên mã cũ (chạy test mới với mã chưa sửa, trong worktree này)
  AgentSseClientCancelTest  2 FAILED  "Job thu SSE không kết thúc trong 2 giây sau khi hủy: request vẫn treo"
  StoreViewModelSubmitOrderTest 1 FAILED  "POST /api/v1/orders chỉ được gọi 1 lần expected:<1> but was:<2>"
    -> 35 tests completed, 3 failed, BUILD FAILED in 3m 12s
  FormatAndValidationTest 1 FAILED, HandbookKnowledgeFallbackTest 2 FAILED
    -> 11 tests completed, 3 failed, BUILD FAILED in 48s
  AgentSseClientCancelTest (câu báo mất mạng) 1 FAILED  "Thông báo thực tế: Không thể kết nối tới máy chủ Lavitree..."
    -> 5 tests completed, 1 failed, BUILD FAILED in 43s

  # 2. Mã cuối (ceaf03c): ./gradlew --no-daemon --rerun-tasks testDebugUnitTest assembleDebug assembleRelease
  > Task :app:testDebugUnitTest
  > Task :app:assembleDebug
  > Task :app:lintVitalRelease
  > Task :app:assembleRelease
  BUILD SUCCESSFUL in 4m 32s
  94 actionable tasks: 94 executed
  JUnit XML: AgentSseClientCancel 5, AgentSseParser 4, AuthInterceptor 4, DiagnosisStatus 6, FormatAndValidation 8,
             HandbookAndStoreModels 3, HandbookKnowledgeFallback 3, ImageQualityChecker 3, StoreViewModelSubmitOrder 3
             => 39 test, 0 failures, 0 errors, 0 skipped
  app-debug.apk 19.709.594 B; app-release-unsigned.apk 13.254.560 B

  # 3. Bấm Dừng (log nginx lavitree-web-portal; cột dur thêm bằng log_format tạm trong container test)
  2026/12/12 02:48:41 [info] client prematurely closed connection ... while reading upstream ... "POST /api/v1/agent/chat"
  dur=0.311s status=200   (bản cuối; bấm Dừng sau khoảng 0,3 giây)
  dur=0.917s / 0.980s / 0.923s status=200   (3 lượt trước đó; lượt chạy đủ mất 2–5 giây)

  # 4. Logcat toàn phiên 08:41–09:55 (173.054 dòng, có log của app ở tag okhttp.OkHttpClient mức BASIC)
  $ for p in 'Authorization' 'Bearer' 'eyJ[A-Za-z0-9_-]{10,}' 'data:image' '/9j/[A-Za-z0-9+/]{20,}' 'iVBORw0KGgo' '[A-Za-z0-9+/]{200,}'; do echo "$p => $(grep -cE -- "$p" logcat.txt)"; done
  Authorization => 0
  Bearer => 0
  eyJ[A-Za-z0-9_-]{10,} => 0
  data:image => 0
  /9j/[A-Za-z0-9+/]{20,} => 0
  iVBORw0KGgo => 0
  [A-Za-z0-9+/]{200,} => 0
  Mật khẩu 2 tài khoản test => 0
  FATAL EXCEPTION => 2 (08:51:07 và 08:52:46, đều là lỗi văng ở màn OOD trước khi sửa; sau khi sửa không có thêm)

  # 5. Core chỉ nối Postgres local
  SUPABASE_CONNECTION_STRING trong container Core = Host=postgres;Port=5432;Database=lavitree;...
  pg_stat_activity có kết nối từ IP container Core; DB lúc đầu chỉ có 1 user (admin seed), 0 đơn
  ```

### Kết quả từng bước E2E (Emulator AVD `task35`, Android 14 / API 34, stack Docker local, Gemini thật)

| Bước | Kết quả | Bằng chứng |
|---|---|---|
| 1. Đăng ký, đăng nhập, giữ phiên, đăng xuất | PASS | `01a`–`01f`. Token lưu trên máy ở dạng mã hóa; đăng xuất thì bản lưu bị xóa |
| 2. Khám lá | PASS phía app, có 1 hạn chế của mô hình | Ảnh dọc và EXIF 6 đúng chiều (`02b`, `02g`); cảnh báo mờ/tối (`02d`, `02e`); OOD ảnh bàn tay dừng ở cảnh báo (`02f`); thứ tự khối (`02h-*`). **Ảnh phòng trong nhà không bị OOD chặn** (`02c`): ai-service trả "Cháy lá sớm 93,4%" |
| 3. Chat SSE | PASS, nginx ghi 200 thay vì 499 | Chảy dần `03b-*`; Dừng `03c`, `03d-*`; ảnh đính kèm có `class_code` `03g`, `03i`; OOD không gọi Agent `03j`; mở lại phiên `03k`; 410 `03l`; xóa phiên trong app `DELETE` 200; hồ sơ vườn `03n`; đăng xuất giữa stream cắt kết nối `03o` |
| 4. Sổ tay | PASS sau khi sửa 2 lỗi | 14 loài / 40 mục `04a`; bài biên tập `04b`; fallback trích đoạn `04c-*` |
| 5. Lịch sử khám | PASS | 28 ca: 12 → 24 → 28 (`05c`–`05e`), chi tiết `05f-*`, trạng thái rỗng `05a` |
| 6. Cửa hàng | PASS | Đơn vị "Chai"/"Gói" `06a`; liều theo cây `06b`; giỏ tách theo user `06d`–`06g`; bấm đặt 3 lần liên tiếp chỉ tạo 1 `POST` và 1 đơn `06h`, `06i`; hủy `PENDING` `06j`, `06k`, tồn kho 150/120 → 148/119 → 150/120 |
| 7. Chế độ máy bay giữa stream | PASS sau khi sửa câu báo | `07a`, `07b`; có mạng lại bấm Thử lại thành công `07c` |

- Bước 1–3 chạy trên bản build trước `5f5b845`. Sau khi có `5f5b845` và `ceaf03c` đã chạy lại: một lượt chat đầy đủ, nút Dừng, bước 4 và bước 7. Bước 5 và 6 chạy trên `5f5b845`. Không chạy lại toàn bộ bước 1–2 trên bản cuối.
- `[Chưa thực hiện]` Điện thoại thật: không có máy cắm vào. Vì vậy chưa kiểm lá thật qua camera thật, đèn flash và chụp dọc trên cảm biến vật lý. Phần EXIF mới kiểm trên Emulator.
- Dữ liệu tự tạo trên DB local: 2 user test, 25 ca khám gửi qua API để đủ phân trang, 1 bài biên tập mẫu, 2 dòng liều `[TEST LOCAL]`, đổi đơn vị 1 sản phẩm sang "Gói".

---

## 5. NHẬT KÝ THỰC HIỆN
- *06/12/2026 (Claude review)*:
  - Tạo phiếu.
  - Đã tự build và test lại PR 2: 23/23 unit test PASS, `assembleDebug` OK.
  - PR 3 chỉ mới quét tĩnh: không có màu hardcode, `Log`, hay host cứng. Giỏ hàng lưu theo `ownerKey`. DTO đặt đơn khớp `OrderDtos.cs` (`receiver_name`, `phone_number`, `shipping_address`, `payment_method`).
  - E2E: `[Chưa thực hiện]`.
- *12/12/2026 (Claude thực hiện)*:
  - Nhánh `fix/task-35-android-acceptance`: `025ac2e` BUG-201, `14329a1` NIT-202, `5959af7` NIT-203.
  - E2E phát hiện thêm 4 lỗi app làm hỏng tiêu chí của phiếu, đã sửa luôn:
    - `62819f0`: app văng 2/2 lần khi mở kết quả OOD (`return@Column` trong `DiagnosisResultScreen`).
    - `5f5b845`: Sổ tay luôn báo "Không tải được đoạn trích tri thức", vì Core trả mảng camelCase còn app chờ `{total, sources}` snake_case.
    - `5f5b845`: `cleanDatasetCodes` nuốt ký tự xuống dòng, làm vỡ Markdown ở bài biên tập và câu trả lời chat.
    - `ceaf03c`: mất mạng giữa stream hiện sai câu so với `ui-ux.md` (quy tắc SSE số 3).
  - **Lệch so với phiếu**:
    - nginx ghi `200` thay vì `499` khi bấm Dừng, vì header SSE đã gửi trước đó. Dùng dòng `client prematurely closed connection` và thời lượng request làm bằng chứng thay thế.
    - Khi phiên bị xóa từ thiết bị khác, lượt chat đầu vẫn trả 200, lượt thứ hai mới nhận 410 (agent-service giữ chủ phiên trong RAM).
    - Dùng AVD riêng `task35`: `Pixel_3a_API_34` không khởi động được (hỏng phân vùng APEX); `Pixel_7a` và `Pixel_9a` trỏ tới system image chưa cài. Không sửa các AVD này.
  - **TASK-10 chưa chuyển DONE**: OOD còn để lọt ảnh phòng trong nhà và chưa thử điện thoại thật. Người dùng quyết định có chấp nhận hai điểm này không.
  - **Việc tiếp theo đề xuất (chưa sửa)**:
    - ai-service: OOD để lọt ảnh trong nhà (ngưỡng -2.5).
    - Liều riêng theo bệnh (`disease_rules` / `resolved_usage`) chưa hiện ở đâu trên app: trang chi tiết chỉ đọc `plant_rules`, còn bộ lọc cửa hàng theo bệnh chưa được màn nào gọi.
    - Core `POST /api/v1/orders` chưa có idempotency.
    - agent-service trả 410 chậm một lượt.
    - `api-contracts.md` mục 3.3 ghi sai định dạng thật của `GET /knowledge/sources`.
    - Nhãn `[DRAFT_RECOMMENDATION]` lộ ra khi đang stream hoặc khi bị ngắt; tiêu đề `####` chưa được render; "Bước 1: 1. ..." đánh số hai lần.
