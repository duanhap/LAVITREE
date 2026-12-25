# 🗄️ THIẾT KẾ CƠ SỞ DỮ LIỆU POSTGRESQL (DATABASE-SCHEMA.MD)
## Hệ thống Lavitree — 30 bảng dữ liệu quan hệ
*Sơ đồ đối chiếu với `LavitreeDbContextModelSnapshot` ngày 20/12/2026. Khi phần mô tả cột khác code thì tin code.*

---

## 1. SƠ ĐỒ THỰC THỂ QUAN HỆ (ERD - ENTITY RELATIONSHIP DIAGRAM)

Hệ thống có 30 bảng, chia 4 nhóm để dễ đọc.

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

---

## 2. CHI TIẾT CÁC BẢNG

### Nhóm 1: Tri thức Bệnh & Cây trồng (Core Domain Knowledge)

#### 1. `PlantCategories` (Loài cây trồng)
Lưu 14 loài cây mục tiêu của Lavitree (Cà chua, Khoai tây, Ngô, Táo, Nho, Ớt chuông, Cam...).
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `SERIAL` | PK | Mã định danh loài cây |
| `NameVi` | `VARCHAR(100)` | UNIQUE, NOT NULL | Tên tiếng Việt (Ví dụ: "Cà chua", "Khoai tây") |
| `ScientificName` | `VARCHAR(150)` | NULL | Tên khoa học |
| `IconUrl` | `VARCHAR(255)` | NULL | Biểu tượng minh họa |

#### 2. `Diseases` (Danh mục 40 lớp: 38 lớp AI Vision + 2 lớp Cẩm nang Canh tác Cây khỏe)
*Lưu ý kiến trúc: Gồm 38 lớp có AI nhận diện tự động + 2 lớp cẩm nang canh tác (`Orange___healthy` & `Squash___healthy`) để đảm bảo toàn bộ 14 loài cây trồng đều có tài liệu hướng dẫn chăm sóc và khớp 100% với 112 bài báo trong KnowledgeSources.*
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `SERIAL` | PK | Mã định danh bệnh |
| `PlantId` | `INT` | FK $\rightarrow$ PlantCategories | Thuộc loài cây nào |
| `ClassCode` | `VARCHAR(100)` | UNIQUE, NOT NULL | Mã nhãn Model (Ví dụ: `Tomato___Late_blight`) |
| `CommonNameVi` | `VARCHAR(150)` | NOT NULL | Tên bệnh tiếng Việt ("Bệnh mốc sương cà chua") |
| `PathogenType` | `VARCHAR(50)` | NOT NULL | Tác nhân: Nấm / Vi khuẩn / Virus / Nhện hại / Khỏe mạnh |
| `PathogenName` | `VARCHAR(200)` | NULL | Tên khoa học tác nhân (*Latin*, ví dụ: *Phytophthora infestans*) (TASK-20) |
| `Symptoms` | `TEXT` | NOT NULL | Triệu chứng nhận diện bề mặt lá |
| `Prevention` | `TEXT` | NOT NULL | Biện pháp canh tác phòng ngừa |
| `SeverityLevel` | `INT` | DEFAULT 2 | Mức độ nghiêm trọng (1: Nhẹ, 2: Vừa, 3: Nguy hiểm) |

#### 3. `TreatmentPlans` (Hướng dẫn xử lý theo từng tình trạng bệnh & cây trồng chuẩn Khuyến Nông IPM)
*Cấu trúc linh hoạt 1-nhiều: mỗi lớp bệnh/cây khỏe có các bước xử lý tương ứng (Canh tác & cơ học $\rightarrow$ Hóa sinh / Sinh học có kiểm soát $\rightarrow$ Phục hồi dinh dưỡng).*
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `SERIAL` | PK | Mã hướng dẫn |
| `DiseaseId` | `INT` | FK $\rightarrow$ Diseases | Áp dụng cho bệnh / tình trạng nào |
| `StepOrder` | `INT` | NOT NULL | Thứ tự thực hiện (1: Canh tác/Cắt tỉa, 2: Hóa sinh/Sinh học nếu có, 3: Phục hồi) |
| `ActionTitle` | `VARCHAR(150)` | NOT NULL | Tiêu đề hành động (Ví dụ: "Phun thuốc phòng trừ nấm mốc sương", hoặc "Quy trình tưới tiêu định kỳ") |
| `Instructions` | `TEXT` | NOT NULL | Hướng dẫn chi tiết kỹ thuật canh tác hoặc pha bình 16L tham khảo |
| `IsolationDays` | `VARCHAR(50)` | NULL | Thời gian cách ly an toàn (PHI: "7-14 ngày", để trống nếu là biện pháp sinh học/canh tác) |

