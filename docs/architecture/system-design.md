# 🏛️ THIẾT KẾ KIẾN TRÚC TỔNG THỂ HỆ THỐNG (SYSTEM-DESIGN.MD)
## Hệ thống Lavitree: Nông Nghiệp Thông Minh XAI & Tư Vấn Khuyến Nông
*Tài liệu chuẩn hóa bám sát mã nguồn thực tế trong repo LAVITREE*

---

> Tất cả sơ đồ ở một chỗ: [diagrams.md](diagrams.md).

## 1. SƠ ĐỒ KIẾN TRÚC TỔNG THỂ (HIGH-LEVEL ARCHITECTURE)

Hệ thống được thiết kế theo mô hình **Microservices định hướng miền (Domain-Driven Microservices)**, hỗ trợ triển khai cục bộ (Local Container Deployment) qua Docker Compose phục vụ môi trường ngoại tuyến.

> **Nguyên tắc Chuẩn hóa Dữ liệu (Single Source of Truth - SSOT)**: Toàn bộ cấu trúc JSON Request và Response giữa các phân hệ (Client $\leftrightarrow$ Core API $\leftrightarrow$ AI Vision & Agent) được quy định thống nhất và duy nhất tại [api-contracts.md](api-contracts.md). Các tài liệu khác chỉ đóng vai trò tham chiếu.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#E8F5E9','primaryTextColor':'#1B3A24','primaryBorderColor':'#2F6B3C','lineColor':'#5B7F65','secondaryColor':'#FFF8E1','tertiaryColor':'#F4FAF5','fontFamily':'Be Vietnam Pro, Segoe UI, sans-serif'}}}%%
flowchart TB
    subgraph CLIENT["Người dùng"]
        direction LR
        WEB["Web<br/>React 18, Vite, TypeScript"]
        APP["Android<br/>Kotlin, Jetpack Compose"]
    end
    NGINX["nginx<br/>định tuyến, giới hạn lượt gọi"]
    subgraph SERVICE["Dịch vụ"]
        direction LR
        CORE["Core API<br/>ASP.NET Core 8"]
        AGENT["Trợ lý Lavi<br/>FastAPI, vòng lặp ReAct"]
        VISION["Nhận diện ảnh<br/>FastAPI, ConvNeXt-Tiny"]
    end
    subgraph STORE["Dữ liệu"]
        direction LR
        PG[("PostgreSQL")]
        S3[("Kho ảnh<br/>chuẩn S3")]
        VEC[("ChromaDB + BM25")]
    end
    GEMINI["Google Gemini"]
    WEATHER["Dịch vụ thời tiết"]

    WEB --> NGINX
    APP --> NGINX
    NGINX -->|"/api"| CORE
    NGINX -->|"/api/v1/agent/chat (SSE)"| AGENT
    CORE -->|"ảnh lá"| VISION
    CORE -->|"lập chỉ mục tri thức"| AGENT
    AGENT -->|"tra dữ liệu, đề xuất kế hoạch"| CORE
    CORE --> PG
    CORE --> S3
    AGENT --> VEC
    AGENT --> GEMINI
    AGENT --> WEATHER
    classDef ui fill:#E3F2FD,stroke:#1565C0,color:#0D2B4E
    classDef core fill:#E8F5E9,stroke:#2E7D32,color:#1B3A24
    classDef ai fill:#FFF3E0,stroke:#E65100,color:#4A2300
    classDef data fill:#F3E5F5,stroke:#6A1B9A,color:#33104A
    classDef ext fill:#ECEFF1,stroke:#546E7A,color:#263238
    class WEB,APP,NGINX ui
    class CORE core
    class AGENT,VISION ai
    class PG,S3,VEC data
    class GEMINI,WEATHER ext
```

---

## 2. LUỒNG XỬ LÝ CHẨN ĐOÁN KHÉP KÍN (END-TO-END DIAGNOSIS PIPELINE)

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#E8F5E9','primaryTextColor':'#1B3A24','primaryBorderColor':'#2F6B3C','lineColor':'#5B7F65','secondaryColor':'#FFF8E1','tertiaryColor':'#F4FAF5','fontFamily':'Be Vietnam Pro, Segoe UI, sans-serif'}}}%%
sequenceDiagram
    autonumber
    actor F as Nông dân
    participant C as Core API
    participant V as Nhận diện ảnh
    participant S as Kho ảnh
    participant D as PostgreSQL

    F->>C: Gửi ảnh lá
    C->>C: Kiểm tra tệp và quyền với kế hoạch (nếu có)
    C->>V: Chuyển ảnh để nhận diện
    V->>V: Lọc ảnh không phải lá, đoán bệnh, tạo Grad-CAM
    V-->>C: Top-1, Top-3, độ tin cậy, cảnh báo, Grad-CAM
    alt Không phải lá cây được hỗ trợ
        C-->>F: Mời chụp lại, không lưu ảnh
    else Nhận ra lá cây
        C->>D: Tra cách xử lý và vật tư của bệnh
        opt Đã đăng nhập
            C->>S: Lưu ảnh gốc (đã xóa metadata) và Grad-CAM
            C->>D: Lưu lượt khám
        end
        C-->>F: Kết quả, vùng nghi bệnh, cách xử lý
    end
```

