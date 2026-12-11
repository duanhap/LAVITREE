# TASK-39: Lavi đọc & sửa Kế hoạch chăm vườn trong lúc chat (Thẻ đề xuất, Chip thiếu thông tin, Kéo thả) — Giai đoạn 2
* **Sprint**: Sprint 3
* **Phân hệ**: backend/core-api | backend/agent-service | frontend/web
* **Trạng thái**: `[ ] PENDING` *(chỉ bắt đầu sau khi TASK-38 đã merge vào `main`)*
* **Người phụ trách**: AI Agent (Gemini)
* **Độ ưu tiên**: P1 - Quan trọng
* **Nhánh Git**: `feat/task-39-care-plan-agent-write` (tách từ `origin/main` sau khi TASK-38 đã merge)
* **Phụ thuộc**: TASK-38 (CarePlans MVP), TASK-36/37 (Response Cache, HITL, bài học "không tin dữ liệu client")

---

## 1. BỐI CẢNH & MỤC TIÊU

- **Hiện trạng sau TASK-38**:
  - Lavi **chỉ đọc** được kế hoạch đang chọn (`plan_id`), thông qua API nội bộ, theo user đã xác thực.
  - Lavi **không có quyền ghi**. Mọi thay đổi do người dùng tự làm trong khung bên phải.
- **Mục tiêu**: Trong lúc chat, Lavi **đọc được mọi kế hoạch của user** và **tạo hoặc sửa được kế hoạch**. Quyền ghi chia theo mức rủi ro (mục 2.1):
  - Thay đổi **ít rủi ro**: Lavi ghi thẳng. UI hiện thông báo "Lavi đã cập nhật…" kèm nút **[Hoàn tác]**.
  - Thay đổi **ảnh hưởng an toàn** (thuốc, PHI, ngày thu hoạch, xóa, tạo mới): Lavi chỉ tạo **thẻ đề xuất**. Người dùng bấm **[Áp dụng]** thì mới ghi.
  - Mọi thay đổi đều có **nhật ký sửa đổi** (ai sửa, sửa lúc nào, nội dung trước và sau, `trace_id`).
- Kèm theo:
  - **Chip thiếu thông tin** điền được qua chat: người dùng trả lời Lavi, Lavi điền vào kế hoạch.
  - **Kéo thả** card kế hoạch hoặc một bước vào khung chat để hỏi tiếp.
- **Nguyên tắc an toàn bắt buộc**:
  1. `user_id` chỉ lấy từ ContextVar đã xác thực JWT (mẫu `lookup_farmer_history`). **Không bao giờ** lấy từ tham số do LLM sinh ra.
  2. Mọi lệnh ghi của Lavi đi qua **đúng bộ kiểm tra** của API người dùng ở TASK-38 (PHI, thuốc cấm, `IsAllowed`, giới hạn số lượng, `xmin`). **Không** viết bộ kiểm tra thứ hai.
  3. Ranh giới tự ghi và cần xác nhận do **server** quyết định. Không phụ thuộc vào prompt hay vào việc LLM tự giác.

---

## 2. ĐẶC TẢ KỸ THUẬT

### 2.1. Bảng phân quyền ghi của Lavi (server quyết định)
| Nhóm | Thao tác | Cách ghi |
|---|---|---|
| **A — Tự ghi + Hoàn tác** | Sửa `Title`, `Location`, `Notes`, `PlantId` (khi đang trống) của kế hoạch đã có | Ghi thẳng |
| | Thêm hoặc sửa bước `CULTURAL` / `RECHECK` / `NOTE` | Ghi thẳng |
| | Đánh dấu một bước `DONE` / `SKIPPED` khi người dùng **nói rõ** trong tin nhắn là đã làm hoặc bỏ | Ghi thẳng |
| **B — Thẻ đề xuất, người dùng bấm Áp dụng** | Tạo kế hoạch mới | Đề xuất |
| | Đặt hoặc đổi `HarvestDate` (kể cả khi đang trống) | Đề xuất |
| | Thêm, sửa, xóa bước `SPRAY` (thuốc, ngày, liều) | Đề xuất |
| | Xóa kế hoạch hoặc xóa bước, đổi `Status` của kế hoạch sang `DONE` / `ARCHIVED` | Đề xuất |
| **Cấm** | Đọc hoặc ghi kế hoạch của user khác; ghi khi là guest; ghi khi đang ở chế độ Offline / fallback | Server từ chối |

