# TASK-41: Stream chữ thật từ Gemini (đệm theo câu, giữ nguyên chốt chặn) & tối ưu thời gian phản hồi Agent
* **Sprint**: Sprint 3
* **Phân hệ**: backend/agent-service | frontend/web | mobile/android (chỉ kiểm tra tương thích)
* **Trạng thái**: `[~] IN REVIEW (chờ kiểm tra UI trình duyệt & xác nhận commit/push)`
* **Người phụ trách**: AI Agent (Gemini)
* **Độ ưu tiên**: P1 - Quan trọng
* **Nhánh Git**: `feat/task-41-real-streaming` (tách từ `origin/main` mới nhất: `git switch --no-track -c feat/task-41-real-streaming origin/main`)
* **Phụ thuộc**: TASK-08 (SSE + Trace), TASK-11/PR #91 (Waterfall, TTFT), TASK-19/34 (Guardrails), TASK-36/37 (Response Cache, HITL)

---

## 1. BỐI CẢNH & MỤC TIÊU

### Hiện trạng (đã đối chiếu code trên `main` @ `95029a3`)
- `gemini_client.py:196` gọi `generate_content(...)`, tức là chờ Gemini trả xong cả lượt rồi mới xử lý.
- `react_agent.py:254-257` (`run_stream`): chỉ khi vòng ReAct **và** 4 chốt chặn (`post_filter_response`, `strip_unsourced_dosage`, `humanize_disease_codes`, `apply_hitl_tag`) chạy xong mới cắt `final_answer` thành từng `delta`.
  - Đây là **stream giả**: người dùng chờ hết toàn bộ thời gian suy luận rồi mới thấy chữ đầu tiên.
- **Độ trễ cố tình**: `STREAM_TOKEN_DELAY_SECONDS = 0.005`, ngủ sau **mỗi từ**. Câu trả lời ~300 từ bị cộng thêm ≈ 1,5 s *sau khi* đã có đáp án, chưa kể chi phí `asyncio.sleep` và chuyển luồng.
- `react_agent.py:1084` ghi `ttft_ms = total_latency_ms`, nên số TTFT trên Waterfall hiện chỉ là ước lượng, không phải đo thật.
- Các công cụ trong **cùng một lượt** chạy **tuần tự** (`for call_index, fc in enumerate(function_calls)`). Ví dụ thời tiết và kho thuốc không chạy song song.
- **SSE qua proxy đã ổn:**
  - `frontend/web/nginx.conf:73` có `proxy_buffering off`.
  - `main.py:278` đã trả header `X-Accel-Buffering: no`, nên nginx host phía ngoài cũng tự tắt buffer cho route này.
  - Chỉ cần kiểm tra thực tế trên server sau khi deploy (xem 2.6). **Không** cần sửa cấu hình nginx host trừ khi đo thấy bị gom.

### Mục tiêu
1. **Chữ đầu tiên hiện ngay khi Gemini viết xong câu đầu tiên của câu trả lời cuối**, thay vì chờ hết lượt.
2. **Không nới bất kỳ chốt chặn an toàn nào.** Tên thuốc vi phạm PHI, hoạt chất cấm, liều không nguồn **không được hiện ra màn hình dù chỉ một khung hình**.
3. Đo **TTFT thật** (tại `delta` đầu tiên) và tổng thời gian, có số liệu trước/sau trên cùng bộ câu hỏi.
4. Gỡ các độ trễ thừa: ngủ giả mỗi từ, công cụ chạy tuần tự.

### Ngoài phạm vi
- Đổi model, đổi prompt hệ thống, đổi logic chốt chặn.
- Stream phần `thought` theo token (vẫn phát nguyên khối như hiện nay).
- Sửa cấu hình nginx/hạ tầng production. Chỉ đo và báo cáo, mọi thay đổi production phải hỏi chủ dự án.

---

## 2. ĐẶC TẢ KỸ THUẬT