#### 4. `KnowledgeSources` (Kho bài báo đối chứng & Kỹ thuật canh tác)
*Khớp 100% với dữ liệu thu thập được từ `KnowledgeSources_rows.csv` (112 bản ghi). Từ Sprint 2 & Sprint 3 (TASK-15), một bài báo có thể sinh **nhiều dòng** (mỗi đoạn nguyên văn được duyệt = 1 dòng, tối đa 8 đoạn / `SourceUrl` và $\le \max(1200, 30\%)$ độ dài bài viết), nên **không** đặt Unique trên `(ModelClass, SourceUrl)`. Chống trùng do Core API kiểm tra: không lưu hai đoạn trùng chữ của cùng `SourceUrl`; seeder kiểm tra theo `Id` khi nạp lại CSV.*
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Mã nguồn tri thức |
| `ModelClass` | `VARCHAR(100)` | INDEX, NOT NULL | Khớp với `Diseases.ClassCode` |
| `PlantName` | `VARCHAR(100)` | NOT NULL | Tên cây tiếng Việt |
| `DiseaseName` | `VARCHAR(150)` | NOT NULL | Tên bệnh tiếng Việt |
| `SourceUrl` | `VARCHAR(500)` | NOT NULL | Link bài báo Khuyến Nông / Đại học |
| `SourceTitle` | `VARCHAR(300)` | NOT NULL | Tiêu đề bài viết |
| `Organization` | `VARCHAR(200)` | NOT NULL | Viện nghiên cứu / Trường Đại học / Tổ chức phát hành |
| `PublishedDate`| `VARCHAR(50)`  | NULL | Ngày xuất bản |
| `SourceScope`  | `VARCHAR(50)`  | DEFAULT 'Việt Nam' | Phạm vi tài liệu ('Việt Nam' \| 'Quốc tế') |
| `EvidenceText` | `TEXT`         | NOT NULL | Nội dung dùng cho RAG: đoạn **nguyên văn** (nếu `IsVerbatim = true`, ≤ 800 ký tự) hoặc **tóm tắt** (dữ liệu cũ) |
| `UnitType`     | `VARCHAR(30)`  | NOT NULL, DEFAULT 'SUMMARY' | `SYMPTOMS` \| `CAUSE_CONDITIONS` \| `PREVENTION` \| `TREATMENT` \| `SUMMARY` (112 bài cũ = `SUMMARY`) |
| `IsVerbatim`   | `BOOLEAN`      | NOT NULL, DEFAULT FALSE | `true` = chép nguyên văn từ bài gốc (không được sửa chữ); `false` = tóm tắt |
| `ContentType`  | `VARCHAR(100)` | NOT NULL | Triệu chứng & Biện pháp \| Kỹ thuật canh tác |
| `MatchLevel`   | `VARCHAR(50)`  | DEFAULT 'Khớp trực tiếp' | Mức độ khớp nội dung |
| `HasCultivationTechnique` | `BOOLEAN` | DEFAULT FALSE | Có hướng dẫn chăm sóc phòng ngừa |
| `SourceQuality`| `VARCHAR(50)`  | DEFAULT 'Cao' | Cao \| Trung bình \| Duyệt ngoại lệ |
| `IsManualApproved` | `BOOLEAN` | DEFAULT FALSE | Đã kiểm duyệt thủ công |
| `ReviewerNotes`| `TEXT`         | NULL | Ghi chú người duyệt |

#### 4b. `KnowledgeImages` (Kho ảnh triệu chứng thực địa theo bộ phận cây — Task-15 Phase 2)
*Lưu trữ ảnh thực tế của bệnh theo bộ phận (lá, quả, thân, toàn cây), hiển thị trong Sổ tay bệnh học `/handbook/:classCode` và phục vụ nông dân đối chiếu thực địa.*
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `SERIAL` | PK | Mã định danh ảnh triệu chứng |
| `ModelClass` | `VARCHAR(100)` | INDEX, NOT NULL | Mã nhãn bệnh (khớp với `Diseases.ClassCode`) |
| `SourceUrl` | `VARCHAR(500)` | NOT NULL | Link bài viết gốc có chứa ảnh triệu chứng |
| `ImageUrl` | `VARCHAR(500)` | NULL | Đường dẫn HTTPS ảnh ngoài (nếu không tải lên MinIO) |
| `StorageKey` | `VARCHAR(255)` | NULL | Khóa tệp trên MinIO bucket `lavitree-images` (đã xóa EXIF) |
| `Caption` | `VARCHAR(300)` | NOT NULL | Chú thích / mô tả triệu chứng lâm sàng thể hiện trong ảnh |
| `PlantPart` | `VARCHAR(20)` | NOT NULL, DEFAULT 'LEAF' | Bộ phận cây: `LEAF` \| `FRUIT` \| `STEM` \| `WHOLE_PLANT` |
| `Credit` | `VARCHAR(200)` | NOT NULL | Tác giả / cơ quan sở hữu bản quyền ảnh |
| `LicenseNote` | `VARCHAR(200)` | NULL | Ghi chú giấy phép sử dụng (trích dẫn học thuật, CC-BY...) |
| `IsManualApproved` | `BOOLEAN` | NOT NULL, DEFAULT TRUE | Trạng thái duyệt của Admin (chỉ ảnh đã duyệt mới hiện lên Sổ tay) |
| `IsDeleted` | `BOOLEAN` | NOT NULL, DEFAULT FALSE | Đánh dấu xóa mềm |
| `CreatedAt` | `TIMESTAMPTZ` | NOT NULL, DEFAULT NOW() | Thời gian tạo |
| `UpdatedAt` | `TIMESTAMPTZ` | NULL | Thời gian cập nhật |

---

### Nhóm 2: Lịch sử Khám bệnh & Chẩn đoán AI

#### 5. `DiagnosisRecords` (Lịch sử chẩn đoán của Nông Dân)
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Mã lượt chẩn đoán |
| `UserId` | `UUID` | FK $\rightarrow$ Users, NULL | Người dùng thực hiện (hỗ trợ khách vãng lai) |
| `DiseaseId` | `INT` | FK $\rightarrow$ Diseases | Kết quả bệnh dự đoán cao nhất |
| `OriginalImageUrl` | `VARCHAR(500)` | NOT NULL | Đường dẫn ảnh lá gốc người dùng tải lên |
| `GradCamImageUrl` | `VARCHAR(500)` | NULL | Đường dẫn ảnh nhiệt Grad-CAM do AI sinh |
| `Confidence` | `FLOAT` | NOT NULL | Điểm tin cậy (Ví dụ: 0.946 = 94.6%) |
| `IsUncertain` | `BOOLEAN` | DEFAULT FALSE | Cờ cảnh báo bất định (confidence $< 0.90$; trước TASK-58 là $0.70$) |
| `Notes` | `TEXT` | NULL | Ghi chú của nông dân lúc khám; khi nhờ Bác sĩ, mô tả mới được nối thêm sau dòng `[Gửi Bác sĩ]:` (tối đa 4000 ký tự) |
| `RecoveryStatus` | `VARCHAR(50)` | DEFAULT 'Đang theo dõi' | 'Đang theo dõi' \| 'Đã phục hồi' \| 'Tái phát' |
| `Top3Json` | `TEXT` | NULL | Dự đoán Top-3 của mô hình Vision dưới dạng JSON (class_name, confidence) |
| `ConfusionGroup` | `TEXT` | NULL | Nhóm bệnh dễ nhầm do AI Service trả về lúc khám (vd: `TOMATO_LEAF_SPOT`) |
| `RequiresExpert` | `BOOLEAN` | DEFAULT FALSE | Cờ chuyển ca khó cho Bác sĩ Cây trồng thẩm định (HITL) |
| `ExpertNotes` | `TEXT` | NULL | Kết luận chuyên môn của Bác sĩ Cây trồng (API giới hạn 2000 ký tự, tách biệt với `Notes` của nông dân) |
| `ExpertReviewedAt` | `TIMESTAMPTZ` | NULL | Thời điểm Bác sĩ Cây trồng hoàn tất thẩm định ca bệnh |
| `CreatedAt` | `TIMESTAMPTZ` | DEFAULT NOW() | Thời điểm chẩn đoán |