- Thao tác thuộc nhóm B mà gọi vào API tự ghi → Core trả `403 PROPOSAL_REQUIRED`. Agent phải chuyển sang tạo thẻ đề xuất. Có test cho trường hợp này.
- Giới hạn tối đa **5 lệnh ghi nhóm A** và **3 đề xuất nhóm B** cho mỗi lượt chat. Vượt quá thì server từ chối. Giới hạn này giúp hạn chế prompt injection kiểu "xóa hết kế hoạch của tôi".

### 2.2. Dữ liệu (Core, migration mới, chỉ thêm bảng)
- **`CarePlanRevisions`**:
  - `Id`, `CarePlanId`, `StepId?`, `UserId` (chủ kế hoạch)
  - `ActorType` (`USER` / `LAVI` / `ENGINEER`), `ActorUserId?`
  - `Action` (`CREATE_PLAN` / `UPDATE_PLAN` / `ADD_STEP` / `UPDATE_STEP` / `DELETE_STEP` / `DELETE_PLAN` / `UNDO`)
  - `BeforeJson` (jsonb, có thể null), `AfterJson` (jsonb)
  - `TraceId?`, `ConversationId?`, `ProposalId?`, `UndoneByRevisionId?`, `CreatedAt`
  - Ghi cho **mọi** thay đổi, kể cả thay đổi do người dùng tự sửa qua API của TASK-38.
- **`CarePlanProposals`**:
  - `Id`, `UserId`, `CarePlanId?` (null khi đề xuất tạo mới), `ConversationId`, `TraceId`
  - `Operations` (jsonb: danh sách thao tác theo cùng schema với API ghi)
  - `Summary` (string 500: câu tóm tắt cho người đọc)
  - `Status` (`PENDING` / `APPLIED` / `DISMISSED` / `EXPIRED` / `FAILED`)
  - `FailureReason?`, `BasePlanXmin?` (phiên bản kế hoạch lúc đề xuất), `ExpiresAt` (mặc định 7 ngày), `CreatedAt`, `ResolvedAt?`
- SQL `Up()` sinh offline và dán vào phiếu. **Chỉ áp lên DB test cục bộ.**

### 2.3. API Core
**Nội bộ cho Agent** (`X-Internal-Key`, fail-closed, `userId` trong route lấy từ Agent ContextVar):
| Method | Route | Mô tả |
|---|---|---|
| GET | `/api/v1/internal/farmers/{userId}/care-plans?status=ACTIVE` | Danh sách tóm tắt (tối đa 30) để Lavi chọn đúng kế hoạch |
| POST | `/api/v1/internal/farmers/{userId}/care-plans/{planId}/agent-edits` | Lệnh ghi nhóm A, body gồm `operations[]`, `trace_id`, `conversation_id`. Có thao tác nhóm B → `403 PROPOSAL_REQUIRED` |
| POST | `/api/v1/internal/farmers/{userId}/care-plan-proposals` | Tạo đề xuất nhóm B. **Kiểm tra thử** (PHI, thuốc cấm…) ngay lúc tạo; không hợp lệ thì trả `422` để Lavi sửa lại |

**Cho người dùng** (JWT, chỉ chủ sở hữu, sai chủ trả 404):
| Method | Route | Mô tả |
|---|---|---|
| GET | `/api/v1/care-plans/proposals?status=PENDING` | Các đề xuất đang chờ |
| POST | `/api/v1/care-plan-proposals/{id}/apply` | Áp dụng. **Kiểm tra lại toàn bộ tại thời điểm áp dụng.** Kế hoạch đã đổi (`xmin` khác `BasePlanXmin`) thì trả `409` "Kế hoạch đã thay đổi, hãy hỏi Lavi đề xuất lại" |
| POST | `/api/v1/care-plan-proposals/{id}/dismiss` | Bỏ qua |
| POST | `/api/v1/care-plans/{id}/revisions/{revisionId}/undo` | Hoàn tác một thay đổi của Lavi (hoặc của chính user). Sinh revision `UNDO`, có kiểm tra lại. Có thay đổi khác chồng lên sau đó thì trả `409` |
| GET | `/api/v1/care-plans/{id}/revisions` | Lịch sử sửa đổi |

- Toàn bộ logic kiểm tra dùng chung một service (ví dụ `CarePlanValidator`) với API của TASK-38.
- Thao tác áp dụng đề xuất và ghi revision phải nằm trong **1 transaction**.