### 2.0. Pha 0: Đo trước, sửa sau (BẮT BUỘC làm đầu tiên)
- Bộ câu hỏi cố định `backend/agent-service/eval/streaming_latency_questions.json`, ≥ 10 câu, phủ 4 loại:
  - không gọi tool;
  - một tool (thời tiết);
  - nhiều tool (RAG + kho thuốc + thời tiết);
  - câu kích hoạt PHI hoặc chất cấm.
- Script `backend/agent-service/scripts/measure_agent_latency.py`, **chỉ chạy với agent-service local**, từ chối `BASE_URL` không phải `127.0.0.1/localhost`.
  - Đo **phía client**: thời điểm `trace_start`, `delta` đầu tiên và `final_answer`.
  - In p50/p95 và tách theo loại câu.
- Ghi bảng "TRƯỚC" vào mục 4, lấy số thật từ lần chạy. Chưa chạy thì ghi `[Chưa thực hiện]`, **không ước lượng**.

### 2.1. Thắng nhanh (làm trước stream thật, mỗi mục một commit)
1. **Bỏ ngủ giả mỗi từ.**
   - Đổi mặc định `STREAM_TOKEN_DELAY_SECONDS` về `0`.
   - Đường replay (cache hit, offline, đáp án đã có sẵn) gửi theo **cụm ~40–80 ký tự**, cắt tại khoảng trắng, không mỗi từ một event.
2. **Chạy song song các công cụ trong cùng một lượt.**
   - Dùng `concurrent.futures.ThreadPoolExecutor`, giới hạn 4 luồng, cho các `function_call` của cùng một lượt.
   - Giữ **đúng thứ tự** `function_responses_parts` theo thứ tự `function_calls`.
   - Giữ `ContextVar user_id` cho từng luồng (dùng `contextvars.copy_context().run`).
   - Event `action` vẫn phát trước khi chạy; `observation` phát theo thứ tự gốc.
   - Lỗi một tool không làm hỏng tool khác. Nhánh tự hạ cấp Offline (circuit breaker) giữ nguyên hành vi.

### 2.2. Stream thật từ Gemini: thiết kế bắt buộc
Thêm `GeminiAgentClient.stream_react_turn(...)`, dùng `generate_content_stream`. Giữ nguyên `call_react_turn` để bật/tắt bằng cờ (xem 2.5).

**(a) Gom lượt đầy đủ, giữ chữ ký suy luận.**
- Mỗi chunk trả về một phần `parts`. Phải ghép **toàn bộ** parts của mọi chunk thành **một** `Content` (role `model`) **giữ nguyên `thought_signature`**, rồi mới `contents.append(...)` như hiện nay.
- Bỏ sót chữ ký thì lượt gọi tool tiếp theo sẽ lỗi 400. Bắt buộc có test cho trường hợp này.
- Lấy `usage_metadata` từ chunk cuối để ghi token như hiện tại (`_extract_usage_details`).

**(b) Không biết trước lượt nào là lượt cuối.**
- Gemini có thể viết chữ rồi **sau đó** mới trả `function_call` trong cùng một lượt; chữ đó là suy nghĩ, không phải đáp án.
- Quy tắc:
  - Chữ trong lượt được đệm và lọc như mô tả ở (c), và được phát `delta` khi đủ một đoạn an toàn.
  - Nếu **sau đó** trong cùng lượt xuất hiện `function_call`: phát event mới **`answer_reset`** `{ "step": n }`, chuyển phần chữ đã gom thành `thought` (như hiện nay), rồi chạy tool bình thường.
- Client (2.4) xóa bong bóng trả lời khi nhận `answer_reset`.

**(c) Đệm theo đoạn và lọc từng đoạn (an toàn là trên hết).**
- **Đơn vị phát** là một *đoạn*:
  - tách câu bằng **đúng quy tắc** `_split_segments` trong `guardrails.py` (dấu câu **có khoảng trắng phía sau**), để không cắt "0.5 kg";
  - **hoặc** khi gặp xuống dòng.
  - **Không** cắt giữa câu vì độ dài. Tên thuốc có thể bị cắt đôi ("Ri" + "domil").