---

### Nhóm 3: Tiệm thuốc Bảo Vệ Thực Vật & Đơn Hàng (E-Commerce)

#### 6. `Products` (Danh mục thuốc đặc trị & chế phẩm sinh học & vật tư canh tác - SSOT)
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `SERIAL` | PK | Mã sản phẩm |
| `Name` | `VARCHAR(150)` | NOT NULL | Tên thương mại (Ridomil Gold, Antracol, Trichoderma, Bẫy dính...) |
| `ActiveIngredient` | `VARCHAR(150)` | NULL | Hoạt chất chính (Mancozeb, Metalaxyl-M, Propineb... null đối với vật tư canh tác) |
| `Price` | `DECIMAL(12,2)` | NOT NULL | Đơn giá niêm yết (VNĐ) |
| `DosageInstruction`| `TEXT` | NOT NULL | Hướng dẫn liều lượng pha phun hoặc cách lắp đặt |
| `ImageUrl` | `VARCHAR(500)` | NULL | Hình ảnh bao bì sản phẩm |
| `StockQuantity` | `INT` | DEFAULT 100 | Số lượng tồn kho |
| `PhiDays` | `INT` | NULL | Thời gian cách ly an toàn (PHI tính theo ngày; null đối với vật tư canh tác) |
| `IsAllowed` | `BOOLEAN` | DEFAULT TRUE | Trạng thái cho phép lưu hành tại VN (Cục BVTV / TT 75/2025) |
| `RainResistant` | `BOOLEAN` | DEFAULT FALSE | Khả năng chống chịu mưa rửa trôi của thuốc |
| `MedicineType` | `VARCHAR(50)` | DEFAULT 'Hóa học' | 'Hóa học' \| 'Sinh học' \| 'Vật tư canh tác' |
| `Availability` | `VARCHAR(20)` | NOT NULL, DEFAULT 'IN_STOCK', CHECK | 'IN_STOCK' \| 'OUT_OF_STOCK' \| 'NOT_SOLD' (Cửa hàng không bán - chỉ tư vấn kỹ thuật) |
| `InfoSourceUrl` | `VARCHAR(500)` | NULL | Nơi Admin tra PHI/liều (nhãn, trang nhà sản xuất). Tùy chọn, phải là http(s) nếu có |
| `UsageProfile` | `JSONB` | NULL | Phiếu cách dùng có cấu trúc (TASK-18): liều theo bình, liều theo diện tích, lượng nước, cách dùng, buổi, số lần / ngày, khoảng cách ngày min–max, tối đa lần / vụ, thời tiết, an toàn. Dùng cho lịch phun / nhắc nhở (xem [treatment-schedule-design.md](treatment-schedule-design.md)). PHI không lặp ở đây |

*Ràng buộc CHECK (migration `20261111080000_AddProductSuggestionsAndRefineProducts`): `CK_Products_PhiDays_RequiredForMedicine` (`PhiDays IS NOT NULL OR MedicineType = 'Vật tư canh tác'`) và `CK_Products_Availability`. Cột `UsageProfile`: migration `20261116192621_AddProductUsageProfile`.*

#### 7. `DiseaseProducts` (Bảng trung gian: Bệnh $\leftrightarrow$ Thuốc đặc trị)
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `DiseaseId` | `INT` | PK, FK $\rightarrow$ Diseases | Mã bệnh |
| `ProductId` | `INT` | PK, FK $\rightarrow$ Products | Mã thuốc đặc trị tương ứng |

#### 8. `Users` (Người dùng: Nông dân & Quản trị viên)
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Mã tài khoản |
| `FullName` | `VARCHAR(100)` | NOT NULL | Họ và tên |
| `Email` | `VARCHAR(150)` | UNIQUE, NOT NULL | Email đăng nhập |
| `PasswordHash` | `VARCHAR(255)` | NOT NULL | Mật khẩu mã hóa BCrypt |
| `Role` | `VARCHAR(50)` | DEFAULT 'FARMER' | 'FARMER' \| 'EXPERT' \| 'ADMIN' (hằng số `UserRoles`) |
| `Phone` | `VARCHAR(20)` | NULL | Số điện thoại |

#### 9. `Orders` (Đơn hàng mua thuốc bảo vệ thực vật)
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Mã đơn hàng |
| `UserId` | `UUID` | FK $\rightarrow$ Users | Người đặt |
| `ReceiverName` | `TEXT` | NULL | Họ tên người nhận hàng tại vườn (API giới hạn 100 ký tự) |
| `Notes` | `TEXT` | NULL | Ghi chú giao hàng của nông dân |
| `TotalAmount` | `DECIMAL(12,2)` | NOT NULL | Tổng tiền thanh toán (tính chuẩn từ CSDL) |
| `PaymentMethod` | `VARCHAR(50)` | DEFAULT 'COD' | 'COD' \| 'VietQR' |
| `OrderStatus` | `VARCHAR(50)` | DEFAULT 'Pending' | 'Pending' \| 'Paid' \| 'Delivered' |
| `ShippingAddress` | `VARCHAR(255)` | NOT NULL | Địa chỉ nhận hàng tại vườn |
| `PhoneNumber` | `TEXT` | NOT NULL | Số di động liên hệ giao hàng (API kiểm tra định dạng `0[35789]` + 8 số) |

#### 10. `OrderItems` (Chi tiết từng món thuốc trong đơn)
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `SERIAL` | PK | Mã chi tiết |
| `OrderId` | `UUID` | FK $\rightarrow$ Orders | Thuộc đơn hàng nào |
| `ProductId` | `INT` | FK $\rightarrow$ Products | Mua loại thuốc nào |
| `Quantity` | `INT` | NOT NULL | Số lượng mua |
| `UnitPrice` | `DECIMAL(12,2)` | NOT NULL | Đơn giá tại thời điểm đặt |

