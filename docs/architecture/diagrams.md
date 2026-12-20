# Sơ đồ hệ thống LAVITREE

Các sơ đồ dưới đây vẽ bằng Mermaid, GitHub tự hiển thị. Khi code đổi, sửa sơ đồ trong cùng pull request. Cập nhật: 20/12/2026.

**Mục lục:** [Kiến trúc](#1-kiến-trúc-tổng-thể) · [Khám lá](#2-luồng-khám-lá) · [Trợ lý Lavi](#3-trợ-lý-lavi) · [Lập lịch](#4-lavi-đề-xuất-lịch-chăm-vườn) · [Ca chuyên gia](#5-vòng-đời-một-ca-chuyên-gia) · [Dữ liệu](#6-quan-hệ-dữ-liệu) · [Triển khai](#7-triển-khai)

## 1. Kiến trúc tổng thể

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

- Chat đi thẳng từ nginx tới trợ lý Lavi để chữ hiện dần. Dữ liệu nghiệp vụ vẫn đi qua Core API.
- Dịch vụ nhận diện ảnh không mở ra ngoài. Chỉ Core API gọi được.

## 2. Luồng khám lá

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

Khách chưa đăng nhập vẫn khám được, nhưng ảnh và kết quả không được lưu.

## 3. Trợ lý Lavi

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

| Nhóm | Công cụ | Việc làm |
|---|---|---|
| Tra cứu | `lookup_disease_knowledge` | Tìm tri thức bệnh trong các đoạn đã duyệt |
| | `query_pesticide_store` | Tìm thuốc, giá, tồn kho, liều dùng |
| | `lookup_farmer_history` | Xem các lần khám trước |
| An toàn | `check_weather_risk` | Xem thời tiết có hợp để phun không |
| | `verify_phi_safety` | So thời gian cách ly với ngày thu hoạch |
| Kế hoạch | `list_my_care_plans`, `get_care_plan` | Xem kế hoạch |
| | `edit_care_plan` | Sửa các phần nhẹ |
| | `propose_care_plan_change` | Tạo thẻ đề xuất, chờ nông dân bấm Áp dụng |
| | `suggest_care_schedule` | Gợi ý lịch phun, bón |

## 4. Lavi đề xuất lịch chăm vườn

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#E8F5E9','primaryTextColor':'#1B3A24','primaryBorderColor':'#2F6B3C','lineColor':'#5B7F65','secondaryColor':'#FFF8E1','tertiaryColor':'#F4FAF5','fontFamily':'Be Vietnam Pro, Segoe UI, sans-serif'}}}%%
sequenceDiagram
    autonumber
    actor F as Nông dân
    participant L as Trợ lý Lavi
    participant C as Core API
    participant D as PostgreSQL

    F->>L: "Lập lịch phun cho cà chua"
    L->>C: Xin lịch gợi ý cho kế hoạch
    C->>D: Đọc liều dùng, ngày thu hoạch, ngày bận
    C->>C: Tính ngày theo thời gian cách ly và thời tiết
    C-->>L: Lịch xem trước
    L->>C: Tạo thẻ đề xuất (chưa đổi kế hoạch)
    L-->>F: Hiện thẻ đề xuất
    alt Nông dân bấm Áp dụng
        F->>C: Áp dụng
        C->>D: Ghi các bước và lịch sử sửa
    else Nông dân bấm Bỏ qua
        F->>C: Bỏ qua, kế hoạch giữ nguyên
    end
```

Ngày, liều và số lần do code tính. Mô hình ngôn ngữ không tự quyết định con số.

## 5. Vòng đời một ca chuyên gia

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#E8F5E9','primaryTextColor':'#1B3A24','primaryBorderColor':'#2F6B3C','lineColor':'#5B7F65','secondaryColor':'#FFF8E1','tertiaryColor':'#F4FAF5','fontFamily':'Be Vietnam Pro, Segoe UI, sans-serif'}}}%%
stateDiagram-v2
    state "Chờ xử lý" as W
    state "Đang trao đổi" as D
    state "Đã chốt" as C
    [*] --> W: Nông dân hỏi chuyên gia
    W --> D: Chuyên gia nhận ca và trả lời
    W --> C: Gửi kết luận
    D --> C: Gửi kết luận
    C --> D: Nông dân hỏi lại
```

Trên web, chuyên gia phải bấm **Nhận ca** trước khi nhắn. Ca đã có người nhận thì chuyên gia khác không trả lời trùng được.

## 6. Quan hệ dữ liệu

Hệ thống có 30 bảng, chia 4 nhóm. Chi tiết từng cột: [database-schema.md](database-schema.md).

#### Tri thức bệnh và cây

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#E8F5E9','primaryTextColor':'#1B3A24','primaryBorderColor':'#2F6B3C','lineColor':'#5B7F65','secondaryColor':'#FFF8E1','tertiaryColor':'#F4FAF5','fontFamily':'Be Vietnam Pro, Segoe UI, sans-serif'}}}%%
erDiagram
    PlantCategories ||--o{ Diseases : "có"
    Diseases ||--o{ TreatmentPlans : "cách xử lý"
    Diseases ||--o| HandbookDiseases : "bài sổ tay"
    KnowledgeSources ||--o{ ProductSuggestions : "gợi ý vật tư"
```

`KnowledgeSources` và `KnowledgeImages` nối với `Diseases` bằng mã lớp bệnh (`ModelClass`), không có khóa ngoại.

#### Vật tư, liều dùng và đơn hàng

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#E8F5E9','primaryTextColor':'#1B3A24','primaryBorderColor':'#2F6B3C','lineColor':'#5B7F65','secondaryColor':'#FFF8E1','tertiaryColor':'#F4FAF5','fontFamily':'Be Vietnam Pro, Segoe UI, sans-serif'}}}%%
erDiagram
    Users ||--o{ Orders : "đặt"
    Orders ||--|{ OrderItems : "gồm"
    Products ||--o{ OrderItems : "được mua"
    Products ||--o{ DiseaseProducts : "dùng cho"
    Diseases ||--o{ DiseaseProducts : "được xử lý bằng"
    Products ||--o{ ProductUsageRules : "liều dùng"
    PlantCategories |o--o{ ProductUsageRules : "theo cây"
    Diseases |o--o{ ProductUsageRules : "theo bệnh"
    BannedSubstances ||--o{ BannedSubstanceDecisions : "căn cứ"
```

#### Khám bệnh và kế hoạch chăm vườn

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#E8F5E9','primaryTextColor':'#1B3A24','primaryBorderColor':'#2F6B3C','lineColor':'#5B7F65','secondaryColor':'#FFF8E1','tertiaryColor':'#F4FAF5','fontFamily':'Be Vietnam Pro, Segoe UI, sans-serif'}}}%%
erDiagram
    Users |o--o{ DiagnosisRecords : "khám"
    Diseases |o--o{ DiagnosisRecords : "kết quả"
    CarePlans |o--o{ DiagnosisRecords : "theo dõi"
    Users ||--o{ CarePlans : "sở hữu"
    PlantCategories |o--o{ CarePlans : "cây trồng"
    CarePlans ||--o{ CarePlanSteps : "các bước"
    CarePlans ||--o{ CarePlanRevisions : "lịch sử sửa"
    CarePlans |o--o{ CarePlanProposals : "Lavi đề xuất"
    Products |o--o{ CarePlanSteps : "vật tư"
    Users ||--o{ CareSchedulePreferences : "cài đặt lịch"
    Users ||--o{ CareScheduleBusyDates : "ngày bận"
```

`VisionInferenceLogs` ghi nhật ký nhận diện, không có khóa ngoại.

#### Trò chuyện và chuyên gia

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#E8F5E9','primaryTextColor':'#1B3A24','primaryBorderColor':'#2F6B3C','lineColor':'#5B7F65','secondaryColor':'#FFF8E1','tertiaryColor':'#F4FAF5','fontFamily':'Be Vietnam Pro, Segoe UI, sans-serif'}}}%%
erDiagram
    Users |o--o{ ChatSessions : "trò chuyện"
    ChatSessions ||--o{ ChatMessages : "tin nhắn"
    Users ||--o| FarmerProfiles : "hồ sơ vườn"
    Users |o--o{ ChatPlanApprovals : "gửi duyệt"
    Users ||--o{ ExpertThreads : "hỏi chuyên gia"
    DiagnosisRecords |o--o{ ExpertThreads : "từ ca khám"
    ChatPlanApprovals |o--o{ ExpertThreads : "từ câu trả lời"
    ExpertThreads ||--o{ ExpertThreadMessages : "trao đổi"
    Users |o--o{ AdminActionLogs : "thao tác quản trị"
```

`ExpertThreadMessages.ReplyToId` trỏ tới tin được trích dẫn, không đặt khóa ngoại.

## 7. Triển khai

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#E8F5E9','primaryTextColor':'#1B3A24','primaryBorderColor':'#2F6B3C','lineColor':'#5B7F65','secondaryColor':'#FFF8E1','tertiaryColor':'#F4FAF5','fontFamily':'Be Vietnam Pro, Segoe UI, sans-serif'}}}%%
flowchart LR
    DEV["Merge vào main"] --> GH["GitHub Actions"]
    GH --> RUN["Runner trên EC2"]
    RUN --> BUILD["Build 4 image"]
    BUILD --> UP["docker compose up"]
    UP --> CHECK{"Core API<br/>trả lời /health?"}
    CHECK -- "Có" --> OK(["Web thật đã cập nhật"])
    CHECK -- "Không" --> LOG(["In log và báo lỗi"])
    classDef ui fill:#E3F2FD,stroke:#1565C0,color:#0D2B4E
    classDef core fill:#E8F5E9,stroke:#2E7D32,color:#1B3A24
    classDef ai fill:#FFF3E0,stroke:#E65100,color:#4A2300
    classDef data fill:#F3E5F5,stroke:#6A1B9A,color:#33104A
    classDef ext fill:#ECEFF1,stroke:#546E7A,color:#263238
    class DEV,GH,RUN ui
    class BUILD,UP core
    class CHECK ai
    class OK,LOG data
```

Merge vào `main` là lên web thật. Core API tự chạy migration khi khởi động.