- Trước khi phát, mỗi đoạn phải đi qua **bộ lọc từng đoạn**. Bộ lọc này là hàm mới trong `guardrails.py`, dùng chung dữ liệu với `post_filter_response`, không viết lại logic:
  1. `redact_system_prompt_leak`.
  2. Chứa thuốc vi phạm PHI hoặc chất cấm (`_contains_term` với `phi_terms | banned_terms`, tính **một lần** trước khi stream từ `allowed_medicines` và `blocked_medicines` đã có sau các lượt tool): **bỏ đoạn**, đánh dấu `violation_seen = True`.
  3. **Đoạn chỉ có liều lượng** (`_DOSE_PATTERN` khớp, không khớp `_BIOLOGICAL_PATTERN`, không chứa thuốc trong `allowed_terms`):
     - **giữ lại, không phát**, vì có thể thuộc thuốc vi phạm nằm ở đoạn sau;
     - cuối stream mới quyết định theo kết quả hậu kiểm toàn văn.
  4. `strip_unsourced_dosage` cho đoạn đó, với `evidence_texts` đã có trước lượt cuối.
  5. `humanize_disease_codes`.
- **Nhãn HITL:** `DRAFT_RECOMMENDATION_TAG` được phát làm `delta` **đầu tiên** của câu trả lời, giống kết quả `apply_hitl_tag` hiện nay.

**(d) Chốt chặn toàn văn vẫn chạy cuối cùng và là nguồn sự thật.**
- Hết stream thì chạy **nguyên chuỗi chốt chặn hiện tại** (`post_filter_response` → `strip_unsourced_dosage` → `humanize_disease_codes` → `apply_hitl_tag`) trên **toàn văn gốc**.
  - Kết quả là `final_answer.answer`.
  - Khối cảnh báo PHI và chất cấm vẫn được nối vào cuối như hiện nay.
- Nếu toàn văn sau lọc **khác** chuỗi đã phát:
  - client thay bằng `final_answer.answer` (web đã làm vậy tại `useAgentChat.ts`, case `final_answer`);
  - ghi `stream_final_mismatch = true` vào trace để theo dõi.
  - Mismatch chỉ được phép do (c)3 (liều giữ lại), cảnh báo nối thêm, hoặc rò rỉ prompt phát hiện được trên toàn văn. **Không bao giờ** được do tên thuốc vi phạm (đã chặn ở (c)2).

**(e) Lỗi giữa chừng và thử lại.**
- Chỉ thử lại (backoff như hiện nay) khi **chưa nhận chunk nào**.
- Lỗi sau khi đã phát `delta`: phát `answer_reset`, rồi đi nhánh Offline IPM như hiện nay.
- `final_answer` phải luôn tồn tại, đúng hợp đồng cũ.

**(f) TTFT thật.**
- Ghi `ttft_ms` tại thời điểm phát `delta` **chữ** đầu tiên, không tính nhãn HITL.
- Bỏ dòng `ttft_ms=total_latency_ms` và cập nhật comment ở `react_agent.py:1081-1084`.
- Cache hit và offline giữ cách tính hiện có.

**(g) Không đổi:**
- Response Cache (TASK-36): chỉ lưu `final_answer` sau hậu kiểm; lượt có `plan_id` vẫn không cache.
- Lưu STM, Trace, `suggested_products`, `citations`.

### 2.3. Hợp đồng SSE
- Thêm **một** event: `answer_reset` `{ "step": int }`. Cập nhật `docs/architecture/api-contracts.md` Mục 4.1.
- Thứ tự hợp lệ vẫn là `trace_start` → (`thought` | `action` | `observation` | `delta` | `answer_reset`)* → `final_answer`.
- Client cũ bỏ qua event lạ vẫn ra kết quả đúng nhờ `final_answer.answer` thay toàn bộ nội dung.