---

## 3. CÁC NGUYÊN TẮC KIẾN TRÚC ĐẶC THÙ (ARCHITECTURAL PRINCIPLES)

1. **Cơ chế Fallback Ngoại Tuyến (Graceful Degradation - Kế thừa DAY 2)**:
   - Nếu mất kết nối internet hoặc không có LLM API Key: Hệ thống **tự động fallback về dữ liệu tĩnh** trong PostgreSQL (112 nguồn bài báo từ `KnowledgeSources_rows.csv` và hướng dẫn xử lý chuẩn IPM). Đảm bảo hội đồng chấm thi luôn xem được demo mà không phụ thuộc internet.
2. **Nguyên tắc "Cửa ngõ duy nhất" (Single Entrypoint Gateway)**:
   - Client chỉ gọi qua nginx. nginx chuyển nghiệp vụ tới `core-api`, riêng chat, đọc giọng và giám sát thì chuyển thẳng tới `agent-service` (danh sách đường dẫn cố định, đường khác trả 404).
   - `ai-service` là dịch vụ nội bộ, chỉ Core API gọi.
3. **Cơ chế Chống Đoán Bừa (Uncertainty Safeguard)**:
   - Ảnh bị bộ lọc OOD đánh dấu thì không trả kết quả bệnh; ảnh có độ tin cậy $< 90\%$ gắn `is_uncertain` và khuyến nghị chụp lại cận cảnh 15–20cm; lớp dễ nhầm luôn hiện Top-3. Mọi kết quả chỉ là gợi ý tham khảo. Chi tiết: `docs/spec/classes.md`.

---

## 4. KIẾN TRÚC TÁC TỬ NÔNG NGHIỆP THÔNG MINH (AGRI-AGENT ARCHITECTURE)
*Hiện thực hóa toàn diện nghiên cứu 27 DAY từ thư mục `extract/` vào `backend/agent-service` (Port 8001)*

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#E8F5E9','primaryTextColor':'#1B3A24','primaryBorderColor':'#2F6B3C','lineColor':'#5B7F65','secondaryColor':'#FFF8E1','tertiaryColor':'#F4FAF5','fontFamily':'Be Vietnam Pro, Segoe UI, sans-serif'}}}%%
flowchart TB
    Q(["Câu hỏi"]) --> G1{"Đúng phạm vi<br/>nông nghiệp?"}
    G1 -- "Không" --> R0(["Từ chối lịch sự"])
    G1 -- "Có" --> M["Nạp ngữ cảnh<br/>hội thoại, vườn, kế hoạch"]
    M --> L["Gemini suy luận"]
    L -->|"cần dữ liệu"| T["Gọi công cụ"]
    T -->|"kết quả"| L
    L -->|"đủ dữ liệu"| G2{"Qua chốt an toàn?<br/>cách ly, chất cấm, liều"}
    G2 -- "Không" --> FIX["Chặn hoặc đổi sang<br/>cách không dùng thuốc"]
    G2 -- "Có" --> A(["Trả lời kèm nguồn"])
    FIX --> A
    A -.->|"nông dân bấm gửi"| E["Chuyên gia duyệt"]
    classDef ui fill:#E3F2FD,stroke:#1565C0,color:#0D2B4E
    classDef core fill:#E8F5E9,stroke:#2E7D32,color:#1B3A24
    classDef ai fill:#FFF3E0,stroke:#E65100,color:#4A2300
    classDef data fill:#F3E5F5,stroke:#6A1B9A,color:#33104A
    classDef ext fill:#ECEFF1,stroke:#546E7A,color:#263238
    class Q,A,R0 ui
    class M,L,T ai
    class G1,G2,FIX core
    class E data
```

### Công cụ của Lavi

Lavi có 10 công cụ, chia nhóm tra cứu, an toàn và kế hoạch. Bảng đầy đủ: [diagrams.md](diagrams.md#3-trợ-lý-lavi). Tham số lấy từ `backend/agent-service/app/mcp/server.py`.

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

