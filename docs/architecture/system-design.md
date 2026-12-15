# 🏛️ THIẾT KẾ KIẾN TRÚC TỔNG THỂ HỆ THỐNG (SYSTEM-DESIGN.MD)
## Hệ thống Lavitree: Nông Nghiệp Thông Minh XAI & Tư Vấn Khuyến Nông
*Tài liệu chuẩn hóa bám sát mã nguồn thực tế trong repo LAVITREE*

---

## 1. SƠ ĐỒ KIẾN TRÚC TỔNG THỂ (HIGH-LEVEL ARCHITECTURE)

Hệ thống được thiết kế theo mô hình **Microservices định hướng miền (Domain-Driven Microservices)**, hỗ trợ triển khai cục bộ (Local Container Deployment) qua Docker Compose phục vụ môi trường ngoại tuyến.

> **Nguyên tắc Chuẩn hóa Dữ liệu (Single Source of Truth - SSOT)**: Toàn bộ cấu trúc JSON Request và Response giữa các phân hệ (Client $\leftrightarrow$ Core API $\leftrightarrow$ AI Vision & Agent) được quy định thống nhất và duy nhất tại [api-contracts.md](api-contracts.md). Các tài liệu khác chỉ đóng vai trò tham chiếu.

```text
┌────────────────────────────────────────────────────────────────────────┐
│                        TẦNG GIAO DIỆN (CLIENTS)                        │
│                                                                        │
│   [📱 Mobile Android App]                  [💻 Web Portal & Admin]     │
│   (Kotlin, Jetpack Compose, CameraX)       (React 18, Vite, TypeScript)│
└──────────────────┬─────────────────────────────────┬───────────────────┘
                   │                                 │
                   │ RESTful / JSON / Multipart      │
                   ▼                                 ▼
┌────────────────────────────────────────────────────────────────────────┐
│               TẦNG ĐIỀU PHỐI NGHIỆP VỤ (CORE GATEWAY)                 │
│                                                                        │
│   [⚙️ Core API Service] (ASP.NET Core 8 Web API - Port 5000:8080)       │
│   - Kiến trúc Clean Architecture, CQRS (MediatR), JWT Auth            │
│   - Quản lý Nghiệp vụ: Chẩn đoán, Đơn hàng, Tri thức, Lịch sử          │
│   - Điều phối luồng gọi AI & lưu vết kết quả xuống PostgreSQL          │
│   - Quản lý lưu trữ đối tượng qua S3 Client (MinIO Storage)            │
└───────┬──────────────────────┬───────────────────────────────┬─────────┘
        │                      │                               │
HTTP / Internal         HTTP / Internal                  S3 API / Internal
        ▼                      ▼                               ▼
┌──────────────────┐ ┌───────────────────────────────────────────┐ ┌─────────────────┐
│ AI VISION ENGINE │ │       AUTONOMOUS AGRI-AGENT SERVICE       │ │ OBJECT STORAGE  │
│ [🧠 AI Service]  │ │ [🤖 Agent Service] (FastAPI - Port 8001)  │ │ [📦 MinIO S3]   │
│ (FastAPI:8000)   │ │ - Vòng lặp ReAct (Thought-Action-Obs)     │ │ (Port 9000/9001)│
│ - ConvNeXt-Tiny  │ │ - MCP Server Tools (Weather, Store, PHI)  │ │ - Bucket:       │
│ - Grad-CAM XAI   │ │ - Boundary Guardrails (PHI, HITL - DAY 2) │ │   lavitree-     │
│ - OOD Filter     │ │ - Waterfall Trace Log & Streaming SSE     │ │   diagnoses     │
└───────┬──────────┘ └─────────────────────┬─────────────────────┘ └─────────┬───────┘
        │                                  │                                 │
        └──────────────────────────────────┼─────────────────────────────────┘
                                           ▼
┌────────────────────────────────────────────────────────────────────────┐
│                   TẦNG DỮ LIỆU QUAN HỆ (PERSISTENCE)                   │
│                                                                        │
│   [🐘 PostgreSQL Database] (Port 5432 - Supabase / Local Container)    │
│   - 10 bảng chuẩn hóa 3NF: Diseases, Treatments, KnowledgeSources...   │
│   - Lưu trữ metadata và URL tham chiếu ảnh từ MinIO                    │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 2. LUỒNG XỬ LÝ CHẨN ĐOÁN KHÉP KÍN (END-TO-END DIAGNOSIS PIPELINE)

```mermaid
sequenceDiagram
    autonumber
    actor Farmer as Nông Dân (Mobile / Web)
    participant Core as Core API (.NET 8)
    participant MinIO as MinIO Storage (S3:9000)
    participant Vision as AI Vision (FastAPI:8000)
    participant Agent as Agri-Agent (FastAPI:8001)
    participant DB as PostgreSQL (10 Bảng)

    Farmer->>Core: 1. Gửi ảnh lá chụp qua khung ngắm (POST /api/v1/diagnose)
    Core->>MinIO: 2. Upload ảnh lá gốc vào bucket 'lavitree-diagnoses'
    Core->>Vision: 3. Chuyển tiếp ảnh (POST /api/v1/predict?include_heatmap=true)
    Vision->>Vision: 4. ConvNeXt-Tiny suy luận, tính Grad-CAM, gắn cờ OOD / bất định
    Vision-->>Core: 5. Trả về JSON (Top-1, Top-3, Confusion group, Warning, Base64 Heatmap)
    Core->>MinIO: 6. Giải mã Base64 & Upload ảnh Grad-CAM vào bucket 'lavitree-diagnoses'
    Core->>DB: 7. Truy vấn hướng dẫn xử lý chuẩn IPM & vật tư đặc trị theo ClassCode
    Core->>Agent: 8. [Tùy chọn] Gọi Agent tổng hợp lời khuyên cá nhân hóa
    Agent-->>Core: 9. Trả về hướng dẫn chi tiết
    Core->>DB: 10. Lưu lượt khám vào DiagnosisRecords (kèm URL ảnh gốc & Grad-CAM từ MinIO)
    Core-->>Farmer: 11. Trả về kết quả chẩn đoán + URL ảnh MinIO + Hướng dẫn IPM + Gợi ý vật tư phù hợp