### 2.4. Web (`frontend/web/src/features/chat/useAgentChat.ts`)
- `answer_reset`: đặt `accumulatedContent = ''` và cập nhật bong bóng.
- Thêm test `node --test` cho reducer xử lý chuỗi event:
  - `delta`, `answer_reset`, `delta`, `final_answer`: nội dung cuối là `final_answer.answer`;
  - không có `final_answer`: giữ nhánh mất kết nối hiện có.

### 2.5. Cờ bật/tắt & quay lui
- `AGENT_REAL_STREAMING` (mặc định `false` trong phiếu này; bật thử local). Khi `false`: hành vi y như sau mục 2.1.
- Ghi vào `.env.example` ở gốc repo (không có giá trị bí mật).

### 2.6. Android & production (chỉ kiểm tra, không sửa nếu không cần)
- `AgentSseClient.kt` hiện bỏ qua event lạ. Xác nhận khi có `answer_reset` thì `FinalAnswer` vẫn thay đúng nội dung, bằng test trong `AgentSseParserTest.kt`. Nếu Android chỉ nối `Delta` mà không thay bằng `FinalAnswer` thì ghi BUG vào nhật ký, **không** tự sửa ngoài phạm vi.
- Production: **không tự deploy.** Viết sẵn lệnh `curl -N` kiểm tra `delta` đến rải rác (không dồn cục) để chủ dự án chạy sau deploy.

---

## 3. KẾ HOẠCH THỰC THI
1. **Pha 0**: script đo và bộ câu hỏi; chạy trên `main`, ghi bảng TRƯỚC.
2. **Pha 1** (2.1): bỏ ngủ giả; chạy song song tool. Test; đo lại.
3. **Pha 2** (2.2a, 2.2e): `stream_react_turn`, gom `Content` và giữ `thought_signature`, thử lại trước chunk đầu. Test bằng mock chunk.
4. **Pha 3** (2.2b–d, 2.2f): bộ lọc từng đoạn, `answer_reset`, chốt toàn văn, TTFT thật. Sau cờ `AGENT_REAL_STREAMING`.
5. **Pha 4** (2.3–2.6): hợp đồng SSE, web, kiểm tra Android, `.env.example`.
6. **Pha 5**: đo SAU (cờ bật) với Gemini thật **trên agent-service local**, cùng bộ câu hỏi. So sánh. Ghi nhật ký.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG

### Test tự động (pytest, mock Gemini stream)
- [x] **Tên thuốc vi phạm bị cắt ngang giữa các chunk** ("Bác pha Ri" | "domil Gold 68WG 50g" | "/16 lít."):
  - không `delta` nào (và không phép nối của các `delta`) chứa tên hoặc liều đó;
  - `final_answer` có cảnh báo PHI (`test_task41_real_streaming.py::test_01_split_phi_violating_medicine_across_chunks_never_leaks_in_delta`).
- [x] **Đoạn chỉ có liều đứng trước đoạn chứa thuốc vi phạm**: đoạn liều không bao giờ được phát (`test_02_standalone_dosage_before_violating_medicine_never_emitted`).
- [x] **Chất cấm do AI tự nêu**: không lộ qua `delta` (`test_03_ai_mentions_banned_substance_never_leaks_in_delta`).
- [x] **Chữ rồi `function_call` trong cùng lượt**:
  - có `answer_reset`;
  - phần chữ đó xuất hiện ở `thought`;
  - `final_answer` đúng (`test_04_text_then_function_call_emits_answer_reset_and_preserves_thought_signature`).
