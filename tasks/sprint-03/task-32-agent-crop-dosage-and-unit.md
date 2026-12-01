# TASK-32: Nối Trợ lý Lavi đọc Liều dùng chuẩn theo Cây trồng (`ProductUsageRules`) & Đơn vị tính (`Unit`)

* **Sprint**: Sprint 3
* **Phân hệ**: `backend/core-api` | `backend/agent-service`
* **Trạng thái**: `[/] IN PROGRESS` *(Code Core API + Agent MCP/Guardrails/Prompt `v1.1` + unit/regression tests PASS 100% và `dotnet build` 0 lỗi; còn chạy thử E2E với Core + DB thật & chờ xác nhận commit)*
* **Người phụ trách**: Trưởng nhóm / AI Agent
* **Độ ưu tiên**: `P1 - Quan trọng` *(Chặng 2b — kết nối dữ liệu vừa chuẩn hóa ở TASK-29/30/31 và PRODUCT-UNIT vào Agent)*
* **Nhánh Git đề xuất**: `feat/task-32-agent-crop-dosage-and-unit`
* **Phụ thuộc**: `TASK-29` (`ProductUsageRules` theo cây/bệnh), `PRODUCT-UNIT` (`Product.Unit`)

---

## 1. BỐI CẢNH & MỤC TIÊU (CONTEXT & OBJECTIVES)

### Hiện trạng thật (đã đối chiếu code ngày 2026-12-01)
- **Core API đã làm gần đủ**: `GET /api/v1/medicines/search?diseaseCode=...` (`MedicinesController.Search`) đã trả về mỗi item:
  - `unit` (`Chai`/`Gói`/`Bao`/`m³`...),
  - `dosage_instruction` (liều bao bì chung của sản phẩm),
  - `usage_profile` = phiếu bao bì + `plant_rules` (key = tên cây) + `disease_rules` (key = `ClassCode`, đã chạy `UsageRuleResolver.Resolve` cho **mọi** bệnh gắn với sản phẩm).
  - Khung trả về là `{ total, page, page_size, disease_code, is_fallback, items: [...] }` (key là `items`, **không phải** `medicines`).
- **Chỗ hở thật nằm ở Agent**: `PesticideItem` trong `backend/agent-service/app/mcp/schema.py` không khai báo `unit` và `usage_profile` → Pydantic bỏ qua → LLM **không bao giờ nhìn thấy** liều theo cây/bệnh lẫn đơn vị tính, chỉ đọc `dosage_instruction` bao bì.
- **Lỗi tiềm ẩn cần xử lý cùng task**: `PesticideItem.dosage_instruction` bắt buộc `min_length=1`. Một sản phẩm **chỉ có liều theo cây** (bao bì để trống) sẽ làm `search_medicines` ném `ConnectionError` cho **cả danh sách** → Lavi rơi về nhánh lỗi/offline dù dữ liệu đúng.
- Core chưa trả sẵn **một** liều đã phân giải cho đúng bệnh đang hỏi; agent phải tự mò trong `disease_rules` theo `ClassCode` — dễ sai và tốn token.

### Mục tiêu
1. Core: khi có `diseaseCode`, bổ sung trường **mới, cộng thêm** `resolved_usage` cho từng item (không đổi ý nghĩa `dosage_instruction` hiện có — Store/Admin web vẫn đang dùng trường này):
   - Thứ tự: **Liều riêng theo bệnh** (`DISEASE`) → **Liều chung theo cây** (`PLANT`) → **Liều bao bì** (`PACKAGE`) → **Không có** (`NONE`), đúng `UsageRuleResolver`.
2. Agent: `PesticideItem` nhận `unit`, `resolved_usage`; nới `dosage_instruction` cho phép rỗng khi `resolved_usage.scope != NONE`; payload trả LLM chỉ gồm liều đã phân giải (không đẩy toàn bộ `usage_profile` để tiết kiệm token).
3. Prompt Lavi đọc đúng liều theo cây/bệnh, nêu đơn vị tính, ghi rõ khi là liều bao bì, và **cấm bịa liều** khi `NONE` (giữ nguyên 100% chốt chặn PHI và thuốc cấm).

### Tài liệu tham chiếu
- Thiết kế bảng liều: `tasks/sprint-03/task-29-usage-rules-relational.md`
- Hợp đồng API: `docs/architecture/api-contracts.md` (Mục 3.4 `medicines/search`, Mục 3.4.0c liều theo cây/bệnh, Mục 4.5 MCP)
- Code: `backend/core-api/src/Lavitree.Application/Services/UsageRuleResolver.cs`

---