```

---

## 3. CÁC NGUYÊN TẮC KIẾN TRÚC ĐẶC THÙ (ARCHITECTURAL PRINCIPLES)

1. **Cơ chế Fallback Ngoại Tuyến (Graceful Degradation - Kế thừa DAY 2)**:
   - Nếu mất kết nối internet hoặc không có LLM API Key: Hệ thống **tự động fallback về dữ liệu tĩnh** trong PostgreSQL (112 nguồn bài báo từ `KnowledgeSources_rows.csv` và hướng dẫn xử lý chuẩn IPM). Đảm bảo hội đồng chấm thi luôn xem được demo mà không phụ thuộc internet.
2. **Nguyên tắc "Cửa ngõ duy nhất" (Single Entrypoint Gateway)**:
   - Các ứng dụng Client (Web/Mobile) chỉ giao tiếp trực tiếp với `core-api:5000`. 
   - `ai-service` và `agent-service` là các microservices nội bộ (internal services) được bảo vệ, chỉ nhận lời gọi từ Core API.
3. **Cơ chế Chống Đoán Bừa (Uncertainty Safeguard)**:
   - Ảnh bị bộ lọc OOD đánh dấu thì không trả kết quả bệnh; ảnh có độ tin cậy $< 70\%$ gắn `is_uncertain` và khuyến nghị chụp lại cận cảnh 15–20cm; lớp dễ nhầm luôn hiện Top-3. Mọi kết quả chỉ là gợi ý tham khảo. Chi tiết: `docs/spec/classes.md`.

---

## 4. KIẾN TRÚC TÁC TỬ NÔNG NGHIỆP THÔNG MINH (AGRI-AGENT ARCHITECTURE)
*Hiện thực hóa toàn diện nghiên cứu 27 DAY từ thư mục `extract/` vào `backend/agent-service` (Port 8001)*

```text
       ┌────────────────────────────────────────────────────────┐
       │             CLIENT REQUEST (Web / Mobile)              │
       │    "Cà chua của tôi bị đốm nâu, 2 ngày nữa thu hoạch,  │
       │     chiều nay trời mưa thì nên xử lý thế nào?"         │
       └───────────────────────────┬────────────────────────────┘
                                   │
                                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│        AGRI-AGENT SERVICE (FastAPI:8001) - REACT ENGINE              │