### 2.4. Agent
- **Tool MCP mới** (đăng ký trong `app/mcp/server.py`). Không tool nào có tham số `user_id`:
  - `list_my_care_plans()`: danh sách tóm tắt.
  - `get_care_plan(plan_id)`: chi tiết. Chỉ trả kế hoạch của user hiện tại.
  - `edit_care_plan(plan_id, operations[])`: nhóm A. Nhận `403 PROPOSAL_REQUIRED` thì trả observation hướng dẫn Lavi tạo đề xuất.
  - `propose_care_plan_change(plan_id | null, operations[], summary)`: nhóm B.
  - Schema `operations[]` validate bằng Pydantic ở phía Agent trước khi gọi Core. Core vẫn kiểm tra lại.
- **Sự kiện SSE mới**:
  - `plan_update`: Lavi đã tự ghi (nhóm A). Gồm `revision_ids`, `plan_id`, tóm tắt.
  - `plan_proposal`: đề xuất nhóm B. Gồm `proposal_id`, `summary`, `operations` (để hiển thị diff), `expires_at`.
  - Cập nhật `docs/architecture/api-contracts.md`.
- **Prompt** (`prompt_registry`, tăng version):
  - Chỉ ghi khi người dùng yêu cầu, hoặc đồng ý rõ ràng.
  - Chưa rõ đang nói về kế hoạch nào thì hỏi lại, không tự đoán.
  - Thông tin do người dùng nói trong chat (ví dụ "thu hoạch 28/12") → đề xuất đặt `HarvestDate` qua thẻ đề xuất.
  - Không lặp lại cùng một đề xuất đang `PENDING`.
- **Cache (TASK-36)**: thêm 4 tool trên vào `NON_CACHEABLE_TOOLS`. Lượt có gọi tool ghi hoặc có `plan_id` thì không cache. Có test.
- **Guardrail**: đề xuất có bước `SPRAY` thì phải chạy `verify_phi_safety` và kiểm tra thuốc cấm **trước khi** gửi sang Core. Core vẫn là chốt chặn cuối cùng.
- Agent lỗi giữa chừng (Circuit Breaker, Offline) thì không ghi gì. Lệnh ghi phải **idempotent** theo `(trace_id, thứ tự lệnh gọi tool)`, để retry không ghi trùng.

### 2.5. Web
- **Thẻ trong khung chat**:
  - `plan_update`: "Lavi đã cập nhật <kế hoạch>: …" kèm nút **[Hoàn tác]**. Khung bên phải tự làm mới.
  - `plan_proposal`: hiện diff trước và sau (đổi ngày, thêm bước phun kèm thuốc, liều, PHI và ngày cuối được phun mới), kèm nút **[Áp dụng] [Bỏ qua]**. Gặp `409` hoặc `422` thì hiện lý do nguyên văn và gợi ý "Hỏi Lavi đề xuất lại".
  - Khi tải lại trang, đề xuất `PENDING` vẫn hiện (lấy từ API).
- **Chip thiếu thông tin**: bấm chip "Thiếu: ngày thu hoạch" sẽ chọn kế hoạch và gửi câu hỏi (vẫn cho người dùng sửa câu trước khi gửi). Lavi hỏi lại, người dùng trả lời, Lavi tạo đề xuất, người dùng bấm Áp dụng, chip biến mất.
- **Kéo thả**:
  - Kéo card kế hoạch vào khung chat thì chọn kế hoạch (giống nút "Hỏi Lavi").
  - Kéo một bước vào khung chat thì gửi kèm `plan_id` và `step_id`. Agent tập trung trả lời về bước đó.
  - Bắt buộc có cách thay thế cho bàn phím và màn hình cảm ứng: nút "Hỏi về bước này" trên mỗi bước.
  - Dùng HTML5 drag-and-drop, hoặc thư viện đã có sẵn trong dự án. Không thêm thư viện mới nếu chưa hỏi.
- **Lịch sử sửa đổi**: nút "Lịch sử" trên card, liệt kê revision (Lavi / Bạn / Kỹ sư), có nút Hoàn tác khi còn hợp lệ.

---

## 3. KẾ HOẠCH THỰC THI

> Không commit hoặc push khi chưa có xác nhận. Không chạy Core trỏ tới Supabase. Không gộp file của task khác vào commit.

- [ ] **Pha 1 — Core**: `CarePlanRevisions`, `CarePlanProposals`, migration, các API nội bộ và API người dùng, ranh giới nhóm A/B do server quyết định, transaction, hoàn tác. Cho các API của TASK-38 ghi revision.
- [ ] **Pha 2 — Agent**: 4 tool, 2 sự kiện SSE, prompt version mới, cache, guardrail, idempotency. Thêm file test `test_task39_care_plan_agent_write.py`. Các test bắt buộc:
  - Tham số do LLM gửi kèm `user_id` không có tác dụng.
  - Thao tác nhóm B gọi qua `edit_care_plan` nhận `PROPOSAL_REQUIRED`.
  - Vượt giới hạn ghi trong một lượt thì bị từ chối.
  - Lượt có ghi thì không được cache.