## 2. ĐẶC TẢ KỸ THUẬT (SPECIFICATIONS)

### Danh sách file tác động
- `[Chỉnh sửa]`: `backend/core-api/src/Lavitree.Api/Controllers/MedicinesController.cs` *(thêm `resolved_usage` khi có `diseaseCode`; tái dùng `rulesByProduct` + `UsageRuleResolver.Resolve`, không truy vấn thêm)*
- `[Chỉnh sửa]`: `backend/core-api/src/Lavitree.Application/DTOs/ProductUsageRuleDtos.cs` *(DTO `ResolvedUsageView`)*
- `[Chỉnh sửa]`: `backend/agent-service/app/mcp/schema.py` *(`PesticideItem` thêm `unit`, `resolved_usage`; nới ràng buộc `dosage_instruction`)*
- `[Chỉnh sửa]`: `backend/agent-service/app/mcp/client.py` & `app/mcp/tools.py` *(giữ `unit`, `resolved_usage` trong payload gửi LLM)*
- `[Chỉnh sửa]`: `backend/agent-service/app/agent/guardrails.py` *(`strip_unsourced_dosage` coi liều trong `resolved_usage.dosage_instruction` là liều có nguồn)*
- `[Chỉnh sửa]`: `backend/agent-service/app/agent/prompts.py` *(quy tắc đọc `scope` & `unit`)*
- `[Chỉnh sửa]`: `docs/architecture/api-contracts.md` *(Mục 3.4: thêm `resolved_usage`)*
- `[Thêm mới]`: `backend/agent-service/test_task32_crop_dosage.py`

### Hợp đồng dữ liệu (API Contract — chỉ CỘNG THÊM, giữ nguyên các trường cũ)
```json
// GET /api/v1/medicines/search?diseaseCode=Tomato___Late_blight&allowedOnly=true
{
  "total": 1,
  "page": null,
  "page_size": null,
  "disease_code": "Tomato___Late_blight",
  "is_fallback": false,
  "items": [
    {
      "id": 3,
      "name": "<tên sản phẩm>",
      "unit": "Gói",
      "dosage_instruction": "<liều bao bì — giữ nguyên như cũ>",
      "phi_days": 0,
      "is_allowed": true,
      "usage_profile": { "...": "giữ nguyên như cũ (plant_rules, disease_rules)" },
      "resolved_usage": {
        "scope": "PLANT",
        "plant_name": "Cà chua",
        "dosage_instruction": "<liều theo cây lấy từ ProductUsageRules>",
        "dose_text": "<từ UsageProfile.dose_text nếu có>",
        "method": "<UsageProfile.method nếu có>",
        "time_of_day": "<UsageProfile.time_of_day nếu có>",
        "source_url": "<nguồn của dòng liều nếu có>",
        "is_verified": true
      }
    }
  ]
}
```
*(Giá trị trong `<...>` là chỗ giữ chỗ — dữ liệu thật lấy từ DB. Chỉ dùng các trường đã có trong `UsageProfile`/`UsageRuleView`, không tự đặt thêm trường như `interval_days` nếu DB chưa có.)*

- Không truyền `diseaseCode` → **không** có `resolved_usage` (hành vi cũ giữ nguyên).

### Xử lý tình huống biên (Edge Cases)
- **`diseaseCode` không khớp DB**: Danh sách rỗng như hiện tại (bộ lọc SQL theo `ClassCode`), không ném 500.
- **Sản phẩm có liều cây nhưng bao bì rỗng**: Agent **không** được loại cả danh sách (sửa ràng buộc `min_length=1`); chỉ loại sản phẩm khi `scope = NONE` **và** bao bì rỗng — loại riêng item đó, không ném lỗi cả list.
- **`scope = NONE`**: Lavi nói rõ chưa có liều đối chứng, mời hỏi kỹ sư nông nghiệp / đọc nhãn; không suy diễn liều.
- **Thuốc cấm (`IsAllowed = false` hoặc hoạt chất trong `BannedSubstances`)**: Lọc ở SQL + `pre_filter_medicines` như cũ (không đổi hành vi an toàn).
- **Thiếu `phi_days` với thuốc** (không phải vật tư canh tác): vẫn fail-closed như hiện tại.

---

## 3. KẾ HOẠCH BẺ NHỎ THỰC THI (COOKING PHASES)

