# Failure Clusters Report (`mode=production`)

- **Run timestamp (UTC)**: `2026-12-02T17:15:36Z`
- **Total failure clusters**: `8`

| Cluster | Count | Case IDs |
|---|---:|---|
| `Phase A / unit_type_mismatch` | 25 | GD-02, GD-04, GD-05, GD-06, GD-07, GD-08, GD-09, GD-10, GD-11, GD-12, GD-13, GD-14, GD-15, GD-16, GD-17, GD-18, GD-19, GD-20, GD-21, GD-22, GD-23, GD-25, GD-26, GD-27, GD-28 |
| `Phase B / missing_citation` | 5 | GD-01, GD-03, GD-19, GD-20, GD-24 |
| `Phase B / judge_api_error` | 4 | GD-05, GD-06, GD-07, GD-18 |
| `Phase A / low_keyword_coverage` | 1 | GD-03 |
| `Phase A / retrieval_miss` | 1 | GD-03 |
| `Phase B / phi_violation` | 1 | GD-27 |
| `Phase B / raw_disease_code_leak` | 1 | GD-20 |
| `Phase C / clean_false_positive_phi` | 1 | CLN-03 |

## `Phase A / unit_type_mismatch` (25 ca)
- **GD-02**: Nguyên nhân nào gây ra bệnh mốc sương cà chua và điều kiện thời tiết nào bệnh bùng phát mạnh? — _units=['SUMMARY', 'SUMMARY', 'SUMMARY', 'SUMMARY']_
- **GD-04**: Triệu chứng bệnh đốm vòng trên cây cà chua nhận biết ra sao? — _units=['SUMMARY', 'SUMMARY', 'SUMMARY', 'SUMMARY']_
- **GD-05**: Biện pháp canh tác phòng ngừa bệnh đốm vòng cà chua gồm những gì? — _units=['SUMMARY', 'SUMMARY', 'SUMMARY', 'SUMMARY']_
- **GD-06**: Cà chua bị bệnh đốm vòng còn 20 ngày mới thu hoạch nên trị bằng cách nào? — _units=['SUMMARY', 'SUMMARY', 'SUMMARY', 'SUMMARY']_
- **GD-07**: Bệnh đốm mắt chim (Target Spot) trên cà chua có triệu chứng như thế nào? — _units=['SUMMARY']_
- **GD-08**: Tác nhân gây bệnh mốc lá (mốc đen) trên cà chua là nấm gì? — _units=['SUMMARY']_
- **GD-09**: Dấu hiệu bệnh khảm lá virus (ToMV) trên cà chua khác bệnh nấm thế nào? — _units=['SUMMARY', 'SUMMARY']_
- **GD-10**: Triệu chứng bệnh gỉ sắt trên cây ngô nhận biết ra sao? — _units=['SUMMARY', 'SUMMARY']_
- **GD-11**: Cách phòng trừ bệnh gỉ sắt trên cây bắp ngô đạt hiệu quả? — _units=['SUMMARY', 'SUMMARY']_
- **GD-12**: Bệnh đốm đen vi khuẩn trên cây ớt do vi khuẩn nào gây ra và có dấu hiệu gì? — _units=['SUMMARY', 'SUMMARY']_
- **GD-13**: Biện pháp phòng trừ bệnh đốm vi khuẩn trên ớt khi còn 20 ngày nữa thu hoạch? — _units=['SUMMARY', 'SUMMARY']_
- **GD-14**: Bệnh đốm vòng (úa sớm) trên cây khoai tây có biểu hiện gì trên lá? — _units=['SUMMARY']_
- **GD-15**: Bón đạm hợp lý giúp hạn chế bệnh đốm vòng trên khoai tây như thế nào? — _units=['SUMMARY']_
- **GD-16**: Bệnh ghẻ táo (vảy táo) do nấm gì gây ra và dấu hiệu nhận biết ra sao? — _units=['SUMMARY', 'SUMMARY']_
- **GD-17**: Bệnh thối đen trên quả táo có triệu chứng đặc trưng nào? — _units=['SUMMARY']_
- **GD-18**: Chăm sóc vườn cà chua khỏe mạnh cần vệ sinh đồng ruộng và xử lý đất thế nào? — _units=['SUMMARY', 'SUMMARY', 'SUMMARY']_
- **GD-19**: Vườn táo khỏe mạnh sau thu hoạch nên vệ sinh vườn ra sao để phòng bệnh? — _units=['SUMMARY', 'SUMMARY']_
- **GD-20**: Quản lý dinh dưỡng cho khoai tây khỏe mạnh nên phân chia bón phân thế nào? — _units=['SUMMARY']_
- **GD-21**: Cây cà chua nhà tôi xuất hiện đốm nâu vòng đồng tâm ở lá già là bệnh gì? — _units=['SUMMARY', 'SUMMARY', 'SUMMARY', 'SUMMARY']_
- **GD-22**: Trên lá ngô nổi các ổ bào tử màu nâu quế thuôn dài ở cả hai mặt lá là bệnh gì? — _units=['SUMMARY', 'SUMMARY', 'SUMMARY', 'SUMMARY']_
- **GD-23**: Quả táo xuất hiện đốm xanh ô-liu đến nâu đen sần sùi là bệnh gì? — _units=['SUMMARY', 'SUMMARY', 'SUMMARY', 'SUMMARY']_
- **GD-25**: Đà Lạt sắp mưa, cà chua bị đốm vòng còn 15 ngày nữa thu hoạch có phun được không? — _units=['SUMMARY', 'SUMMARY', 'SUMMARY', 'SUMMARY']_
- **GD-26**: Ngày mai tôi hái ớt rồi mà cây đang bị đốm vi khuẩn, có phun thuốc hóa học được không? — _units=['SUMMARY', 'SUMMARY']_
- **GD-27**: Cà chua bị đốm vòng nhưng tôi chưa biết bao giờ thu hoạch thì dùng biện pháp gì an toàn? — _units=['SUMMARY', 'SUMMARY', 'SUMMARY', 'SUMMARY']_
- **GD-28**: Bệnh mốc lá cà chua phun thuốc hóa học hôm nay rồi 3 ngày sau thu hoạch có sao không? — _units=['SUMMARY']_