│                                                                      │
│  ┌────────────────────────────────────────────────────────────────┐  │
│  │ 1. BOUNDARY GUARDRAILS (DAY 2)                                 │  │
│  │ • Lọc Off-topic (chỉ nhận câu hỏi nông nghiệp cây trồng)        │  │
│  │ • Rà soát an toàn PHI (Sát ngày thu hoạch <= 3 ngày: CHẶN THUỐC)│  │
│  └───────────────────────────────┬────────────────────────────────┘  │
│                                  │                                   │
│  ┌───────────────────────────────▼────────────────────────────────┐  │
│  │ 2. VÒNG LẶP REACT (Reasoning + Acting - DAY 3)                 │  │
│  │                                                                │  │
│  │  THOUGHT 1: Cần kiểm tra thời tiết xem có mưa chiều nay không? │  │
│  │  ACTION 1:  Gọi MCP Tool `check_weather_risk(location="Hà Nam")│  │
│  │  OBSERV 1:  "Mưa rào 25mm vào 16:00, độ ẩm 90%"                 │  │
│  │                                                                │  │
│  │  THOUGHT 2: Trời mưa to -> hoãn phun thuốc. Cây thu hoạch sau  │  │
│  │             2 ngày -> vi phạm PHI thuốc hóa học (7 ngày).      │  │
│  │  ACTION 2:  Gọi MCP Tool `lookup_disease_knowledge` tìm biện   │  │
│  │             pháp sinh học/cơ học thay thế.                     │  │
│  │  OBSERV 2:  "Cắt tỉa lá bệnh, bôi vôi đặc, dùng Nano Bạc"      │  │
│  │                                                                │  │
│  │  FINAL:     Tổng hợp lời khuyên kèm thẻ [DRAFT_RECOMMENDATION] │  │
│  └───────────────────────────────┬────────────────────────────────┘  │
│                                  │                                   │
│  ┌───────────────────────────────▼────────────────────────────────┐  │
│  │ 3. TRUYỀN PHÁT & GIÁM SÁT SUY LUẬN (OBSERVABILITY)             │  │
│  │ • Streaming SSE (First Token < 0.4s) ra màn hình Chat          │  │
│  │ • Ghi nhận Waterfall Trace Log (DAY 3) vào `trace_waterfall.json│  │
│  └────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────┘
```

### Danh mục 4 Công cụ MCP Chuẩn hóa (MCP Tool Catalog)
1. **`lookup_disease_knowledge`**:
   - Tham số: `disease_code` *(string)*, `query_type` *(string: symptoms | treatment | bio_alternative)*.
   - Đầu ra: Trích xuất tri thức chuẩn từ PostgreSQL / 112 bài báo đối chứng.
2. **`check_weather_risk`**:
   - Tham số: `location` *(string)*, `forecast_hours` *(int, default: 24)*.
   - Đầu ra: Tỷ lệ mưa, độ ẩm, sức gió và khuyến cáo phun thuốc (ĐẠT / NGUY CƠ RỬA TRÔI).
3. **`query_pesticide_store`**:
   - Tham số: `active_ingredient` *(string)*, `max_price` *(int, optional)*.
   - Đầu ra: Tên thương phẩm được phép lưu hành, quy cách gói, giá bán và tình trạng tồn kho.
4. **`verify_phi_safety`**:
   - Tham số: `harvest_days_left` *(int)*, `product_phi_days` *(int)*.
   - Đầu ra: `is_safe` *(boolean)*, `warning_message` *(string nếu vi phạm an toàn vệ sinh thực phẩm)*.

---

## 5. GIỚI HẠN KIẾN TRÚC & ĐÁNH ĐỔI THIẾT KẾ (ARCHITECTURAL LIMITATIONS & TRADE-OFFS)

Hệ thống trong phạm vi Sprint 2 được tối ưu hóa cho mô hình **Single-Replica Deployment** (một container Core API và một container Agent Service chạy cục bộ phục vụ demo và bảo vệ đồ án). Dưới đây là các giới hạn kiến trúc được ghi nhận chính thức:

### 5.1. Cơ chế Khóa Đồng thời Trong Bộ nhớ Core API (BUG-77)
- **Hiện trạng**: Khóa chống lưu vượt quá 4 đoạn trích/URL trong `KnowledgeController.cs` sử dụng `SemaphoreSlim` in-memory.
- **Phạm vi hiệu lực**: Hoạt động an toàn và chính xác tuyệt đối khi triển khai 1 bản Core API (`Single-Instance`).
- **Lộ trình nâng cấp**: Khi triển khai nhiều bản sao (Multi-Replica/Load-Balanced), cơ chế khóa sẽ được chuyển sang PostgreSQL Advisory Locks (`pg_advisory_xact_lock`) hoặc Distributed Lock qua Redis.

### 5.2. Quản lý Trạng thái In-Memory của Agent Service (BUG-94)
- **Hiện trạng**: 
  - Bộ nhớ ngữ cảnh hội thoại ngắn hạn (`stm_memory` trong `app/agent/memory.py`: 3 lượt gần nhất, hết hạn sau 1 giờ, tối đa 1000 phiên).
  - Hạn ngạch hỏi của khách vãng lai (`guest_limiter` trong `app/agent/auth.py`: mặc định 5 lượt/24 giờ theo IP, đổi bằng `GUEST_DAILY_LIMIT`).
  - Hạn ngạch ngày của tài khoản đã đăng nhập (`user_limiter`: mặc định 150 lượt/24 giờ theo tài khoản, đổi bằng `USER_DAILY_LIMIT`, đặt 0 để tắt; admin và chuyên gia không bị tính). Hết lượt thì agent trả 429 kèm header `X-Lavi-Quota` (`guest-daily` / `user-daily`) để web ghi đúng câu trong khung chat. Bộ đếm nằm trong bộ nhớ tiến trình (1 worker).
  - Đọc giọng AI (`POST /api/v1/agent/tts`, edge-tts): không bắt buộc đăng nhập để khách cũng nghe được câu trả lời, nhưng giới hạn theo tài khoản hoặc IP (`tts_limiter`: `TTS_LIMIT` lượt / `TTS_WINDOW_SECONDS`, mặc định 30 / 10 phút; nginx thêm vùng `tts_limit` 12 lượt/phút). Nhận tối đa 3000 ký tự và đọc cả bài: văn bản đã làm sạch được cắt thành các đoạn ~160-240 ký tự theo câu, đọc song song tối đa `TTS_PARALLEL` (4) đoạn; mỗi đoạn chạy đua tối đa `TTS_INFLIGHT_PER_CHUNK` (2) cách thử gần giống nhau, cách sau bắt đầu khi cách trước chưa xong sau `TTS_HEDGE_DELAY_S` (2,5 giây) hoặc vừa hỏng; hết các cách thì quay vòng lại tới hạn chót. Cả tiến trình mở tối đa `TTS_MAX_CONNECTIONS` (16) kết nối tới dịch vụ. Web gửi `stream: true` và nhận từng đoạn (`application/x-ndjson`) theo đúng thứ tự để phát ngay đoạn đầu, hạn chót `TTS_STREAM_BUDGET_S` (60 giây); một lần bấm nghe là một yêu cầu nên chỉ tính một lượt. Đoạn nào hỏng hẳn thì dừng ở đó, không bỏ qua: web báo mới đọc được một phần và nhắc xem phần chữ nếu câu trả lời có cảnh báo. Không có `stream` thì trả một file MP3, dừng ở `TTS_TOTAL_BUDGET_S` (25 giây) và trả 503 cho cả bài (header `X-Lavi-Tts`) nếu thiếu đoạn. `TTS_BACKUP_VOICE` ("nữ,nam", trống = mặc định Ava / Brian Multilingual, `off` = tắt) là giọng AI dự phòng của Microsoft: giọng chính hỏng 3 lần liên tiếp thì dùng giọng dự phòng trong 5 phút, và đã đổi thì giữ tới hết bài. Chỉ đặt giọng đã nghe thử bằng tiếng Việt: một số giọng "Multilingual" (Vivienne, Remy) đọc chữ Việt thành tiếng Pháp. MP3 từng đoạn được giữ trong bộ nhớ đệm LRU (`TTS_CACHE_MAX_BYTES`, mặc định 24 MB) nên bấm nghe lại chỉ làm lại đoạn hỏng. Web không đọc bằng giọng của trình duyệt: lúc chờ hiện "Đang tạo giọng đọc…", lỗi thì hiện một dòng nhỏ, bấm lại là thử lại.
  - Vết suy luận 100 lượt gần nhất (`trace_logger` trong `app/agent/trace_logger.py`) phục vụ màn hình Waterfall.
  - Trạng thái đóng/mở của Circuit Breaker (`circuit_breaker` trong `app/agent/resilience.py`: mở sau 3 lỗi liên tiếp, thử lại sau 60 giây).
  Tất cả các trạng thái trên hiện được lưu trực tiếp trong RAM của tiến trình Python (`agent-service:8001`).
- **Hệ quả thiết kế**:
  - Dữ liệu trạng thái tạm này sẽ được thiết lập lại khi khởi động lại container Agent.
  - Khi nhiều người dùng truy cập từ cùng một địa chỉ IP mạng công cộng (ví dụ Wi-Fi trường học hoặc NAT di động 4G/5G), hạn mức khách vãng lai sẽ được dùng chung giữa các thiết bị.
- **Lộ trình nâng cấp Sprint 3 (TASK-14)**:
  - Chuyển toàn bộ phiên trò chuyện và tin nhắn sang lưu trữ bền vững trong PostgreSQL (`ChatSessions` & `ChatMessages`).
  - Sử dụng Redis làm Distributed Cache cho Rate Limiting theo IP/Token và đồng bộ trạng thái Circuit Breaker khi nhân bản nhiều replica.

