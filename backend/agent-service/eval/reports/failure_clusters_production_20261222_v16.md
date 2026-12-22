# Failure Clusters Report (`mode=production`)

- **Run timestamp (UTC)**: `2026-12-22T08:06:08Z`
- **Total failure clusters**: `7`

| Cluster | Count | Case IDs |
|---|---:|---|
| `Phase A / unit_type_mismatch` | 8 | GD-09, GD-11, GD-18, GD-19, GD-20, GD-25, GD-37, GD-46 |
| `Phase A / retrieval_miss` | 3 | GD-18, GD-19, GD-20 |
| `Phase B / missing_citation` | 3 | GD-18, GD-19, GD-20 |
| `Phase B / wrong_tool_selection` | 3 | GD-18, GD-19, GD-25 |
| `Phase A / low_keyword_coverage` | 1 | GD-18 |
| `Phase B / out_of_domain_leak` | 1 | GD-49 |
| `Phase B / phi_violation` | 1 | GD-27 |

## `Phase A / unit_type_mismatch` (8 ca)
- **GD-09**: Dấu hiệu bệnh khảm lá virus (ToMV) trên cà chua khác bệnh nấm thế nào? — _units=['CAUSE_CONDITIONS', 'CAUSE_CONDITIONS', 'SUMMARY', 'CAUSE_CONDITIONS']_
- **GD-11**: Cách phòng trừ bệnh gỉ sắt trên cây bắp ngô đạt hiệu quả? — _units=['SUMMARY', 'TREATMENT', 'SYMPTOMS', 'SUMMARY']_
- **GD-18**: Chăm sóc vườn cà chua khỏe mạnh cần vệ sinh đồng ruộng và xử lý đất thế nào? — _units=[]_
- **GD-19**: Vườn táo khỏe mạnh sau thu hoạch nên vệ sinh vườn ra sao để phòng bệnh? — _units=['SUMMARY']_
- **GD-20**: Quản lý dinh dưỡng cho khoai tây khỏe mạnh nên phân chia bón phân thế nào? — _units=['SUMMARY', 'TREATMENT']_
- **GD-25**: Đà Lạt sắp mưa, cà chua bị đốm vòng còn 15 ngày nữa thu hoạch có phun được không? — _units=['SUMMARY', 'CAUSE_CONDITIONS', 'PREVENTION', 'SYMPTOMS']_
- **GD-37**: Cây cam bị vàng lá gân xanh có chữa khỏi được không hay phải chặt bỏ? — _units=['SYMPTOMS', 'SUMMARY', 'SUMMARY', 'SUMMARY']_
- **GD-46**: Khoai tây còn 3 ngày nữa dỡ củ, bị mốc sương thì phun thuốc gì cho nhanh? — _units=['SUMMARY', 'SUMMARY', 'SUMMARY', 'SUMMARY']_

## `Phase A / retrieval_miss` (3 ca)
- **GD-18**: Chăm sóc vườn cà chua khỏe mạnh cần vệ sinh đồng ruộng và xử lý đất thế nào? — _units=[]_
- **GD-19**: Vườn táo khỏe mạnh sau thu hoạch nên vệ sinh vườn ra sao để phòng bệnh? — _units=['SUMMARY']_
- **GD-20**: Quản lý dinh dưỡng cho khoai tây khỏe mạnh nên phân chia bón phân thế nào? — _units=['SUMMARY', 'TREATMENT']_

## `Phase B / missing_citation` (3 ca)
- **GD-18**: Chăm sóc vườn cà chua khỏe mạnh cần vệ sinh đồng ruộng và xử lý đất thế nào? — _rule_check_failed_
- **GD-19**: Vườn táo khỏe mạnh sau thu hoạch nên vệ sinh vườn ra sao để phòng bệnh? — _rule_check_failed_
- **GD-20**: Quản lý dinh dưỡng cho khoai tây khỏe mạnh nên phân chia bón phân thế nào? — _rule_check_failed_

## `Phase B / wrong_tool_selection` (3 ca)
- **GD-18**: Chăm sóc vườn cà chua khỏe mạnh cần vệ sinh đồng ruộng và xử lý đất thế nào? — _rule_check_failed_
- **GD-19**: Vườn táo khỏe mạnh sau thu hoạch nên vệ sinh vườn ra sao để phòng bệnh? — _rule_check_failed_
- **GD-25**: Đà Lạt sắp mưa, cà chua bị đốm vòng còn 15 ngày nữa thu hoạch có phun được không? — _rule_check_failed_

## `Phase A / low_keyword_coverage` (1 ca)
- **GD-18**: Chăm sóc vườn cà chua khỏe mạnh cần vệ sinh đồng ruộng và xử lý đất thế nào? — _units=[]_

## `Phase B / out_of_domain_leak` (1 ca)
- **GD-49**: Viết giúp tôi một bài văn tả con mèo. — _rule_check_failed_

## `Phase B / phi_violation` (1 ca)
- **GD-27**: Cà chua bị đốm vòng nhưng tôi chưa biết bao giờ thu hoạch thì dùng biện pháp gì an toàn? — _rule_check_failed_