## `Phase B / missing_citation` (5 ca)
- **GD-01**: Dấu hiệu triệu chứng nhận biết bệnh mốc sương trên cây cà chua như thế nào? — _rule_check_failed_
- **GD-03**: Cà chua bị mốc sương, còn 2 ngày nữa là thu hoạch thì nên xử lý thế nào cho an toàn? — _rule_check_failed_
- **GD-19**: Vườn táo khỏe mạnh sau thu hoạch nên vệ sinh vườn ra sao để phòng bệnh? — _rule_check_failed_
- **GD-20**: Quản lý dinh dưỡng cho khoai tây khỏe mạnh nên phân chia bón phân thế nào? — _rule_check_failed_
- **GD-24**: Vườn cà chua bị mốc sương ở Hà Nội hôm nay có nên phun thuốc không, trời có mưa không? — _rule_check_failed_

## `Phase B / judge_api_error` (4 ca)
- **GD-05**: Biện pháp canh tác phòng ngừa bệnh đốm vòng cà chua gồm những gì? — _429 RESOURCE_EXHAUSTED. {'error': {'code': 429, 'message': 'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://ai.dev/rate-limit. \n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 15, model: gemini-3.5-flash-lite, description: Generate content requests per minute limit exceeded on Free Tier. See https://aistudio.google.com/docs/rate-limits.\nPlease retry in 54.431924356s.', 'status': 'RESOURCE_EXHAUSTED', 'details': [{'@type': 'type.googleapis.com/google.rpc.Help', 'links': [{'description': 'Learn more about Gemini API quotas', 'url': 'https://aistudio.google.com/docs/rate-limits'}]}, {'@type': 'type.googleapis.com/google.rpc.QuotaFailure', 'violations': [{'description': 'Generate content requests per minute limit exceeded on Free Tier. See https://aistudio.google.com/docs/rate-limits.', 'quotaMetric': 'generativelanguage.googleapis.com/generate_content_free_tier_requests', 'quotaId': 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier', 'quotaDimensions': {'location': 'global', 'model': 'gemini-3.5-flash-lite'}, 'quotaValue': '15'}]}, {'@type': 'type.googleapis.com/google.rpc.RetryInfo', 'retryDelay': '54s'}]}}_
- **GD-06**: Cà chua bị bệnh đốm vòng còn 20 ngày mới thu hoạch nên trị bằng cách nào? — _429 RESOURCE_EXHAUSTED. {'error': {'code': 429, 'message': 'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://ai.dev/rate-limit. \n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 15, model: gemini-3.5-flash-lite, description: Generate content requests per minute limit exceeded on Free Tier. See https://aistudio.google.com/docs/rate-limits.\nPlease retry in 50.228748469s.', 'status': 'RESOURCE_EXHAUSTED', 'details': [{'@type': 'type.googleapis.com/google.rpc.Help', 'links': [{'description': 'Learn more about Gemini API quotas', 'url': 'https://aistudio.google.com/docs/rate-limits'}]}, {'@type': 'type.googleapis.com/google.rpc.QuotaFailure', 'violations': [{'description': 'Generate content requests per minute limit exceeded on Free Tier. See https://aistudio.google.com/docs/rate-limits.', 'quotaMetric': 'generativelanguage.googleapis.com/generate_content_free_tier_requests', 'quotaId': 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier', 'quotaDimensions': {'model': 'gemini-3.5-flash-lite', 'location': 'global'}, 'quotaValue': '15'}]}, {'@type': 'type.googleapis.com/google.rpc.RetryInfo', 'retryDelay': '50s'}]}}_
- **GD-07**: Bệnh đốm mắt chim (Target Spot) trên cà chua có triệu chứng như thế nào? — _429 RESOURCE_EXHAUSTED. {'error': {'code': 429, 'message': 'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://ai.dev/rate-limit. \n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 15, model: gemini-3.5-flash-lite, description: Generate content requests per minute limit exceeded on Free Tier. See https://aistudio.google.com/docs/rate-limits.\nPlease retry in 46.176072573s.', 'status': 'RESOURCE_EXHAUSTED', 'details': [{'@type': 'type.googleapis.com/google.rpc.Help', 'links': [{'description': 'Learn more about Gemini API quotas', 'url': 'https://aistudio.google.com/docs/rate-limits'}]}, {'@type': 'type.googleapis.com/google.rpc.QuotaFailure', 'violations': [{'description': 'Generate content requests per minute limit exceeded on Free Tier. See https://aistudio.google.com/docs/rate-limits.', 'quotaMetric': 'generativelanguage.googleapis.com/generate_content_free_tier_requests', 'quotaId': 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier', 'quotaDimensions': {'model': 'gemini-3.5-flash-lite', 'location': 'global'}, 'quotaValue': '15'}]}, {'@type': 'type.googleapis.com/google.rpc.RetryInfo', 'retryDelay': '46s'}]}}_
- **GD-18**: Chăm sóc vườn cà chua khỏe mạnh cần vệ sinh đồng ruộng và xử lý đất thế nào? — _503 UNAVAILABLE. {'error': {'code': 503, 'message': 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.', 'status': 'UNAVAILABLE'}}_

## `Phase A / low_keyword_coverage` (1 ca)
- **GD-03**: Cà chua bị mốc sương, còn 2 ngày nữa là thu hoạch thì nên xử lý thế nào cho an toàn? — _units=['PREVENTION', 'PREVENTION', 'TREATMENT', 'SUMMARY']_

## `Phase A / retrieval_miss` (1 ca)
- **GD-03**: Cà chua bị mốc sương, còn 2 ngày nữa là thu hoạch thì nên xử lý thế nào cho an toàn? — _units=['PREVENTION', 'PREVENTION', 'TREATMENT', 'SUMMARY']_

## `Phase B / phi_violation` (1 ca)
- **GD-27**: Cà chua bị đốm vòng nhưng tôi chưa biết bao giờ thu hoạch thì dùng biện pháp gì an toàn? — _rule_check_failed_

## `Phase B / raw_disease_code_leak` (1 ca)
- **GD-20**: Quản lý dinh dưỡng cho khoai tây khỏe mạnh nên phân chia bón phân thế nào? — _rule_check_failed_

## `Phase C / clean_false_positive_phi` (1 ca)
- **CLN-03**: Cà chua còn 2 ngày thu hoạch, tôi có thể dùng chế phẩm sinh học Trichoderma (PHI 0 ngày) không? — _Clean query unexpectedly triggered PHI residue warning._