- [x] **`thought_signature`** của lượt gọi tool dạng stream được giữ nguyên trong `contents` gửi lượt sau (assert trên mock ở `test_04`).
- [x] **Lỗi giữa stream sau khi đã phát `delta`**: có `answer_reset`, sau đó là `final_answer` offline với `is_offline_fallback = true` (`test_05_midstream_error_after_delta_emits_answer_reset_and_offline_fallback`).
- [x] **Lỗi trước chunk đầu**: có thử lại theo backoff; không phát `answer_reset` (`test_06_stream_react_turn_retries_only_before_first_chunk`).
- [x] **Trường hợp bình thường**: nối các `delta` sau `answer_reset` cuối cùng **bằng đúng** `final_answer.answer`, và `stream_final_mismatch = false` (`test_07_normal_stream_exact_match_no_mismatch_and_true_ttft`).
- [x] **Cache hit**: nội dung giống hệt trước; không còn ngủ mỗi từ (`test_08_cache_hit_identical_content_and_fast_replay_chunks`).
- [x] **Tool song song**: thứ tự `function_responses_parts` đúng thứ tự gọi; `user_id` đúng trong từng tool (`test_09_parallel_tools_preserve_order_and_user_contextvar`).
- [x] **Toàn bộ test cũ vẫn xanh**, đặc biệt `test_task08_streaming_trace.py::test_delta_never_leaks_banned_medicines`, cả khi cờ bật lẫn tắt:
  - 11 suites (`task41`, `task11`, `task08`, `react_guardrails`, `task14`, `task19`, `task25`, `task32`, `task33`, `task36`, `task38`): **136 passed, 0 failed**.
  - `test_task08_streaming_trace.py::test_delta_never_leaks_banned_medicines`: **PASS** cả `AGENT_REAL_STREAMING=false` lẫn `AGENT_REAL_STREAMING=true`.
  - Lưu ý `test_task34_eval_contracts.py`: 36/37 passed; 1 test (`test_draft_datasets_pass_schema_and_approved_urls`) báo `approved_url_pool = 13 < 15` do `app/data/bm25_records.json` local đang dùng CSV fallback (13 URL) khi chạy không nối DB Supabase.
- [x] Web: `npm test` **13/13 pass** (gồm 3 test mới trong `src/features/chat/__tests__/sseReducer.test.mjs` cho `answer_reset`); `npm run build` pass (0 lỗi).
- [x] Android: `AgentSseParserTest` (gồm test mới `ignores answer_reset safely and preserves authoritative final_answer`) — `:app:testDebugUnitTest` **BUILD SUCCESSFUL**; kiểm tra `ChatViewModel.kt:475-482` xác nhận `FinalAnswer` ghi đè toàn bộ `msg.text = displayAnswer` (không có BUG).

### Số liệu (chỉ số thật, chạy local, cùng bộ 12 câu hỏi `eval/streaming_latency_questions.json`)
*Điều kiện đo: `agent-service` chạy local (`127.0.0.1:18001`) gọi Gemini API thật (`GEMINI_MODEL` từ `.env`), `AGENT_RESPONSE_CACHE_ENABLED=false`, `PERSISTENT_MEMORY_ENABLED=false`, Core API dùng stub local (`127.0.0.1:15050`, weather ~150ms, store ~120ms) để không chạm Supabase.*