#### 11. `ProductSuggestions` (Gợi ý vật tư trích xuất từ bài báo tri thức — Task-15 Phase 3)
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `SERIAL` | PK | Khóa chính tự tăng |
| `KnowledgeSourceId` | `UUID` | FK $\rightarrow$ KnowledgeSources | Mã đoạn văn bản nguồn chứa cụm từ gợi ý |
| `ModelClass` | `VARCHAR(100)` | INDEX, NOT NULL | Mã định danh lớp bệnh liên quan |
| `MentionText` | `VARCHAR(200)` | NOT NULL | Cụm từ vật tư, hoạt chất hoặc biện pháp xuất hiện nguyên văn |
| `Kind` | `VARCHAR(50)` | NOT NULL | Phân loại: 'CHEMICAL' \| 'BIOLOGICAL' \| 'SUPPLY' \| 'PRACTICE' |
| `Status` | `VARCHAR(50)` | DEFAULT 'PENDING' | Trạng thái xử lý: 'PENDING' \| 'LINKED' \| 'ADDED' \| 'DISMISSED' |
| `ProductId` | `INT` | NULL, FK $\rightarrow$ Products | Sản phẩm đã liên kết trong kho (nếu có) |
| `CreatedAt` | `TIMESTAMPTZ` | DEFAULT NOW() | Thời điểm tạo gợi ý |
| `ResolvedAt` | `TIMESTAMPTZ` | NULL | Thời điểm Admin xử lý giải quyết |

### Nhóm 4: Danh mục chất cấm (TASK-19, migration `20261118004715_AddBannedSubstances`)

Trạng thái cấm không lưu cứng: tính từ quyết định mới nhất (chưa xóa) có `EffectiveDate ≤ hôm nay (giờ VN)`, để thông tư mới có thể bỏ cấm / cấm lại mà vẫn giữ lịch sử.

#### Bảng `BannedSubstances`
| Cột | Kiểu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `INT` | PK, identity | |
| `CommonName` | `VARCHAR(200)` | NOT NULL, UNIQUE khi `IsDeleted = false` | Tên chung hoạt chất ("Carbofuran") |
| `Aliases` | `TEXT[]` | NOT NULL | Tên thương phẩm / cách viết khác ("furadan"), dùng để so khớp |
| `Category` | `VARCHAR(20)` | DEFAULT 'OTHER', CHECK | 'INSECTICIDE' \| 'FUNGICIDE' \| 'HERBICIDE' \| 'RODENTICIDE' \| 'OTHER' |
| `Note` | `TEXT` | NULL | |
| `CreatedAt`, `UpdatedAt`, `IsDeleted` | | | Xóa mềm (chất nhập nhầm) |

#### Bảng `BannedSubstanceDecisions`
| Cột | Kiểu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `INT` | PK, identity | |
| `BannedSubstanceId` | `INT` | FK → BannedSubstances (CASCADE), INDEX | |
| `Action` | `VARCHAR(10)` | NOT NULL, CHECK 'BAN' \| 'UNBAN' | Cấm / Bỏ cấm |
| `LegalDocument` | `VARCHAR(200)` | NOT NULL | Số hiệu văn bản ("Thông tư 75/2025/TT-BNNMT, Phụ lục II") |
| `EffectiveDate` | `DATE` | NULL | Ngày hiệu lực; NULL = đã hiệu lực, chưa ghi ngày |
| `SourceUrl` | `VARCHAR(1000)` | NULL | Link văn bản |
| `Note`, `CreatedBy`, `CreatedAt` | | | Người nhập (email Admin hoặc "admin-key" / "migration") |
| `IsDeleted` | `BOOLEAN` | | Gỡ quyết định nhập nhầm (giữ dấu vết) |

Dữ liệu khởi tạo trong migration: 31 hoạt chất Phụ lục II TT 75/2025/TT-BNNMT + paraquat, 2,4-D, chlorpyrifos, glyphosate (danh sách cũ, ghi chú cần bổ sung văn bản).

### Nhóm 5: Quy tắc cách dùng thuốc theo từng bệnh (`ProductUsageRules` — TASK-22)

Lưu trữ phiếu cách dùng và định lượng chi tiết cho từng cặp `(ProductId, DiseaseId)` phục vụ lập lịch phun thuốc (`CareSchedules`/`CareTasks`) của AI Agent.

#### Bảng `ProductUsageRules`
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `SERIAL` | PK | Khóa chính tự tăng |
| `ProductId` | `INT` | FK $\rightarrow$ Products (CASCADE), NOT NULL | Thuốc / vật tư áp dụng |
| `DiseaseId` | `INT` | FK $\rightarrow$ Diseases (SET NULL), NULL | Bệnh hại áp dụng (null = áp dụng mọi bệnh của cây) |
| `PlantName` | `VARCHAR(100)` | NULL | Tên loài cây trồng áp dụng |
| `Profile` | `jsonb` | NOT NULL | Cấu trúc `UsageProfile` (liều, lượng nước, cách phun, khoảng cách ngày, thời tiết...) |
| `ActionGroup` | `VARCHAR(20)` | NULL | Nhóm cơ chế tác động (FRAC / IRAC) để luân phiên thuốc chống kháng |
| `SourceUrl` | `VARCHAR(500)` | NULL | Link bài báo kỹ thuật hoặc nhãn thuốc tham khảo |
| `IsVerified` | `BOOLEAN` | DEFAULT FALSE | Trạng thái đã đối chiếu với nhãn thuốc bởi Admin (chỉ rule đã đối chiếu mới dùng lập lịch) |
| `VerifiedBy` | `VARCHAR(100)` | NULL | Email Admin thực hiện xác nhận đối chiếu |
| `VerifiedAt` | `TIMESTAMPTZ` | NULL | Thời điểm xác nhận đối chiếu |
| `CreatedAt` | `TIMESTAMPTZ` | DEFAULT NOW() | Thời điểm tạo |
| `UpdatedAt` | `TIMESTAMPTZ` | DEFAULT NOW() | Thời điểm cập nhật cuối (mỗi lần sửa tự reset `IsVerified = false`) |
| `IsDeleted` | `BOOLEAN` | DEFAULT FALSE | Xóa mềm quy tắc |

- **Chỉ mục duy nhất có điều kiện**: `IX_ProductUsageRules_ProductId_DiseaseId_PlantName` trên `("ProductId", "DiseaseId", "PlantName") WHERE "IsDeleted" = false`.

---


### Nhóm 6: Cẩm nang Bệnh học Biên tập (`HandbookDiseases` — TASK-27)

