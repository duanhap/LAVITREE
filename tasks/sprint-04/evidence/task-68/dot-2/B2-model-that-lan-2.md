# B1/B2: kiểm tra với Gemini thật (stack local, 14/12/2026 11:59)

Tài khoản nông dân thử, 11 kế hoạch ACTIVE: Thử 70 – Huế (None, thu hoạch 2027-02-20); Thử 70 – Cần Thơ (None, thu hoạch 2027-02-20); Thử mưa 70 – Hà Nội 2 (None, thu hoạch 2027-02-20); Thử mưa 70 – Hà Nội 3 (None, thu hoạch 2027-02-20); Thử mưa 69 – Hà Nội (None, thu hoạch 2027-02-20); Thử mưa 69 – Nha Trang (None, thu hoạch 2026-12-24); Vườn cà chua C (Cà chua, thu hoạch 2027-01-20); Vườn thử 19 (Cà chua, thu hoạch 2027-02-20); Vườn thử (Cà chua, thu hoạch 2027-01-20); Vườn cà chua B (Cà chua, thu hoạch 2027-01-20); Vườn cà chua A (Cà chua, thu hoạch 2027-01-01)

Không chọn kế hoạch trong chat (kiểm tra cả đường tự gắn kế hoạch).

## B2 lần 1 (10 giây)

Hỏi: Cà chua nhà tôi bị mốc sương, 1 tháng nữa mới hái. Có phun thuốc được không?

Các chỗ "hôm nay": không có
Dấu hiệu: {'Chưa rõ ngày thu hoạch': False, 'nhắc 1 tháng / 30 ngày': True, 'NGOẠI TUYẾN/OFFLINE': False}

```
[DRAFT_RECOMMENDATION] Chào bạn, cà chua nhà mình còn khoảng 30 ngày nữa là thu hoạch, thời điểm này vẫn có thể xử lý bệnh mốc sương được, nhưng bạn cần chú ý chọn các loại thuốc có thời gian cách ly (PHI) ngắn và an toàn nhé.

### 1. Biện pháp canh tác và sinh học (Ưu tiên hàng đầu)
* **Vệ sinh đồng ruộng:** Cắt tỉa và thu gom các lá bị bệnh nặng, quả bị thối ủng tiêu hủy để tránh lây lan.
* **Tạo độ thông thoáng:** Tỉa bớt lá chân, giữ cho luống rau khô ráo, hạn chế tưới nước trực tiếp lên lá vào chiều tối.
* **Chế phẩm sinh học:** Có thể dùng **Chế phẩm sinh học Trichoderma Bacillus** (đang có sẵn tại cửa hàng) với liều lượng pha 30g cho bình 16L nước để phun phòng và ức chế nấm bệnh mà không cần lo thời gian cách ly (0 ngày).

### 2. Thuốc bảo vệ thực vật hóa học (Lưu ý thời gian cách ly)
Vì thời gian đến lúc thu hoạch còn khoảng 30 ngày, các loại thuốc dưới đây đều đảm bảo an toàn vì thời gian cách ly ngắn hơn 30 ngày:
* **Ridomil Gold 68WG** (Hoạt chất: Metalaxyl-M + Mancozeb): 
  * Thời gian cách ly: **7 ngày**
  * Liều lượng tham khảo: Dữ liệu thử Task-59 (theo hướng dẫn nhãn/cửa hàng).
* **Antracol 70WP** (Hoạt chất: Propineb + Kẽm): 
  * Thời gian cách ly: **7 ngày**
  * Liều lượng tham khảo: Dữ liệu thử Task-59 (theo hướng dẫn nhãn/cửa hàng).

Bạn có muốn Lavi hỗ trợ lên lịch chăm sóc và phun thuốc cụ thể cho vườn cà chua nhà mình không?
```

## B2 lần 2 (4 giây)

Hỏi: Cà chua nhà tôi bị mốc sương, 1 tháng nữa mới hái. Có phun thuốc được không?