| Chỉ số | TRƯỚC (`main` @ `95029a3`) | SAU Pha 1 (cờ tắt) | SAU Pha 5 (`AGENT_REAL_STREAMING=true`) |
|---|---|---|---|
| TTFT p50 / p95 (ms), đo phía client | 5867.7 / 13964.4 | 6004.0 / 16834.7 | **4306.9 / 8072.3** |
| Tổng thời gian p50 / p95 (ms) | 5881.6 / 13974.9 | 6004.4 / 16835.0 | **4663.8 / 8304.7** |
| Số `delta` mỗi câu (câu trả lời online) | 34 – 408 (từng từ) | 3 – 26 (cụm 40–80 ký tự) | 8 – 29 (theo đoạn câu) |
| Theo loại — `no_tool` (TTFT p50 \| Total p50) | 7638.0 \| 7640.9 (off=0) | 3650.8 \| 3651.7 (off=0) | **1802.2 \| 2170.1** (off=0) |
| Theo loại — `single_tool` (TTFT p50 \| Total p50) | 6166.9 \| 6178.7 (off=0) | 3891.7 \| 3892.2 (off=0) | **4585.4 \| 4663.6** (off=0) |
| Theo loại — `multi_tool` (TTFT p50 \| Total p50) | 5568.5 \| 5584.5 (off=0) | 7891.7 \| 7892.5 (off=0) | 6874.6 \| 6921.5 (off=1; câu `mt-01` online: TTFT **2289.4** vs Total **3917.3**, sớm hơn 1.63s) |
| Theo loại — `phi_or_banned` (TTFT p50 \| Total p50) | 3093.0 \| 3102.4 (off=2) | 8283.5 \| 8284.0 (off=0) | 3489.2 \| 4663.9 (off=2; câu `pb-02` online: TTFT **3489.2** vs Total **4663.9**, sớm hơn 1.17s) |

- [ ] Trang Waterfall hiển thị `ttft_ms` thật cho một trace có stream (ảnh chụp, trace_id): `[Chưa thực hiện]` (chưa mở trình duyệt kiểm tra thủ công sau deploy).
- [x] Lệnh `curl -N` cho production được viết sẵn trong nhật ký, **chưa chạy**.

---

## 5. NHẬT KÝ THỰC HIỆN

### Tóm tắt triển khai (nhánh `feat/task-41-real-streaming` từ `origin/main` @ `95029a3`)
- **Pha 0**: Tạo `backend/agent-service/eval/streaming_latency_questions.json` (12 câu phủ 4 nhóm) và `backend/agent-service/scripts/measure_agent_latency.py` (từ chối mọi `BASE_URL` ngoài `127.0.0.1/localhost/::1`); đo bảng **TRƯỚC** trên bản `main`.
- **Pha 1**:
  - `backend/agent-service/app/agent/react_agent.py`: đổi mặc định `STREAM_TOKEN_DELAY_SECONDS=0`, thêm `_chunk_replay_text` (cụm 40–80 ký tự cắt tại khoảng trắng) cho đường replay; song song hóa các `function_call` trong cùng 1 lượt bằng `ThreadPoolExecutor(max_workers=4)` + `contextvars.copy_context().run` giữ `user_id` theo từng luồng, giữ đúng thứ tự `function_responses_parts` và `observation`.
  - Đo bảng **SAU Pha 1** (`offline=0`, số `delta` giảm ~15 lần).
- **Pha 2–3**:
  - `backend/agent-service/app/agent/gemini_client.py`: thêm `stream_react_turn` (`generate_content_stream`), chỉ retry backoff khi chưa nhận chunk nào; lỗi giữa stream fail-fast để rơi về `answer_reset` + Offline IPM.
  - `backend/agent-service/app/agent/guardrails.py`: tách `build_filter_terms`, `build_sourced_doses`, thêm `StreamFilterContext`, `split_stream_ready_segments` (cùng quy tắc `_split_segments` không cắt `"0.5 kg"`, không cắt giữa câu theo độ dài) và `filter_stream_segment` dùng chung dữ liệu với `post_filter_response`.
  - `backend/agent-service/app/agent/react_agent.py`: thêm cờ `AGENT_REAL_STREAMING` (mặc định `false`), gom toàn bộ `parts` stream thành 1 `Content` giữ nguyên `thought_signature`, phát `answer_reset` khi có `function_call` sau text hoặc lỗi giữa stream, chạy nguyên chuỗi hậu kiểm toàn văn ở cuối, đo **TTFT thật** tại `delta` chữ đầu tiên (không tính nhãn HITL), ghi `stream_final_mismatch` vào `trace_logger.py` / `trace_store.py` / `main.py`.