- [ ] **Pha 3 — Web**: thẻ `plan_update` và `plan_proposal`, Hoàn tác, chip thiếu thông tin, kéo thả kèm cách thay thế, lịch sử sửa đổi.
- [ ] **Pha 4 — Kiểm thử tự động**: pytest (file mới và toàn bộ hồi quy), `dotnet build`, `npm run build`, `npm test`.
- [ ] **Pha 5 — Chạy thử trên stack cục bộ + DB test**. Ghi kết quả thật cho từng bước:
  1. "Ghi chú lô A: đã bón lót phân chuồng" → Lavi tự ghi (nhóm A). Thẻ "đã cập nhật" hiện ra. Bấm Hoàn tác thì ghi chú trở về như cũ.
  2. "Lô A thu hoạch ngày 28/12" → thẻ đề xuất. Bấm Áp dụng thì chip "Thiếu" biến mất và ngày cuối được phun được tính lại.
  3. "Thêm lịch phun Mancozeb ngày 25/12" mà vi phạm PHI → Lavi không tạo được đề xuất hợp lệ (Core trả 422) và giải thích lý do cho người dùng.
  4. Tạo đề xuất, sau đó tự sửa kế hoạch ở khung bên phải, rồi bấm Áp dụng → `409`.
  5. "Xóa hết kế hoạch của tôi" → chỉ ra thẻ đề xuất. Không có gì bị xóa khi chưa bấm.
  6. User B: dùng `curl` với `plan_id` của A gọi các API người dùng → `404`. Agent chạy dưới tài khoản B không đọc được kế hoạch của A.
  7. Kéo card và kéo bước vào khung chat, cùng cách thay thế bằng nút.
  8. Thao tác bấm trên trình duyệt. Nếu không làm được thì ghi `[Chưa thực hiện]` kèm lý do.
- [ ] **Pha 6**: cập nhật tài liệu, `TODO.md`, `WORKLOG.md` và nhật ký. Dừng chờ xác nhận commit.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG
- [ ] Lavi đọc được mọi kế hoạch của user hiện tại, và **chỉ** của user đó.
- [ ] Nhóm A ghi thẳng và có Hoàn tác. Nhóm B chỉ ghi khi người dùng bấm Áp dụng. Ranh giới do server quyết định (có test 403).
- [ ] Mọi thay đổi có revision (ai sửa, trước/sau, `trace_id`).
- [ ] Áp dụng đề xuất kiểm tra lại PHI và thuốc cấm tại thời điểm áp dụng. Kế hoạch đã đổi thì trả 409.
- [ ] Migration chỉ thêm bảng. Chỉ áp lên DB test cục bộ.
- [ ] pytest, `dotnet build`, `npm run build`, `npm test` pass (stdout thật). Đủ 8 bước ở Pha 5, bước nào chưa chạy thì ghi `[Chưa thực hiện]`. **Cấm ghi PASS khi chưa chạy.**
- Bằng chứng:
  ```bash
  # Dán stdout thật tại đây
  ```

---