Lưu trữ bài viết cẩm nang bệnh học chuyên sâu do Admin / Kỹ sư BVTV biên tập chuẩn mực bằng Markdown và danh sách câu hỏi thường gặp (FAQ) dạng JSON, thay thế việc ghép nối đoạn trích rời rạc thô. Hỗ trợ vòng đời xuất bản và cơ chế cảnh báo lỗi thời khi nguồn trích dẫn tri thức bị thay đổi/bỏ duyệt.

#### Bảng `HandbookDiseases`
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `SERIAL` | PK | Khóa chính tự tăng |
| `DiseaseId` | `INT` | FK $\rightarrow$ Diseases (CASCADE), NOT NULL | Mã định danh bệnh học liên kết (1-1) |
| `ClassCode` | `VARCHAR(100)` | NOT NULL | Mã định danh chuẩn bệnh (38 lớp PlantVillage) |
| `ContentMarkdown` | `TEXT` | NOT NULL | Nội dung cẩm nang bệnh học biên tập bằng Markdown |
| `FaqJson` | `TEXT` | NULL | Danh sách FAQ thực tế lưu dạng JSON mảng `[{"question": "...", "answer": "..."}]` |
| `AuthorName` | `VARCHAR(200)` | NOT NULL | Tên kỹ sư BVTV / chuyên gia biên tập (mặc định: Ban Biên tập Kỹ thuật Lavitree) |
| `Status` | `VARCHAR(20)` | NOT NULL, DEFAULT 'DRAFT' | Trạng thái: `DRAFT` (Nháp), `PUBLISHED` (Đã xuất bản), `NEEDS_REVIEW` (Cần rà soát lại) |
| `ReviewReason` | `TEXT` | NULL | Lý do yêu cầu rà soát khi có đoạn trích tri thức nguồn bị xóa hoặc bỏ duyệt |
| `LastReviewedAt` | `TIMESTAMPTZ` | NULL | Thời điểm Admin xác nhận đã rà soát nội dung |
| `CreatedAt` | `TIMESTAMPTZ` | DEFAULT NOW() | Thời điểm tạo bài cẩm nang |
| `UpdatedAt` | `TIMESTAMPTZ` | DEFAULT NOW() | Thời điểm cập nhật cẩm nang lần cuối |

- **Chỉ mục duy nhất**: `IX_HandbookDiseases_ClassCode` (UNIQUE), `IX_HandbookDiseases_DiseaseId` (UNIQUE).

---

### Nhóm 7: Bộ nhớ Hội thoại Bền vững & Hồ sơ Nông dân (`ChatSessions`, `ChatMessages`, `FarmerProfiles` — TASK-14)

Phục vụ Persistent STM (lưu phiên chat qua khởi động lại / đa thiết bị cho người dùng đã đăng nhập; Khách vãng lai giữ nguyên trong RAM + `localStorage`), Context Compaction (`Summary`) và Farmer Profile LTM. Migration: `20261201185610_AddPersistentChatMemoryAndFarmerProfile`.

#### Bảng `ChatSessions`
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Khóa chính phiên chat |
| `ConversationId` | `VARCHAR(100)` | NOT NULL, UNIQUE (when `IsDeleted = false`) | Mã `conversation_id` đồng bộ với Agent Service (`conv-...`) |
| `UserId` | `UUID` | FK $\rightarrow$ Users (CASCADE), NOT NULL | Chủ sở hữu phiên chat (chống IDOR) |
| `Title` | `VARCHAR(200)` | NOT NULL, DEFAULT `'Cuộc trò chuyện mới'` | Tiêu đề ngắn hiển thị trên thanh lịch sử |
| `Summary` | `TEXT` | NULL | Bản tóm tắt ngữ cảnh có cấu trúc sau Context Compaction (bảo toàn ràng buộc PHI) |
| `DiseaseCode` | `VARCHAR(100)` | NULL | Mã bệnh đang theo dõi trong phiên |
| `Location` | `VARCHAR(120)` | NULL | Địa phương canh tác của phiên |
| `HarvestDaysLeft` | `INT` | NULL | Số ngày đến kỳ thu hoạch bảo thủ nhất ghi nhận trong phiên |
| `TurnCount` | `INT` | DEFAULT 0 | Tổng số lượt hỏi-đáp |
| `LastMessageAt` | `TIMESTAMPTZ` | NOT NULL | Thời điểm tin nhắn cuối cùng |
| `IsDeleted` | `BOOLEAN` | DEFAULT FALSE | Xóa mềm phiên chat |

- **Chỉ mục**: `UX_ChatSessions_ConversationId` (UNIQUE WHERE `"IsDeleted" = false`), `IX_ChatSessions_UserId_LastMessageAt`.

#### Bảng `ChatMessages`
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Khóa chính tin nhắn |
| `ChatSessionId` | `UUID` | FK $\rightarrow$ ChatSessions (CASCADE), NOT NULL | Phiên hội thoại chứa tin nhắn |
| `Role` | `VARCHAR(20)` | NOT NULL, CHECK (`'user'`, `'assistant'`) | Vai trò người gửi |
| `Content` | `TEXT` | NOT NULL | Nội dung tin nhắn |
| `MetadataJson` | `jsonb` | NULL | Lưu `trace_id`, `citations`, `reference_images`, `suggested_products`, `guardrail_triggered`, `is_offline_fallback` |
| `SequenceNumber` | `INT` | NOT NULL | Thứ tự tin nhắn tăng dần trong phiên |

- **Chỉ mục**: `IX_ChatMessages_Session_Seq` trên `("ChatSessionId", "SequenceNumber")`.

#### Bảng `FarmerProfiles`
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Khóa chính hồ sơ vườn |
| `UserId` | `UUID` | FK $\rightarrow$ Users (CASCADE), UNIQUE (when `IsDeleted = false`) | Chủ hồ sơ vườn (1-1 với `Users`) |
| `DefaultLocation` | `VARCHAR(120)` | NULL | Địa phương canh tác mặc định |
| `PrimaryCropsJson` | `jsonb` | NOT NULL, DEFAULT `'[]'` | Mảng tên cây trồng chính (vd: `["Cà chua", "Khoai tây"]`) |
| `IsVietGap` | `BOOLEAN` | DEFAULT FALSE | Canh tác theo tiêu chuẩn VietGAP |
| `IsOrganic` | `BOOLEAN` | DEFAULT FALSE | Ưu tiên biện pháp hữu cơ / sinh học |
| `FarmNotes` | `VARCHAR(500)` | NULL | Ghi chú thêm về quy mô / điều kiện vườn |