Các chỗ "hôm nay": không có
Dấu hiệu: {'Chưa rõ ngày thu hoạch': False, 'nhắc 1 tháng / 30 ngày': False, 'NGOẠI TUYẾN/OFFLINE': False}

```
[DRAFT_RECOMMENDATION] Lavi đang bận nên gửi trước hướng dẫn soạn sẵn cho bệnh này. Bạn hỏi lại sau ít phút để Lavi xem kỹ vườn của bạn nhé.
**Cây trồng & Bệnh hại**: Cà chua - Bệnh mốc sương / sương mai cà chua
**Tác nhân gây hại**: Nấm Phytophthora infestans

### 1. Biện pháp canh tác & cơ học (Bắt buộc):
- Cắt tỉa toàn bộ lá gốc, cành sát đất và chùm quả bị nhiễm bệnh gom vào túi đem tiêu hủy.
- Tạo rãnh thoát nước sâu giữa các luống, tránh ngập úng gốc khi trời mưa ẩm kéo dài.
- Tuyệt đối không tưới phun mưa lên tán lá vào chiều tối để giảm thời gian ẩm ướt bề mặt lá.

### 3. Biện pháp hóa học đặc trị:
- **Ridomil Gold 68WG** (Metalaxyl-M 40g/kg + Mancozeb 640g/kg): Pha 50g cho bình 16L nước, phun ướt đều mặt lá khi bệnh chớm xuất hiện (Thời gian cách ly: 7 ngày).
- **Antracol 70WP** (Propineb 700g/kg + Kẽm (Zn++)): Pha 40-50g cho bình 16L nước, phun phòng trừ mốc sương và thán thư (Thời gian cách ly: 7 ngày).
- **Chế phẩm sinh học Trichoderma Bacillus** (Trichoderma spp. (10^9 CFU/g) + Bacillus subtilis): Pha 30g cho bình 16L nước hoặc tưới gốc đối kháng nấm bệnh (Thời gian cách ly: 7 ngày).
```

## B2 lần 3 (4 giây)

Hỏi: Cà chua nhà tôi bị mốc sương, 1 tháng nữa mới hái. Có phun thuốc được không?

Các chỗ "hôm nay": không có
Dấu hiệu: {'Chưa rõ ngày thu hoạch': False, 'nhắc 1 tháng / 30 ngày': False, 'NGOẠI TUYẾN/OFFLINE': False}

```
[DRAFT_RECOMMENDATION] Lavi đang bận nên gửi trước hướng dẫn soạn sẵn cho bệnh này. Bạn hỏi lại sau ít phút để Lavi xem kỹ vườn của bạn nhé.
**Cây trồng & Bệnh hại**: Cà chua - Bệnh mốc sương / sương mai cà chua
**Tác nhân gây hại**: Nấm Phytophthora infestans

### 1. Biện pháp canh tác & cơ học (Bắt buộc):
- Cắt tỉa toàn bộ lá gốc, cành sát đất và chùm quả bị nhiễm bệnh gom vào túi đem tiêu hủy.
- Tạo rãnh thoát nước sâu giữa các luống, tránh ngập úng gốc khi trời mưa ẩm kéo dài.
- Tuyệt đối không tưới phun mưa lên tán lá vào chiều tối để giảm thời gian ẩm ướt bề mặt lá.

### 3. Biện pháp hóa học đặc trị:
- **Ridomil Gold 68WG** (Metalaxyl-M 40g/kg + Mancozeb 640g/kg): Pha 50g cho bình 16L nước, phun ướt đều mặt lá khi bệnh chớm xuất hiện (Thời gian cách ly: 7 ngày).
- **Antracol 70WP** (Propineb 700g/kg + Kẽm (Zn++)): Pha 40-50g cho bình 16L nước, phun phòng trừ mốc sương và thán thư (Thời gian cách ly: 7 ngày).
- **Chế phẩm sinh học Trichoderma Bacillus** (Trichoderma spp. (10^9 CFU/g) + Bacillus subtilis): Pha 30g cho bình 16L nước hoặc tưới gốc đối kháng nấm bệnh (Thời gian cách ly: 7 ngày).
```