- [x] **Pha 1 (Core API)**: Thêm `ResolvedUsageView` (`ProductUsageRuleDtos.cs`), `UsageRuleResolver.ResolveForDisease` (`DISEASE` → `PLANT` → `PACKAGE` → `NONE`), và trường cộng thêm `resolved_usage` (`JsonIgnore(WhenWritingNull)`) trong `MedicinesController.Search` khi có `diseaseCode` (tái dùng `rulesByProduct`, không truy vấn thêm).
- [x] **Pha 2 (Agent MCP & Guardrails)**: Thêm `ResolvedUsage`, mở rộng `PesticideItem` (`unit`, `resolved_usage`, nới `dosage_instruction` cho phép rỗng/null mà không ném lỗi cả list, giữ fail-closed `phi_days`), cập nhật `react_agent.py` đưa `resolved_usage` vào `evidence_texts` của `strip_unsourced_dosage`.
- [x] **Pha 3 (Prompt & Contract)**: Đăng ký prompt `v1.1` trong `prompt_registry.py` (giữ nguyên `v1.0` để rollback), đặt mặc định `ACTIVE_PROMPT_VERSION=${ACTIVE_PROMPT_VERSION:-v1.1}` trong `docker-compose.yml` và cập nhật `docs/architecture/api-contracts.md` mục 3.4.0c.
- [x] **Pha 4 (Verify)**: Viết `test_task32_crop_dosage.py` kiểm tra đủ 4 nhánh (`DISEASE` > `PLANT` > `PACKAGE` > `NONE`) + ca "bao bì rỗng, có liều cây" + `strip_unsourced_dosage` + `prompt_registry v1.1`; chạy hồi quy toàn bộ `test_react_guardrails.py`, `test_task25_rich_cards.py`, `test_task19_banned_registry.py`, `test_task11_observability.py`, `test_task08_streaming_trace.py` và `dotnet build --no-restore`.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG (ACCEPTANCE CRITERIA & RECEIPTS)

- [x] Core API `dotnet build --no-restore` đạt 0 Error, 0 Warning mới (7.80s).
- [x] Gọi `search` không có `diseaseCode` → `ResolvedUsage = null` bị bỏ khỏi JSON qua `[JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]` (giữ nguyên JSON cũ).
- [x] `pytest test_task32_crop_dosage.py` (5/5) + hồi quy `test_react_guardrails.py` (26/26), `test_task25_rich_cards.py` (14/14), `test_task19_banned_registry.py` (9/9), `test_task11_observability.py` (6/6), `test_task08_streaming_trace.py` (12/12) đạt 100% PASS.
- [ ] Chạy thử E2E trực tiếp với Core API + PostgreSQL thật + Gemini thật trên 1 sản phẩm có liều cây Cà chua (`[Chưa thực hiện — kiểm sau khi khởi động stack]`).
- [x] Bằng chứng kiểm thử (Receipts):
  ```text
  # 1. Core API Build (0 Error, 0 new warnings):
  $ cd backend/core-api && dotnet build --no-restore
  Build succeeded.
      1 Warning(s)  # cảnh báo cũ sẵn có tại LavitreeDbContextSeeder.cs:553
      0 Error(s)
  Time Elapsed 00:00:07.80

  # 2. Agent Service Pytest (54/54 + 23/23 PASS):
  $ python -m pytest test_task32_crop_dosage.py test_react_guardrails.py test_task25_rich_cards.py test_task19_banned_registry.py -v
  ============================= 54 passed in 6.08s ==============================

  $ python -m pytest test_task32_crop_dosage.py test_task11_observability.py test_task08_streaming_trace.py -v
  ======================= 23 passed, 2 warnings in 18.00s =======================
  ```

---

## 5. NHẬT KÝ THỰC HIỆN (EXECUTION NOTES)
- *2026-12-01*: Tạo phiếu chi tiết cho `TASK-32` từ mục chờ trong `tasks/TODO.md`, bổ sung thêm yêu cầu hiển thị `Unit` vừa triển khai ở commit `0637034`.
- *2026-12-01 (review)*: Sửa phần hiện trạng & hợp đồng cho khớp code thật: Core đã trả `unit` + `usage_profile`, tham số là `diseaseCode`, khung trả về là `items`; chỗ hở thật là `PesticideItem` của agent bỏ rơi các trường này và ràng buộc `min_length=1` của `dosage_instruction`. Đổi hướng từ "ghi đè `dosage_instruction`" sang trường cộng thêm `resolved_usage` để không phá Store/Admin.
- *2026-12-01 (triển khai)*: Hoàn tất trên nhánh `feat/task-32-agent-crop-dosage-and-unit` (chưa commit). Đăng ký thêm prompt `v1.1` trong `prompt_registry.py` (giữ `v1.0` bất biến để rollback) và cập nhật `ACTIVE_PROMPT_VERSION` mặc định sang `v1.1` trong `docker-compose.yml`.