---

### Nhóm 8: Phê duyệt Phác đồ AI có Con người Giám sát (`ChatPlanApprovals` — TASK-36 / TASK-37 / DAY27)

Lưu trữ vòng đời phê duyệt phác đồ dự kiến (`[DRAFT_RECOMMENDATION]`) do Trợ lý AI Lavi đề xuất khi nông dân gửi yêu cầu Kỹ sư nông nghiệp xác nhận, kèm nhật ký kiểm toán append-only (`AuditLogJson`) và chống ghi đè đồng thời bằng cột hệ thống `xmin` của PostgreSQL. Migration: `20261206074540_AddChatPlanApprovals`.

#### Bảng `ChatPlanApprovals`
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Khóa chính phiếu phê duyệt phác đồ |
| `UserId` | `UUID` | FK $\rightarrow$ Users (CASCADE), NOT NULL | Nông dân gửi yêu cầu (chống IDOR) |
| `ConversationId` | `VARCHAR(100)` | NOT NULL | Mã `conversation_id` chứa tin nhắn nháp |
| `TraceId` | `VARCHAR(100)` | NOT NULL | Mã `trace_id` của lượt trả lời AI (liên kết `TASK-11` & chống gửi trùng atomic) |
| `DiseaseCode` | `VARCHAR(100)` | NULL | Mã bệnh ngữ cảnh đối chiếu từ `ChatMessages`/`ChatSessions` |
| `HarvestDaysLeft` | `INT` | NULL | Số ngày đến kỳ thu hoạch đối chiếu từ server để Kỹ sư kiểm tra chéo PHI |
| `Location` | `VARCHAR(120)` | NULL | Địa phương canh tác của vườn |
| `UserQuestion` | `TEXT` | NOT NULL | Câu hỏi gốc trích từ tin nhắn `user` liền trước trong `ChatMessages` |
| `DraftAnswer` | `TEXT` | NOT NULL | Nội dung phác đồ dự kiến trích nguyên bản từ tin nhắn `assistant` đã lưu |
| `FarmerNotes` | `VARCHAR(500)` | NULL | Ghi chú thêm của nông dân khi gửi yêu cầu |
| `Status` | `VARCHAR(20)` | NOT NULL, DEFAULT `'PENDING'`, CHECK (`PENDING`, `APPROVED`, `MODIFIED`, `REJECTED`) | Trạng thái phê duyệt hiện tại (chỉ duyệt 1 lần từ `PENDING`) |
| `ReviewerNotes` | `TEXT` | NULL | Nhận xét chuyên môn của Kỹ sư nông nghiệp |
| `RevisedAnswer` | `TEXT` | NULL | Phác đồ chính thức đã điều chỉnh (bắt buộc khi `Status = 'MODIFIED'`) |
| `ReviewedByUserId` | `UUID` | FK $\rightarrow$ Users (SET NULL), NULL | Mã tài khoản Kỹ sư/Admin phê duyệt |
| `ReviewedByName` | `VARCHAR(200)` | NULL | Họ tên Kỹ sư/Admin phê duyệt |
| `ReviewedAt` | `TIMESTAMPTZ` | NULL | Thời điểm hoàn tất phê duyệt |
| `AuditLogJson` | `jsonb` | NOT NULL, DEFAULT `'[]'` | Nhật ký kiểm toán append-only (`SUBMITTED` $\rightarrow$ `APPROVED` \| `MODIFIED` \| `REJECTED`) |
| `xmin` *(RowVersion)* | `xid` (system) | Concurrency Token | Khóa lạc quan của PostgreSQL chống mất dòng audit khi 2 kỹ sư duyệt đồng thời |
| `IsDeleted` | `BOOLEAN` | NOT NULL, DEFAULT FALSE | Xóa mềm phiếu phê duyệt |

- **Ràng buộc & Chỉ mục**:
  - `CK_ChatPlanApprovals_Status`
  - `UX_ChatPlanApprovals_User_Conv_Trace` (UNIQUE trên `("UserId", "ConversationId", "TraceId") WHERE "IsDeleted" = false`)
  - `IX_ChatPlanApprovals_Status_CreatedAt`, `IX_ChatPlanApprovals_User_Conversation`, `IX_ChatPlanApprovals_ReviewedByUserId`.

---

### Nhóm 9: Kế hoạch Chăm vườn Cá nhân (`CarePlans`, `CarePlanSteps`, `CarePlanRevisions`, `CarePlanProposals` — TASK-38 & TASK-39)

Lưu trữ kế hoạch chăm sóc theo từng cây hoặc lô của nông dân với ngày thu hoạch cụ thể (`DateOnly`), phục vụ tự tính `days_to_harvest`, `last_safe_spray_date`, chặn bước phun vi phạm PHI/thuốc cấm ở server, bơm ngữ cảnh kế hoạch cho Trợ lý Lavi, lưu lịch sử chỉnh sửa (Hoàn tác 1 bấm) và hàng đợi đề xuất thay đổi cần nông dân xác nhận. Migrations: `20261206092201_AddCarePlans`, `20261208155123_AddCarePlanRevisionsAndProposals`.

#### Bảng `CarePlans`
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Khóa chính kế hoạch chăm vườn |
| `UserId` | `UUID` | FK $\rightarrow$ Users (CASCADE), NOT NULL | Chủ sở hữu kế hoạch (tối đa 30 kế hoạch chưa xóa / user) |
| `Title` | `VARCHAR(120)` | NOT NULL | Tên lô/cây (vd: *"Cà chua lô A"*) |
| `PlantId` | `INT` | FK $\rightarrow$ PlantCategories (SET NULL), NULL | Loài cây trồng |
| `DiseaseCode` | `VARCHAR(100)` | NULL | Mã bệnh đang theo dõi (`Diseases.ClassCode`) |
| `Location` | `VARCHAR(120)` | NULL | Địa phương canh tác của lô cây |
| `HarvestDate` | `DATE` | NULL | Ngày thu hoạch dự kiến cụ thể (tính đếm ngược theo giờ VN UTC+7) |
| `Status` | `VARCHAR(20)` | NOT NULL, DEFAULT `'ACTIVE'`, CHECK (`ACTIVE`, `DONE`, `ARCHIVED`) | Trạng thái kế hoạch |
| `Notes` | `VARCHAR(1000)` | NULL | Ghi chú vườn |
| `LastConversationId` | `VARCHAR(100)` | NULL | Phiên chat gần nhất đã hỏi về kế hoạch |
| `xmin` *(RowVersion)* | `xid` (system) | Concurrency Token | Chống ghi đè đồng thời khi sửa trên 2 tab (`409 Conflict`) |
| `IsDeleted` | `BOOLEAN` | NOT NULL, DEFAULT FALSE | Xóa mềm kế hoạch |

