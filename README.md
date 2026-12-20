<div align="center">

<img src="design/brand/logo/lavitree-logo.png" alt="Logo LAVITREE" width="110">

# LAVITREE

**Chụp một tấm lá, biết cây đang bệnh gì và nên làm gì tiếp theo.**

![.NET 8](https://img.shields.io/badge/.NET-8-512BD4?logo=dotnet&logoColor=white)
![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![FastAPI](https://img.shields.io/badge/FastAPI-Python-009688?logo=fastapi&logoColor=white)
![PyTorch](https://img.shields.io/badge/PyTorch-ConvNeXt--Tiny-EE4C2C?logo=pytorch&logoColor=white)
![Kotlin](https://img.shields.io/badge/Android-Kotlin-7F52FF?logo=kotlin&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15-4169E1?logo=postgresql&logoColor=white)

[**Dùng thử**](https://lavitree.io.vn) · [Sơ đồ hệ thống](docs/architecture/diagrams.md) · [Chạy trên máy](#chạy-trên-máy) · [Tài liệu](#tài-liệu)

<img src="docs/images/trang-chu.webp" alt="Trang chủ LAVITREE với linh vật Lavi và hướng dẫn chụp lá" width="900">

</div>

LAVITREE là đồ án tốt nghiệp tại Học viện Công nghệ Bưu chính Viễn thông (PTIT). Hệ thống giúp nông dân nhận diện bệnh qua ảnh lá, hỏi trợ lý Lavi, lập lịch chăm vườn và hỏi chuyên gia khi cần.

## Tính năng

- **Khám lá:** nhận 38 lớp trên 14 loại cây, tô màu vùng mô hình chú ý bằng Grad-CAM. Ảnh không phải lá thì mời chụp lại; kết quả chưa chắc thì nói rõ.
- **Trợ lý Lavi:** trả lời từ tri thức đã duyệt, có nguồn, đọc được thành tiếng. Lavi kiểm tra thời gian cách ly và chất cấm trước khi nói về thuốc.
- **Vườn của tôi:** kế hoạch cho từng vụ, lịch phun và bón theo thời tiết, ngày bận, ngày thu hoạch. Đề xuất quan trọng của Lavi chỉ áp dụng khi nông dân đồng ý.
- **Hỏi chuyên gia:** mỗi nông dân một đoạn chat, mỗi lần hỏi là một thẻ kèm ảnh và bối cảnh.
- **Sổ tay và cửa hàng:** tra bệnh, cách chữa, vật tư phù hợp và đặt hàng.
- **Quản trị:** duyệt tri thức, duyệt liều dùng, xử lý ca, kho, đơn hàng và theo dõi hoạt động của Lavi.

## Giao diện

<table>
  <tr>
    <td width="50%"><img src="docs/images/kham-la.webp" alt="Ảnh lá gốc đặt cạnh ảnh tô màu chỗ nghi bệnh"><br><b>Khám lá</b>: so ảnh gốc với vùng nghi bệnh</td>
    <td width="50%"><img src="docs/images/ket-qua-kham.webp" alt="Kết quả khám bệnh mốc sương trên cà chua"><br><b>Kết quả khám</b>: tên bệnh, độ tin cậy, mẹo chụp</td>
  </tr>
  <tr>
    <td><img src="docs/images/tro-ly-lavi.webp" alt="Trò chuyện với Lavi và kế hoạch chăm vườn bên cạnh"><br><b>Trợ lý Lavi</b>: hỏi đáp cạnh kế hoạch chăm vườn</td>
    <td><img src="docs/images/goi-y-lich.webp" alt="Bảng gợi ý lịch phun thuốc có thời gian cách ly"><br><b>Gợi ý lịch</b>: tính theo thời gian cách ly và mưa</td>
  </tr>
  <tr>
    <td><img src="docs/images/chi-tiet-benh.webp" alt="Bài sổ tay về bệnh mốc sương cà chua"><br><b>Sổ tay bệnh</b>: dấu hiệu, cách chữa, nguồn</td>
    <td><img src="docs/images/cua-hang.webp" alt="Cửa hàng vật tư nông nghiệp"><br><b>Cửa hàng</b>: lọc theo loại và thời gian cách ly</td>
  </tr>
</table>

<sub>Trang chủ, khám lá, sổ tay và cửa hàng chụp ngày 20/12/2026. Kết quả khám, trợ lý và gợi ý lịch chụp giữa tháng 12/2026 bằng dữ liệu mẫu, nên có thể khác nhẹ bản hiện tại.</sub>

## Kiến trúc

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

Luồng khám lá, cách Lavi suy luận, vòng đời ca chuyên gia, quan hệ dữ liệu và triển khai nằm ở [docs/architecture/diagrams.md](docs/architecture/diagrams.md).

## Độ chính xác của mô hình

| Bộ ảnh thử | Số ảnh | Độ chính xác |
|---|---:|---:|
| PlantVillage (ảnh phòng thí nghiệm, nền trơn) | 8.130 | 98,7% |
| PlantDoc (ảnh ngoài đồng), 27 lớp có ảnh | 252 | 64,7% |

Ảnh ngoài đồng khó hơn nhiều, và 11 lớp chưa có ảnh ngoài đồng để thử. Vì vậy **mọi kết quả chỉ để tham khảo, không thay chuyên gia**. Cách đo và giới hạn: [docs/evidence/task-58](docs/evidence/task-58/README.md).

## Chạy trên máy

Cần có Docker Desktop và một khóa Gemini API cho trợ lý Lavi.

```bash
git clone https://github.com/duanhap/LAVITREE.git
cd LAVITREE
cp .env.example .env
docker compose up --build
```

Điền các giá trị trong `.env` trước khi chạy lệnh cuối. Đừng đưa tệp `.env` lên Git.

> [!WARNING]
> Core API tự chạy migration khi khởi động. Khi chạy thử, `SUPABASE_CONNECTION_STRING` phải trỏ tới database trên máy bạn (trong Docker Compose là `Host=postgres`), không phải database thật.

| Dịch vụ | Địa chỉ |
|---|---|
| Web | http://localhost:3000 |
| Core API | http://localhost:5000 |
| Nhận diện ảnh | http://localhost:8000/docs |
| Trợ lý Lavi | http://localhost:8001/docs |

<details>
<summary><b>Chạy riêng từng phần khi lập trình</b></summary>

```bash
# Web
cd frontend/web && npm install && npm run dev

# Core API
cd backend/core-api/src/Lavitree.Api && dotnet run

# Nhận diện ảnh
cd backend/ai-service && pip install -r requirements.txt && uvicorn app.main:app --reload --port 8000

# Trợ lý Lavi
cd backend/agent-service && pip install -r requirements.txt && uvicorn app.main:app --reload --port 8001
```

Ứng dụng Android: mở `mobile/android` bằng Android Studio, cần Android 8.0 (API 26) trở lên.

</details>

<details>
<summary><b>Chạy test</b></summary>

```bash
cd frontend/web && npm test
cd backend/core-api && dotnet test
cd backend/agent-service && python -m pytest -q
```

</details>

## Cấu trúc thư mục

```text
LAVITREE/
├── backend/
│   ├── core-api/         ASP.NET Core 8: nghiệp vụ, tài khoản, dữ liệu
│   ├── ai-service/       FastAPI + PyTorch: nhận diện bệnh, Grad-CAM
│   └── agent-service/    FastAPI: trợ lý Lavi, công cụ, tìm kiếm tri thức
├── frontend/web/         React: web cho nông dân và trang quản trị
├── mobile/android/       Kotlin: ứng dụng Android
├── design/               Logo, linh vật
├── docs/                 Đặc tả, thiết kế, bằng chứng đo đạc
├── tasks/                Phiếu việc theo sprint
└── docker-compose.yml
```

## Tài liệu

| Muốn biết | Đọc |
|---|---|
| Sơ đồ tổng thể và các luồng | [diagrams.md](docs/architecture/diagrams.md) |
| Nguyên tắc thiết kế, giới hạn | [system-design.md](docs/architecture/system-design.md) |
| Từng bảng, từng cột | [database-schema.md](docs/architecture/database-schema.md) |
| API | [api-contracts.md](docs/architecture/api-contracts.md) |
| Bộ lập lịch phun | [treatment-schedule-design.md](docs/architecture/treatment-schedule-design.md) |
| Giao diện | [ui-ux.md](docs/architecture/ui-ux.md) |
| Vai trò và ca sử dụng | [roles-usecases.md](docs/spec/roles-usecases.md) |
| 38 lớp nhận diện | [classes.md](docs/spec/classes.md) |

<div align="center">
<img src="design/brand/mascot/lavi-3d-happy.png" alt="Linh vật Lavi đang cười" width="120">
</div>