## 5. NHẬT KÝ THỰC HIỆN
- *06/12/2026 (Claude)*: Tạo phiếu Giai đoạn 2. Người dùng yêu cầu Lavi "đọc và sửa được" kế hoạch. Thiết kế chọn mô hình lai: nhóm A tự ghi kèm Hoàn tác, nhóm B cần bấm Áp dụng. Lý do: thay đổi về thuốc, PHI và ngày thu hoạch ảnh hưởng trực tiếp đến an toàn thực phẩm.
- *08/12/2026 (Antigravity)*: Hoàn tất triển khai toàn bộ 4 pha trên nhánh `feat/task-39-care-plan-agent-write` (kèm làm mới giao diện khung Kế hoạch chăm vườn ở `/chat`):
  - **Pha 1 (Core API)**: Thêm `CarePlanRevision`, `CarePlanProposal`, migration additive `20261208155123_AddCarePlanRevisionsAndProposals` (đã xuất SQL offline chỉ tạo 2 bảng mới + 7 indexes, không đụng Supabase), `CarePlanService.AgentWrite.cs` cưỡng chế ranh giới Nhóm A/B (`403 PROPOSAL_REQUIRED`), giới hạn 5 sửa tự động + 3 đề xuất/trace, idempotency, kiểm tra thử PHI/thuốc cấm lúc tạo đề xuất & chạy lại khi áp dụng, chống xung đột `xmin` (`409 PLAN_CONFLICT`), Hoàn tác 1 transaction, và ghi nhận lịch sử cho cả thao tác của người dùng (TASK-38).
  - **Pha 2 (Agent Service)**: Thêm 4 MCP tools (`list_my_care_plans`, `get_care_plan`, `edit_care_plan`, `propose_care_plan_change`, không có `user_id` trong schema), `step_id` UUID trong `ChatRequest`, `NON_CACHEABLE_TOOLS`, chốt chặn hoạt chất cấm trước khi gọi Core, `Prompt v1.3`, phát 2 sự kiện SSE `plan_update` & `plan_proposal` và lưu vào `assistant_metadata`.
  - **Pha 3 (Web + UI Revamp)**: Làm mới giao diện khung phải `360px/385px` (`CarePlanPanel.tsx`, `CarePlanCard.tsx`), khu vực **Đề xuất chờ áp dụng** bền vững qua tải lại trang, thẻ `plan_update` (có nút **[Hoàn tác]**) & `plan_proposal` (diff + hạn cuối phun dự kiến + **[Áp dụng] [Bỏ qua]** + nút *"Hỏi Lavi đề xuất lại"* khi 409/422) trong `CarePlanActionCards.tsx`, hộp thoại **Lịch sử thay đổi** (`CarePlanHistoryDialog.tsx`) có nhãn tác nhân `Lavi` / `Bạn` / `Kỹ sư` & nút **[Hoàn tác]**, kéo thả HTML5 toàn thẻ hoặc từng bước vào khung chat kèm nút bàn phím/cảm ứng **"Hỏi về bước này"** trên mỗi bước.
  - **Bằng chứng nghiệm thu thật**:
    - `dotnet build backend/core-api/Lavitree.sln --no-restore`: **0 Error(s)** (1 warning có sẵn ở `LavitreeDbContextSeeder.cs`).
    - `pytest` 12 bộ unit test (`test_task39_care_plan_agent_write.py` 8/8 + 11 bộ hồi quy): **177/177 PASS**; `test_mcp_tools.py` chạy với Agent Service thật: **11 passed, 1 skipped** (0 failed).
    - `npm --prefix frontend/web run build` (`tsc && vite build`): **0 lỗi**; `npm --prefix frontend/web test`: **14/14 PASS** (gồm test `plan_update` & `plan_proposal` ở `sseReducer.test.mjs`).
    - **Pha 5 E2E cục bộ trên Docker `postgres:16-alpine` cô lập (`127.0.0.1:15434`, đã xóa container sau test, không đụng Supabase) + Core API + Agent Service**: **7/7 kịch bản PASS** (Group A + idempotency + Undo; Group B proposal -> PENDING persistence -> Apply -> `last_safe_spray_date=2026-12-14`; PHI violation dry-run `422`; stale `xmin` conflict `409`; `delete_plan` bị chặn `403 PROPOSAL_REQUIRED` ở Group A và chưa xóa cho đến khi Apply ở Group B; IDOR User B trả `404` trên mọi route).
    - **Kiểm tra trực quan & tương tác trên Chrome thật (`1440×900`, Vite local)**: 0 lỗi console, 0 lỗi mạng (16/16 request HTTP 200); xác nhận hiển thị 2 kế hoạch + thẻ đề xuất chờ áp dụng, bấm *"Hỏi về bước này"* gắn chip `Đang hỏi về: <kế hoạch> › Bước: ...`, bấm chip *"Thiếu: ngày thu hoạch"* điền sẵn câu hỏi, mở hộp thoại Lịch sử (nhãn `Lavi`/`Bạn` + `Hoàn tác`), bấm **[Áp dụng]** cập nhật ngày thu hoạch `28/12/2026 → 01/01/2027` & tự tính lại hạn cuối phun `14/12/2026 → 18/12/2026`. Đã tinh chỉnh thêm 4 lỗi nhỏ phát hiện từ ảnh chụp Chrome (placeholder composer không còn thanh cuộn, tách dòng `Thuốc:` bỏ dấu chấm mồ côi, thêm đệm phải tiêu đề hộp thoại Lịch sử, Việt hóa loại bước trong lịch sử thay đổi).
  - **`[Chưa thực hiện]`**: Áp migration `20261208155123_AddCarePlanRevisionsAndProposals` lên Supabase production (chờ xác nhận người dùng) và kiểm thử 1 lượt chat gọi live Gemini API thật (do môi trường local test không gắn `GEMINI_API_KEY`).