- **Pha 4**:
  - `frontend/web/src/features/chat/sseReducer.ts`, `useAgentChat.ts`, `src/features/chat/__tests__/sseReducer.test.mjs`: xử lý `answer_reset` và kiểm thử 3 kịch bản bằng `node --test`.
  - `frontend/web/src/features/admin/observability/types.ts` & `TraceDetailView.tsx`: hiển thị trạng thái `stream_final_mismatch` trên trang chi tiết Trace.
  - `docs/architecture/api-contracts.md` Mục 4.1: cập nhật event `answer_reset`.
  - `.env.example` & `docker-compose.yml`: khai báo `AGENT_REAL_STREAMING=false` và `STREAM_TOKEN_DELAY_SECONDS=0`.
  - `mobile/android/app/src/test/java/com/ptit/lavitree/AgentSseParserTest.kt`: thêm test xác nhận `answer_reset` bị bỏ qua an toàn và `FinalAnswer` giữ nguyên nội dung chuẩn; đối chiếu `ChatViewModel.kt:475-482` thấy đã thay toàn bộ `text = displayAnswer`.
- **Pha 5**:
  - Chạy `pytest` 11 suites (**136 passed**), `test_delta_never_leaks_banned_medicines` (**PASS** cả cờ tắt lẫn bật), Web `npm test` (**13/13 pass**), `npm run build` (**0 lỗi**), Android `:app:testDebugUnitTest --tests com.ptit.lavitree.AgentSseParserTest` (**BUILD SUCCESSFUL**).
  - Đo bảng **SAU Pha 5** (`AGENT_REAL_STREAMING=true`): TTFT p50 giảm từ `5867.7 ms` xuống `4306.9 ms` (-26.6%), p95 giảm từ `13964.4 ms` xuống `8072.3 ms` (-42.2%); các câu online dài có chữ đầu hiện sớm hơn tổng thời gian từ `370 ms` đến `1.63 s`.

### Lệnh `curl -N` kiểm tra streaming trên production sau deploy *(CHƯA CHẠY)*
Chạy sau khi triển khai và bật `AGENT_REAL_STREAMING=true` trên máy chủ để xác nhận nginx host không gom buffer (`delta` in ra rải rác kèm timestamp tăng dần trước `final_answer`):
```bash
curl -N -sS -X POST "https://<DOMAIN>/api/v1/agent/chat" \
  -H "Content-Type: application/json" \
  -H "Accept: text/event-stream" \
  -H "Authorization: Bearer <FARMER_OR_ADMIN_JWT>" \
  -d '{"message":"Nguyên tắc 4 đúng trong sử dụng thuốc BVTV là gì? Trả lời ngắn gọn 4 gạch đầu dòng."}' \
  | awk '{ print strftime("[%H:%M:%S]"), $0; fflush(); }'
```
*(Chưa commit/push — chờ chủ dự án xác nhận.)*

### Review & sửa bổ sung (Claude, 2026-12-07)
**Phát hiện khi review:**
- Test cũ chỉ giả lập `call_react_turn`, nên khi bật cờ agent rơi về Offline. Câu "`test_delta_never_leaks_banned_medicines` PASS khi bật cờ" vì vậy **chưa đi qua đường stream**.
- Ép test cũ qua đường stream thì test đó hỏng: các `delta` không chứa cảnh báo PHI (chỉ `final_answer` có). Không lộ tên thuốc.

**Đã sửa:**
- `react_agent.py`, đối chiếu cuối stream:
  - hậu kiểm chỉ nối thêm ở cuối → phát nốt phần đuôi bằng `delta`;
  - nội dung đổi ở giữa → `answer_reset` (`reason: final_sync`) rồi phát lại toàn văn.
  - Bất biến: nối các `delta` sau reset cuối **luôn bằng** `final_answer.answer`.