- **Chỉ mục**: `IX_CarePlans_User_Status_UpdatedAt` trên `("UserId", "Status", "UpdatedAt")`, `IX_CarePlans_PlantId`.

#### Bảng `CarePlanSteps`
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Khóa chính bước thực hiện |
| `CarePlanId` | `UUID` | FK $\rightarrow$ CarePlans (CASCADE), NOT NULL | Thuộc kế hoạch nào (tối đa 40 bước / kế hoạch) |
| `StepOrder` | `INT` | NOT NULL | Thứ tự thực hiện |
| `StepType` | `VARCHAR(20)` | NOT NULL, DEFAULT `'CULTURAL'`, CHECK (`SPRAY`, `FERTILIZE`, `CULTURAL`, `RECHECK`, `HARVEST`, `NOTE`) | Loại bước (`FERTILIZE` = bón vật tư canh tác, TASK-49) |
| `Title` | `VARCHAR(200)` | NOT NULL | Nội dung bước |
| `ScheduledDate` | `DATE` | NULL | Ngày dự kiến thực hiện |
| `ProductId` | `INT` | FK $\rightarrow$ Products (SET NULL), NULL | Sản phẩm liên kết: thuốc BVTV cho `SPRAY`, vật tư canh tác cho `FERTILIZE` (TASK-49) |
| `DosageText` | `VARCHAR(300)` | NULL | Liều lượng tham khảo |
| `Status` | `VARCHAR(20)` | NOT NULL, DEFAULT `'TODO'`, CHECK (`TODO`, `DONE`, `SKIPPED`) | Trạng thái hoàn thành |
| `DoneAt` | `TIMESTAMPTZ` | NULL | Thời điểm đánh dấu hoàn thành |
| `TimeOfDay` | `VARCHAR(20)` | NULL, giá trị `SANG_SOM` / `CHIEU_MAT` (kiểm ở `CarePlanValidator`) | Buổi làm gợi ý *(TASK-49)* |
| `Notes` | `VARCHAR(500)` | NULL | Ghi chú bước |

- **Chỉ mục**: `IX_CarePlanSteps_Plan_Order` trên `("CarePlanId", "StepOrder")`, `IX_CarePlanSteps_ProductId`.

#### Bảng `CarePlanRevisions` *(TASK-39)*
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Khóa chính bản ghi lịch sử chỉnh sửa |
| `CarePlanId` | `UUID` | FK $\rightarrow$ CarePlans (CASCADE), NOT NULL | Kế hoạch bị tác động |
| `StepId` | `UUID` | NULL | Mã bước nếu thao tác ở cấp bước |
| `UserId` | `UUID` | FK $\rightarrow$ Users (CASCADE), NOT NULL | Chủ sở hữu kế hoạch |
| `ActorType` | `VARCHAR(16)` | NOT NULL, CHECK (`USER`, `LAVI`, `EXPERT`) | Tác nhân thực hiện |
| `ActorUserId` | `UUID` | NULL | Tài khoản thực hiện (nếu là người dùng/kỹ sư) |
| `Action` | `VARCHAR(32)` | NOT NULL, CHECK (`CREATE_PLAN`, `UPDATE_PLAN`, `DELETE_PLAN`, `ADD_STEP`, `UPDATE_STEP`, `DELETE_STEP`, `UNDO`) | Loại thao tác |
| `BeforeJson` | `jsonb` | NULL | Ảnh chụp trước khi sửa (phục vụ Hoàn tác) |
| `AfterJson` | `jsonb` | NULL | Ảnh chụp sau khi sửa |
| `Summary` | `VARCHAR(300)` | NOT NULL | Mô tả tiếng Việt hiển thị trên timeline Lịch sử |
| `TraceId` | `VARCHAR(64)` | NULL | Trace ID của lượt Agent (nếu do Lavi tạo) |
| `ConversationId` | `VARCHAR(100)` | NULL | Phiên chat phát sinh |
| `ProposalId` | `UUID` | NULL | Mã đề xuất nếu được áp dụng từ Nhóm B |
| `UndoneByRevisionId` | `UUID` | NULL | Mã bản ghi `UNDO` đã hoàn tác bản ghi này |
| `IdempotencyKey` | `VARCHAR(120)` | NULL | Khóa chống ghi trùng khi Agent retry (`edit:{trace_id}:{call_seq}`) |

- **Chỉ mục**: `IX_CarePlanRevisions_Plan_CreatedAt` trên `("CarePlanId", "CreatedAt")`, `IX_CarePlanRevisions_User_Trace`, `UX_CarePlanRevisions_User_IdempotencyKey` (UNIQUE filtered `WHERE "IdempotencyKey" IS NOT NULL`).

#### Bảng `CarePlanProposals` *(TASK-39)*
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Khóa chính đề xuất thay đổi Nhóm B |
| `UserId` | `UUID` | FK $\rightarrow$ Users (CASCADE), NOT NULL | Chủ sở hữu đề xuất |
| `CarePlanId` | `UUID` | FK $\rightarrow$ CarePlans (SET NULL), NULL | Kế hoạch mục tiêu (`NULL` nếu là `create_plan`) |
| `ConversationId` | `VARCHAR(100)` | NULL | Phiên chat tạo đề xuất |
| `TraceId` | `VARCHAR(64)` | NULL | Trace ID của lượt Agent |
| `Operations` | `jsonb` | NOT NULL | Danh sách thao tác JSON đã kiểm tra thử qua `CarePlanValidator` |
| `Summary` | `VARCHAR(300)` | NOT NULL | Tóm tắt tiếng Việt hiển thị trên thẻ đề xuất |
| `Status` | `VARCHAR(16)` | NOT NULL, DEFAULT `'PENDING'`, CHECK (`PENDING`, `APPLIED`, `DISMISSED`, `EXPIRED`, `FAILED`) | Trạng thái vòng đời đề xuất |
| `FailureReason` | `VARCHAR(500)` | NULL | Lý do thất bại nếu kiểm tra lại lúc Áp dụng không còn hợp lệ |
| `BasePlanXmin` | `xid` (uint) | NULL | `xmin` của `CarePlan` lúc tạo đề xuất (chống ghi đè `409 PLAN_CONFLICT`) |
| `ExpiresAt` | `TIMESTAMPTZ` | NOT NULL | Hạn hiệu lực của đề xuất (mặc định 7 ngày) |
| `ResolvedAt` | `TIMESTAMPTZ` | NULL | Thời điểm áp dụng / bỏ qua / hết hạn / lỗi |
| `IdempotencyKey` | `VARCHAR(120)` | NULL | Khóa chống tạo trùng (`proposal:{trace_id}:{call_seq}`) |
| `xmin` *(RowVersion)* | `xid` (system) | Concurrency Token | Chống bấm Áp dụng 2 lần đồng thời |

- **Chỉ mục**: `IX_CarePlanProposals_User_Status_CreatedAt`, `IX_CarePlanProposals_CarePlanId`, `IX_CarePlanProposals_User_Trace`, `UX_CarePlanProposals_User_IdempotencyKey` (UNIQUE filtered `WHERE "IdempotencyKey" IS NOT NULL`).

#### Bảng `CareSchedulePreferences` *(TASK-49)*
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `UserId` | `UUID` | PK, FK $\rightarrow$ Users (CASCADE) | Mỗi nông dân một dòng |
| `BusyWeekdays` | `INT` | NOT NULL, CHECK 0–127 | Bitmask thứ bận hằng tuần (bit0 = Thứ Hai … bit6 = Chủ nhật). API nhận / trả danh sách 1–7 |
| `MaxSpraysPerDay` | `INT` | NOT NULL, DEFAULT 1, CHECK 1–3 | Số lần phun tối đa mỗi ngày, tính trên mọi kế hoạch ACTIVE |
| `PreferredTimeOfDay` | `VARCHAR(20)` | NULL, CHECK `SANG_SOM` / `CHIEU_MAT` | Buổi ưu tiên (để trống = theo nhãn thuốc) |
| `UpdatedAt` | `TIMESTAMPTZ` | NOT NULL | Lần sửa cuối |

#### Bảng `CareScheduleBusyDates` *(TASK-49)*
| Cột (Column) | Kiểu dữ liệu | Ràng buộc | Mô tả |
|---|---|---|---|
| `Id` | `UUID` | PK | Khóa chính |
| `UserId` | `UUID` | FK $\rightarrow$ Users (CASCADE), NOT NULL | Chủ ngày bận |
| `Date` | `DATE` | NOT NULL | Ngày bận cụ thể (tối đa 60 ngày, không quá 1 năm tới) |
| `Note` | `VARCHAR(100)` | NULL | Ghi chú |
| `CreatedAt` | `TIMESTAMPTZ` | NOT NULL | Thời điểm tạo |

- **Chỉ mục**: `UX_CareScheduleBusyDates_User_Date` (UNIQUE trên `("UserId", "Date")`).
- **Migration**: `20261211131827_AddCareScheduler` (chỉ thêm bảng / cột và nới CHECK `StepType`; không xóa dữ liệu).

### Nhóm 10: Ca chuyên gia và nhật ký

#### Bảng `ExpertThreads`
Một lần nông dân hỏi chuyên gia. Gắn với một ca khám hoặc một câu trả lời của Lavi.

| Cột | Kiểu C# | Mô tả |
|---|---|---|
| `Id` | `Guid` | Khóa chính |
| `UserId` | `Guid` | Nông dân hỏi |
| `DiagnosisRecordId`, `PlanApprovalId` | `Guid?` | Nguồn của ca |
| `Status` | `string` | `WAITING`, `DISCUSSING`, `CLOSED` |
| `AssignedExpertId`, `AssignedAt` | `Guid?`, `DateTime?` | Chuyên gia đã nhận ca và lúc nhận |
| `FarmerLastReadAt`, `ExpertLastReadAt` | `DateTime?` | Mốc đã đọc của mỗi bên |
| `LastActivityAt` | `DateTime` | Lần hoạt động gần nhất |

#### Bảng `ExpertThreadMessages`
| Cột | Kiểu C# | Mô tả |
|---|---|---|
| `Id` | `long` | Khóa chính, tăng dần |
| `ThreadId` | `Guid` | Thuộc ca nào |
| `SenderUserId`, `SenderName`, `SenderRole` | `Guid?`, `string`, `string` | Người gửi, vai trò `FARMER` hoặc `EXPERT` |
| `Kind` | `string` | `TEXT`, `CONCLUSION`, `REOPENED` |
| `Body`, `ImageUrl` | `string`, `string?` | Nội dung và ảnh |
| `ClientId` | `string?` | Mã phía web để gửi lại không bị trùng |
| `ReplyToId` | `long?` | Tin được trích dẫn, phải cùng ca |
| `CreatedAt` | `DateTime` | Lúc gửi |

#### Bảng `AdminActionLogs`
Nhật ký thao tác quản trị: `ActorUserId` (ai làm), `Action` (việc gì), `TargetType` và `TargetId` (trên cái gì), `Summary`, `CreatedAt`. Dòng do chuyên gia tạo bắt đầu bằng `[Chuyên gia]`.

#### Bảng `VisionInferenceLogs`
Nhật ký mỗi lần nhận diện: `Outcome`, `Top1ClassCode`, `Confidence`, `EnergyScore`, `VegetationRatio`, `ConfusionGroup`, `ModelVersion`, `InferenceMs`, `TotalMs`, `ImageBytes`, `DiagnosisRecordId`, `ErrorCode`.

---

## 3. CHIẾN LƯỢC SEED DATA (NẠP DỮ LIỆU BAN ĐẦU)

Khi khởi động hệ thống lần đầu:
1. Nạp 14 loài cây vào bảng `PlantCategories`.
2. Nạp 38 lớp cây trồng & bệnh vào bảng `Diseases` (theo đúng `class_indices.json`).
3. Nạp 112 bài báo đã xác minh từ `KnowledgeSources_rows.csv` vào bảng `KnowledgeSources`.
4. Nạp danh mục thuốc đặc trị mẫu vào bảng `Products` và liên kết với `DiseaseProducts`.