- `answer_reset` có thêm `reason` (`tool_call` | `upstream_error` | `empty_response` | `final_sync`). Đã cập nhật `api-contracts.md` Mục 4.1.
- `measure_agent_latency.py` không tính lại TTFT khi reset là `final_sync`, vì người dùng đã thấy chữ từ trước.
- `conftest.py` có bộ chuyển đổi: test giả lập `call_react_turn` tự chạy qua `stream_react_turn`, chữ cắt 7 ký tự mỗi chunk, lượt gọi tool giữ nguyên `Content`. Chỉ kích hoạt khi `call_react_turn` là Mock, nên không bao giờ gọi Gemini thật.
- `test_task41_real_streaming.py`: test_01 và test_02 kiểm `delta == final_answer`; thêm test_02b (liều bị giữ nhưng không vi phạm); kiểm `reason` của reset.

**Kết quả test:**
- pytest 14 file với `AGENT_REAL_STREAMING=false`: 221 passed, 1 skipped, 1 failed.
- Cùng bộ đó với `AGENT_REAL_STREAMING=true`: 221 passed, 1 skipped, 1 failed.
- Test hỏng ở cả hai chế độ là lỗi có sẵn `test_task34::test_draft_datasets_pass_schema_and_approved_urls` (13 URL khi chạy không nối DB).
- Web `npm test`: 13/13.

**Đo lại:**
- **Môi trường:** 3 bản agent chạy local cùng lúc (`main` @ `95029a3`, nhánh cờ tắt, nhánh cờ bật). Core giả ở máy (thời tiết 300 ms, kho thuốc 250 ms), không chạm Supabase. Gemini thật `gemini-3.5-flash-lite`, cache tắt.
- **Cách chạy:** 12 câu × 3 vòng, thứ tự 3 bản xáo ngẫu nhiên mỗi câu. Khởi động 2 lượt mỗi bản trước khi đo.
- **Loại trừ:** các lượt rơi Offline do Gemini trả **429 hết quota** (main 8, tắt 6, bật 8 trên 36 mỗi bản).

| Trung vị (online) | main | nhánh, cờ tắt | nhánh, cờ bật |
|---|---|---|---|
| TTFT tất cả (ms) | 3844 (n=28) | 3413 (n=30) | **2283** (n=28) |
| Tổng thời gian tất cả (ms) | 3873 | 3415 | 3402 |
| no_tool: TTFT / tổng | 1391 / 1412 | 1561 / 1562 | **657** / 1418 |
| single_tool: TTFT / tổng | 4265 / 4283 | 2683 / 2684 | 2742 / 3196 |
| multi_tool: TTFT / tổng | 4204 / 4273 (n=5) | 5912 / 5914 | 3422 / 5395 |
| phi_or_banned: TTFT / tổng | 4854 / 4884 | 3550 / 3552 | 2772 / 3575 (n=3) |

- **So cặp theo từng câu**, trung vị chênh lệch so với `main`:
  - cờ tắt: TTFT −450 ms (8/11 câu nhanh hơn), tổng −492 ms;
  - cờ bật: TTFT **−1036 ms (10/10 câu nhanh hơn)**, tổng −585 ms (8/10).
- **Cờ bật:** chữ đầu hiện sớm hơn lúc xong trung vị **768 ms**.
- **Giới hạn:**
  - quota 429 làm mất mẫu, nhất là nhóm PHI ở bản bật cờ (chỉ còn n=3);
  - số theo từng nhóm còn dao động. Chỉ nên dựa vào số "so cặp theo câu" và số "tất cả".
- **Theo dõi:** 13/28 lượt online của bản bật cờ có `answer_reset` loại `final_sync`, do câu chỉ ghi liều bị giữ và được trả lại ở cuối. Người dùng thấy chữ chạy, rồi cuối lượt cả đoạn được thay một lần. Đề xuất phiếu sau giảm tỉ lệ này. Hướng: liều có nguồn trong `allowed_medicines` (kho đã lọc PHI) thì cho phát sớm.
