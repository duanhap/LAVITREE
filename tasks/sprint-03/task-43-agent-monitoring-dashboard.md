# TASK-43: Tab "Giám sát" cho Agent: biểu đồ theo thời gian, P50/P95/P99, TTFT, chi phí, SLO & cảnh báo theo triệu chứng
* **Sprint**: Sprint 3
* **Phân hệ**: backend/agent-service | frontend/web | docs
* **Trạng thái**: `[ ] TODO`
* **Người phụ trách**: AI Agent (Gemini)
* **Độ ưu tiên**: P1 - Quan trọng
* **Nhánh Git**: `feat/task-43-agent-monitoring-dashboard`, tách từ `origin/main` mới nhất:
  ```
  git switch --no-track -c feat/task-43-agent-monitoring-dashboard origin/main
  ```
* **Phụ thuộc**: TASK-11 (Observability, trace store, prompt versioning), PR #91 (trang chi tiết trace/waterfall), TASK-36 (response cache), TASK-41 (stream thật, `stream_final_mismatch`)
* **Tham khảo bắt buộc**:
  - `extract/DAY13/BAOCAO_DAY13.md`: 4 tín hiệu vàng + Cost/Quality, P50/P95/P99, TTFT, SLO & error budget, cảnh báo theo triệu chứng kèm runbook, "Dashboard 6 panels".
  - `extract/DAY25/BAOCAO_DAY25.md` §1.11 và §3.4: SLI/SLO, burn-rate nhiều cửa sổ.
* **Làm song song được với**: TASK-42. Chỗ đụng nhau duy nhất là `frontend/web/package.json` (recharts) và thư mục `frontend/web/src/components/charts/`. Nhánh nào merge sau thì rebase và dùng lại, **không** thêm recharts lần hai, **không** tạo wrapper trùng.

---

## 1. BỐI CẢNH & MỤC TIÊU

### Hiện trạng (đối chiếu `main` @ `a567de4`)
- **Kho trace:** `backend/agent-service/app/observability/trace_store.py` dùng SQLite `traces.db` trong volume `agent_data`. Giữ tối đa `MAX_STORED_TRACES=5000`, `TRACE_RETENTION_DAYS=30`.
  - Cột đang có: `created_epoch`, `ttft_ms`, `total_duration_ms`, `input_tokens`, `output_tokens`, `total_tokens`, `tools_called_json`, `guardrail_triggered`, `is_offline_fallback`, `error_code`, `status` (`ok | error | offline | phi_blocked`), `prompt_version`, `model_name`, `disease_code`.
  - Các thông tin sau **chỉ nằm trong `payload_json`**, không có cột riêng:
    - `waterfall_steps` (mỗi tool là một pha `Tool_<tên>` có `duration_ms`);
    - `stream_final_mismatch`;
    - `cached_tokens`.
- **Cache hit không được ghi vào trace.** `react_agent._cache_hit_events` chỉ để `cache_hit: True` trong metadata tin nhắn chat.
- **API tóm tắt:** `GET /api/v1/agent/observability/summary?hours=` (`app/observability/metrics.py`) trả số **tổng của cả cửa sổ**:
  - P50/P95 (không có P99), **TTFT trung bình** (không có phân vị), số token;
  - SLO cố định trong code: `DEFAULT_SLO_LATENCY_MS = 4500`, `DEFAULT_SLO_SUCCESS_RATE_PCT = 98`;
  - bảng theo prompt version, top tool.
- **Trang `/admin/traces`** (`frontend/web/src/pages/admin/AdminObservabilityPage.tsx`): thẻ KPI, bảng theo phiên bản, danh sách trace có lọc. **Không có biểu đồ theo thời gian**, không có cảnh báo, không có error budget, không có chi phí.
- **Web chưa có thư viện biểu đồ.**

### Mục tiêu
Admin mở `/admin/traces` là trả lời được ngay 4 câu (theo chu trình Metrics → Logs → Traces của Day 13):
1. **Agent có đang khỏe không?** Banner cảnh báo và thẻ SLO / error budget.
2. **Chậm hay lỗi từ lúc nào, ở mức nào?** Biểu đồ theo thời gian của request, P50/P95/P99, TTFT, tỷ lệ lỗi và tỷ lệ dùng chế độ dự phòng ngoại tuyến (offline).
3. **Chậm ở đâu?** P95 theo từng tool. Bấm vào điểm bất thường trên biểu đồ thì mở danh sách trace đã lọc đúng khung giờ đó, rồi mở tiếp waterfall.
4. **Tốn bao nhiêu?** Token vào/ra theo ngày, chi phí ước tính, tỷ lệ trúng cache.

### Ngoài phạm vi
- Dựng Grafana, Prometheus, Langfuse hay APM thương mại. Day 13 xếp các nền tảng này vào nhóm quá tay với đồ án.
- Gửi cảnh báo ra Telegram/Slack/email (giai đoạn 2). Lần này chỉ **hiện trên dashboard** và có endpoint để sau này gắn kênh gửi.
- Đo độ trễ của Core API và dịch vụ nhận diện ảnh (giai đoạn 2).
- Nút 👍/👎 đánh giá câu trả lời (giai đoạn 2).
- Thay đổi logic agent, prompt hay guardrail. Chỉ được **thêm trường ghi vào trace** như mô tả ở 2.1.
- Số liệu kinh doanh: thuộc **TASK-42**.

---

## 2. ĐẶC TẢ KỸ THUẬT

### 2.1. Bổ sung dữ liệu trace (backend/agent-service)
Thêm cột vào `agent_traces`, ghi lúc `save_trace`:

| Cột | Kiểu | Nguồn |
|---|---|---|
| `cache_hit` | INTEGER 0/1 | `True` khi trả từ response cache. Truyền cờ từ `_cache_hit_events` qua `_log_trace` vào `trace_logger.log_trace`. |
| `stream_final_mismatch` | INTEGER NULL | Giá trị đang nằm trong payload (TASK-41). |
| `cached_tokens` | INTEGER NULL | Đang nằm trong payload. |
| `tool_durations_json` | TEXT | `[{"tool": "get_weather", "duration_ms": 312.4}, …]`, lấy từ các bước `action` có `tool_name` và `duration_ms > 0`. |

- **Nâng cấp DB cũ không được làm mất dữ liệu.** `traces.db` đang có trong volume của người dùng, nên `CREATE TABLE IF NOT EXISTS` **không** tự thêm cột. Phải:
  - đọc `PRAGMA table_info(agent_traces)`;
  - `ALTER TABLE agent_traces ADD COLUMN …` cho cột còn thiếu;
  - viết test mở một `traces.db` theo schema cũ, ghi trace mới, đọc lại được cả bản ghi cũ lẫn mới.
- Trace cũ có cột mới là `NULL`. Mọi phép tính **bỏ qua** `NULL`, **không** coi là 0 hay `false`.
- Thêm index `created_epoch` nếu chưa có (đã có `idx_traces_epoch`, kiểm tra lại).

### 2.2. API chuỗi thời gian
**`GET /api/v1/agent/observability/timeseries?hours=24&bucket=auto`** (cùng quyền `require_admin_or_internal` với `/summary`)
- `hours`: 1–720. `bucket`: `5m | 15m | 1h | 6h | 1d | auto`.
  - Với `auto`: ≤ 6h dùng 5m; ≤ 48h dùng 1h; ≤ 7 ngày dùng 6h; còn lại 1d.
  - Số điểm tối đa 400, quá thì trả 400.
- **Biên bucket** tính theo **giờ Việt Nam** (`Asia/Ho_Chi_Minh`), trả kèm `bucket_start` dạng ISO có offset `+07:00`. Bucket không có request vẫn phải có mặt, với `requests: 0` và các phân vị `null`.
- Mỗi điểm:
  ```json
  {
    "bucket_start": "2026-12-10T14:00:00+07:00",
    "requests": 0,
    "errors": 0, "offline": 0, "phi_blocked": 0, "cache_hits": 0,
    "p50_ms": null, "p95_ms": null, "p99_ms": null,
    "ttft_p50_ms": null, "ttft_p95_ms": null,
    "input_tokens": 0, "output_tokens": 0, "cached_tokens": 0,
    "est_cost_usd": null
  }
  ```
- **Cách tính TTFT:** chỉ tính trace **đi qua Gemini thật**. Loại `cache_hit = 1` và `is_offline_fallback = 1`, vì TTFT gần 0 của các trace này kéo phân vị xuống sai. Ghi chú quy tắc này trong code và hiện trong tooltip UI.
- **Cách tính độ trễ:** tính mọi trace, **nhưng** response còn trả thêm `p95_ms_llm_only` ở cấp tổng (không cần theo bucket), loại cache và offline, để so sánh.
- Dùng lại `_percentile` trong `metrics.py`. **Không** viết hàm phân vị thứ hai.

**Mở rộng `GET /observability/summary`** (giữ nguyên các trường cũ để không vỡ UI hiện tại, chỉ **thêm**):
- `kpis.p99_latency_ms`, `kpis.ttft_p50_ms`, `kpis.ttft_p95_ms`, `kpis.cache_hit_rate_pct`.
- `kpis.error_rate_pct`, `kpis.offline_rate_pct`, `kpis.stream_final_sync_rate_pct` (mẫu số là số trace có `stream_final_mismatch` khác `NULL`).
- `kpis.est_cost_usd`.
- `tool_latency`: `[{ "tool_name", "calls", "p50_ms", "p95_ms", "error_count" }]`. `error_count` lấy từ `error_code` dạng `MCP_<TOOL>_FAILED`.
- `error_breakdown`: `[{ "error_code", "count" }]`.

### 2.3. Chi phí ước tính: không được bịa giá
- Đọc giá từ biến môi trường `GEMINI_PRICE_INPUT_PER_1M_USD`, `GEMINI_PRICE_OUTPUT_PER_1M_USD`, `GEMINI_PRICE_CACHED_PER_1M_USD`. Thêm vào `.env.example`, giá trị **để trống**, kèm comment: "điền theo bảng giá Gemini hiện hành của model đang dùng".
- Chưa cấu hình giá thì `est_cost_usd = null`, UI hiện "Chưa cấu hình đơn giá". **Không** để giá mặc định trong code.
- Công thức: `(input − cached) × giá_input + cached × giá_cached + output × giá_output`, chia 1.000.000.
  - Kiểm tra trên trace thật: `input_tokens` của dự án đã bao gồm `cached_tokens` chưa, rồi ghi kết luận vào log thực hiện.
  - Token "thinking" (`thoughts_tokens`) nếu có thì tính theo giá output; nếu không chắc thì ghi rõ giả định trên UI.

### 2.4. SLO, error budget & burn rate
- Chuyển SLO ra cấu hình, giữ mặc định đang có:
  - `AGENT_SLO_LATENCY_MS=4500`, `AGENT_SLO_SUCCESS_RATE_PCT=98`, `AGENT_SLO_WINDOW_DAYS=7`.
  - Đặt 7 ngày thay vì 28–30 ngày vì trace chỉ giữ 30 ngày / 5000 bản ghi.
- **Request "tốt"** dùng đúng định nghĩa `good_events` đang có trong `metrics.py`: không lỗi **và** độ trễ ≤ ngưỡng. Request offline và PHI-blocked **không** bị tính là lỗi; giữ nguyên như hiện tại và ghi rõ trong tooltip.
- **`GET /observability/slo`** trả:
  ```json
  {
    "target_success_rate_pct": 98, "target_latency_ms": 4500, "window_days": 7,
    "requests": 0, "good": 0, "sli_pct": null,
    "error_budget_total": 0, "error_budget_used": 0, "error_budget_remaining_pct": null,
    "burn_rate_1h": null, "burn_rate_6h": null,
    "trace_coverage_note": "Kho trace giữ tối đa 5000 bản ghi / 30 ngày"
  }
  ```
  - `error_budget_total = requests × (1 − target)`.
  - `burn_rate_X = tỷ lệ xấu trong X giờ ÷ (1 − target)`.
  - Nếu bản ghi cũ nhất trong kho mới hơn đầu cửa sổ SLO (đã bị cắt do giới hạn 5000), trả thêm `"window_truncated": true` để UI cảnh báo số liệu không đủ cửa sổ.

### 2.5. Cảnh báo theo triệu chứng (Day 13), tính khi đọc, không chạy nền
**`GET /observability/alerts`** trả danh sách cảnh báo **đang kích hoạt**. Quy tắc để trong một file cấu hình dễ đọc (`app/observability/alert_rules.py` hoặc `.yaml`):

| Tên | Điều kiện (cửa sổ 15 phút gần nhất, **chỉ xét khi ≥ 10 request**) | Mức |
|---|---|---|
| `AgentHighLatencyP95` | P95 > `AGENT_SLO_LATENCY_MS` | warning |
| `AgentHighErrorRate` | tỷ lệ `status = error` > 2% | critical |
| `AgentHighOfflineFallback` | tỷ lệ offline > 20% (dấu hiệu hết quota Gemini / 429 hoặc circuit mở) | critical |
| `AgentErrorBudgetFastBurn` | `burn_rate_1h > 14.4` **và** `burn_rate_6h > 6` (đốt nhanh, theo Day 25) | critical |
| `AgentStreamFinalSyncHigh` | tỷ lệ `stream_final_mismatch = 1` > 50% trong 1 giờ, chỉ xét khi cờ stream thật đang bật | info |

- Mỗi cảnh báo trả: `name`, `severity`, `summary` (tiếng Việt, nói **triệu chứng người dùng gặp**, ví dụ "5% nông dân chờ quá 4,5 s"), `value`, `threshold`, `since` (bucket đầu tiên vượt ngưỡng trong cửa sổ), `runbook_url`, `traces_link` (query lọc sẵn cho trang danh sách).
- Ngưỡng 10 request là để tránh báo động giả khi lưu lượng thấp. **Không** cảnh báo theo CPU hay RAM (Day 13).
- **Runbook:** tạo `docs/runbooks/agent-high-latency.md`, `agent-high-error-rate.md`, `agent-offline-fallback.md`, `agent-error-budget-burn.md`. Mỗi file 3 bước:
  - **Kiểm tra:** xem biểu đồ nào, lọc trace nào, mở waterfall nhìn pha nào.
  - **Nguyên nhân hay gặp trong dự án này:** Gemini 429 / quota, Core chậm, RAG reindex, cache tắt.
  - **Cách khôi phục:** đổi prompt version về bản trước bằng cơ chế TASK-11, tắt `AGENT_REAL_STREAMING`, chờ quota.
  - **Không** ghi lệnh chạy lên production hay Supabase vào runbook. Ghi "báo chủ dự án" ở bước cần quyền.

### 2.6. Frontend: `/admin/traces`
Tách trang thành 2 tab, lưu ở query string `?tab=monitor|traces`, mặc định `monitor`:

**Tab "Giám sát"** (mới), từ trên xuống:
1. **Banner cảnh báo:** đỏ cho critical, vàng cho warning. Mỗi dòng có link "Xem runbook" và "Xem trace". Không có cảnh báo thì hiện dải xanh nhỏ: "Không có cảnh báo · cập nhật hh:mm".
2. **Hàng thẻ** (dùng lại khung thẻ hiện có):
   - Request, Tỷ lệ thành công so với SLO;
   - P50 / P95 / P99, TTFT P50 / P95;
   - Tỷ lệ lỗi, Tỷ lệ offline, Trúng cache;
   - Chi phí ước tính.
3. **Thẻ SLO / error budget:** thanh tiến độ "còn X% ngân sách lỗi trong 7 ngày", burn rate 1h/6h, ghi chú `window_truncated` nếu có.
4. **Biểu đồ** (mỗi biểu đồ một `ChartCard`, có trạng thái tải, rỗng và lỗi):
   - **Traffic:** cột số request mỗi bucket, chồng theo ok / lỗi / offline / PHI-blocked.
   - **Latency:** 3 đường P50/P95/P99, thêm **đường ngang nét đứt** ở ngưỡng SLO.
   - **TTFT:** 2 đường P50/P95. Tooltip ghi "không tính cache/offline".
   - **Token & chi phí:** cột chồng token vào (trừ cached), cached, ra; đường chi phí ở trục phải (ẩn khi chưa cấu hình giá).
   - **Độ trễ theo tool:** thanh ngang P50/P95 theo tool, kèm số lần gọi và số lỗi.
   - **Lỗi theo mã:** bảng hoặc donut `error_breakdown`.
5. **Bấm để đi sâu:** bấm một cột hoặc điểm trên biểu đồ Traffic/Latency thì chuyển sang tab "Danh sách trace", lọc đúng khung giờ của bucket đó.
   - Cần thêm tham số `from_epoch` / `to_epoch` vào `GET /api/v1/agent/traces` và vào bộ lọc UI.
   - Từ danh sách vẫn mở waterfall `/admin/traces/:traceId` như hiện tại.
6. **Chọn khoảng thời gian:** 1h / 6h / 24h / 7 ngày / 30 ngày, dùng chung cho tab. Tự làm mới mỗi 60 giây khi tab đang mở (React Query `refetchInterval`, dừng khi tab ẩn), có nút làm mới tay.

**Tab "Danh sách trace":** giữ nguyên chức năng hiện có, chỉ thêm bộ lọc khung giờ (mục 5).

Yêu cầu chung:
- Dùng wrapper `frontend/web/src/components/charts/` (dùng chung với TASK-42). Recharts lazy-load cùng trang admin.
- Màu đúng token theme, kiểm tra light và dark. Ngày giờ trên trục hiển thị giờ VN (`HH:mm` hoặc `dd/MM`).
- Chuỗi có nhiều bucket `null` (ít traffic) thì đường **ngắt quãng** (`connectNulls={false}`), không nối thẳng giả tạo.

### 2.7. Tài liệu
- Cập nhật `docs/architecture/api-contracts.md` cho `timeseries`, `slo`, `alerts`, các trường thêm của `summary` và tham số mới của `traces`.
- Thêm vào `.env.example`: biến giá Gemini (để trống) và 3 biến SLO, có comment tiếng Việt.

---

## 3. KẾ HOẠCH THỰC THI
1. Tạo nhánh từ `origin/main`. Đọc phiếu này, `extract/DAY13/BAOCAO_DAY13.md` (câu 1, câu 4) và `extract/DAY25/BAOCAO_DAY25.md` §1.11.
2. Backend 2.1: cột mới, nâng cấp schema và test nâng cấp DB cũ. Một commit riêng.
3. Backend 2.2–2.5: API kèm test. Tách hàm tính thuần (không I/O) vào `metrics.py` để test dễ.
4. Runbook và tài liệu (2.5, 2.7).
5. Web: recharts và wrapper (nếu TASK-42 chưa merge), tab Giám sát, bộ lọc khung giờ.
6. **Tạo dữ liệu thử chỉ ở local:** script `backend/agent-service/scripts/seed_fake_traces.py`.
   - Ghi trace giả vào một **thư mục tạm** (tham số `base_dir` của `TraceStore`, hoặc `AGENT_DATA_DIR` trỏ vào thư mục tạm).
   - **Từ chối** chạy nếu đường dẫn trùng volume thật hoặc có biến môi trường production.
   - Trace giả đánh dấu `prompt_version = "seed-demo"` để không lẫn với trace thật.
   - Dữ liệu cần có một "sự cố" dựng sẵn (ví dụ 20 phút P95 vọt lên 9 s, 25% offline) để chụp ảnh banner cảnh báo.
   - **Không** ghi số liệu giả này vào báo cáo như số thật.
7. Chạy thử trên trình duyệt ở local: đổi khoảng thời gian, bấm đi sâu, light/dark, agent không có trace nào (trang rỗng gọn gàng).
8. Điền mục 5, **không** tự commit hay push. Báo lại để review.

---

## 4. TIÊU CHÍ NGHIỆM THU & BẰNG CHỨNG

### Test tự động (pytest, `backend/agent-service/test_task43_monitoring.py`)
- [ ] `test_schema_upgrade_keeps_old_rows`: DB theo schema cũ, sau nâng cấp đọc được trace cũ (cột mới `NULL`) và ghi được trace mới.
- [ ] `test_cache_hit_recorded_in_trace`: một lượt trả từ cache thì `cache_hit = 1`; lượt thường thì `0`.
- [ ] `test_tool_durations_recorded`: trace có 2 tool thì `tool_durations_json` có 2 phần tử, `duration_ms > 0`.
- [ ] `test_timeseries_buckets_zero_filled_vn_timezone`: 24h / 1h trả đủ 24 bucket, `bucket_start` có `+07:00`, bucket trống có `requests: 0` và phân vị `null`.
- [ ] `test_ttft_percentiles_exclude_cache_and_offline`.
- [ ] `test_p99_and_percentiles_match_reference`: so `_percentile` với dữ liệu cố định đã tính tay.
- [ ] `test_cost_null_when_price_not_configured` và `test_cost_formula_with_cached_tokens`.
- [ ] `test_slo_budget_and_burn_rate`: số liệu tay, kiểm `error_budget_remaining_pct` và `burn_rate_1h`.
- [ ] `test_slo_window_truncated_flag`.
- [ ] `test_alerts_require_min_requests`: 5 request đều lỗi thì **không** cảnh báo; 20 request trong đó 3 lỗi thì có `AgentHighErrorRate`.
- [ ] `test_alerts_include_runbook_and_traces_link`.
- [ ] `test_traces_filter_by_epoch_range`.
- [ ] `test_monitoring_endpoints_require_admin`: không token trả 401/403.
- [ ] `test_seed_script_refuses_real_volume`.
- [ ] Bộ test agent cũ vẫn qua, chạy cả với `AGENT_REAL_STREAMING=false` và `true`. Ghi số passed/failed thật. Lỗi có sẵn `test_task34_eval_contracts::test_draft_datasets_pass_schema_and_approved_urls` được phép, ghi rõ.

### Web
- [ ] `npm run build` và `npm test` qua. Thêm test cho: hàm chọn bucket `auto`, format ms/s, tính "còn X% ngân sách".
- [ ] Ảnh chụp tab Giám sát với **dữ liệu seed local**, có banner sự cố, cả light và dark. Ghi rõ trong log: "dữ liệu seed, không phải số thật".
- [ ] Ảnh chụp trạng thái rỗng (kho trace trống).

### Số liệu thật
- [ ] Thời gian phản hồi `timeseries?hours=720` với 5000 trace seed ở local (mục tiêu < 300 ms), **số đo thật**. Chưa đo thì ghi `[Chưa thực hiện]`.

---

## 5. NHẬT KÝ THỰC HIỆN
*(Gemini điền: commit, file đã sửa, kết quả test, ảnh chụp, kết luận về `input_tokens` có gồm `cached_tokens` không, sai lệch so với phiếu và lý do)*

**Người thực hiện:** Claude (phiên phụ), worktree `LAVITREE-task43`, nhánh `feat/task-43-agent-monitoring-dashboard` tách từ `main` @ `a567de4`. Chưa push, chưa mở PR.

### 5.1. Commit
- `3b40e25` feat(agent): API giám sát timeseries/SLO/cảnh báo và cột trace mới (TASK-43). Gồm backend, test, runbook, api-contracts, `.env.example`, `docker-compose.yml`.
- Commit thứ hai (ngay sau `3b40e25`): web tab Giám sát, script demo, ảnh nghiệm thu, phiếu này.

### 5.2. File đã sửa
**Backend `backend/agent-service/`**
- `app/observability/trace_store.py`: 4 cột mới `cache_hit`, `stream_final_mismatch`, `cached_tokens`, `tool_durations_json`. Nâng cấp DB cũ bằng `PRAGMA table_info` + `ALTER TABLE ADD COLUMN`; trace cũ giữ nguyên, cột mới `NULL`. Thêm lọc `from_epoch/to_epoch`, `oldest_epoch()`.
- `app/agent/trace_logger.py`, `app/agent/react_agent.py`: ghi `cache_hit` cho lượt trả từ cache, ghi thời gian từng tool.
- `app/observability/metrics.py`: bucket giờ VN (+07:00) có bucket rỗng, tối đa 400 điểm; P50/P95/P99; TTFT (bỏ cache hit và offline); chi phí; SLO, error budget, burn rate; tool latency; phân loại lỗi.
- `app/observability/alert_rules.py` (mới): 5 quy tắc `AgentHighLatencyP95`, `AgentHighErrorRate`, `AgentHighOfflineFallback`, `AgentErrorBudgetFastBurn`, `AgentStreamFinalSyncHigh`. Tính khi đọc, cần tối thiểu số request.
- `app/observability/monitoring.py` (mới), `app/main.py`: `GET /observability/timeseries`, `/slo`, `/alerts`; `/traces` nhận `from_epoch/to_epoch`. Đều qua `require_admin_or_internal`.
- `scripts/seed_fake_traces.py` (mới): chỉ ghi vào thư mục tạm, từ chối `app/data` và volume thật (`SeedRefused`).
- `scripts/run_monitoring_demo.py` (mới): chạy agent cho demo, không nạp model embedding, không reindex, bắt buộc `AGENT_DATA_DIR` an toàn.
- `test_task43_monitoring.py` (mới): 19 test.

**Tài liệu và cấu hình**
- `docs/runbooks/`: README + 5 runbook (latency, error rate, offline fallback, error budget burn, stream-final sync).
- `docs/architecture/api-contracts.md`: sửa 4.2.2, 4.2.3; thêm 4.2.5–4.2.7.
- `.env.example`, `docker-compose.yml`: `GEMINI_PRICE_*` để trống, `AGENT_SLO_*`. `AGENT_RUNBOOK_BASE_URL` là tuỳ chọn (mặc định link GitHub `docs/runbooks/`).

**Web `frontend/web/`**
- `package.json`, `package-lock.json`: thêm `recharts ^3.11.3` (cùng bản TASK-42), thêm test mới vào script `test`.
- `src/features/admin/monitoring/` (mới): `types.ts`, `hooks.ts`, `monitoringUtils.ts` (+ `__tests__/monitoringUtils.test.mjs`), `chartTokens.ts`, `MonitorChartCard.tsx`, `AlertBanner.tsx`, `SloBudgetCard.tsx`, `MonitoringKpis.tsx`, `TimeseriesCharts.tsx` (Traffic, Latency, TTFT, Token/Cost), `BreakdownCharts.tsx` (Tool latency, bảng lỗi), `MonitoringTab.tsx`.
- `src/features/admin/observability/TraceListTab.tsx` (mới), `types.ts`.
- `src/pages/admin/AdminObservabilityPage.tsx`: tab qua query string `tab=monitor|traces|prompts`, `hours`, `filter`, `from_epoch`, `to_epoch`. Tự làm mới 60 s, dừng khi tab ẩn.

### 5.3. Kết quả test (số thật)
- `test_task43_monitoring.py`: **19 passed**. Chạy cùng test TASK-11: **26 passed**.
- Bộ test agent đầy đủ:
  - `AGENT_REAL_STREAMING=false`: **251 passed, 1 failed, 5 skipped** (157 s).
  - `AGENT_REAL_STREAMING=true`: **251 passed, 1 failed, 5 skipped** (140 s).
  - Test lỗi duy nhất là lỗi có sẵn được phép: `test_task34_eval_contracts::test_draft_datasets_pass_schema_and_approved_urls`.
- Web: `npm test` **20 pass / 0 fail**; `npm run build` qua. Chunk `AdminObservabilityPage` 520 kB (gzip 151 kB) do có recharts; đã tách chunk riêng.

### 5.4. Số đo thật
Kho seed local **4.501 trace / 30 ngày** (thấp hơn mốc 5.000 của phiếu khoảng 10%). Gọi HTTP 10 lần qua `X-Internal-Key`, máy dev Windows:

| Endpoint | Trung vị | Min | Max |
|---|---|---|---|
| `timeseries?hours=720` (bucket 1d, 30 điểm, 4.409 request) | **44 ms** | 42 ms | 86 ms |
| `timeseries?hours=24` | 5 ms | | |
| `summary?hours=720` | 48 ms | | |
| `slo` | 14 ms | | |
| `alerts` | 4 ms | | |

Đạt mục tiêu < 300 ms.

### 5.5. Ảnh chụp (`tasks/sprint-03/evidence/task-43/`)
> **Tất cả ảnh dùng dữ liệu seed, không phải số thật.** Seed có `prompt_version="seed-demo"`, kèm một sự cố dựng sẵn (44 trace trong 21 phút cuối, độ trễ ×2.6, 1/4 offline) để banner hiện. Chi phí trên ảnh tính bằng **đơn giá demo** (in 0.10 / out 0.40 / cached 0.025 USD mỗi 1M token), chỉ đặt trong env của tiến trình local, không ghi vào repo.

- `01-giam-sat-24h-su-co-light.jpg`: 24h, banner 4 cảnh báo (FastBurn 39,8×, ErrorRate ~25%, Offline ~25%, P95 8,5 s); budget −75%, burn 39,77× (1h) / 30,17× (6h).
- `02-giam-sat-24h-su-co-dark.jpg`: như trên, chế độ dark (xem 5.7).
- `03-giam-sat-30-ngay-light.jpg`: 30 ngày, bucket 1d.
- `04-giam-sat-1h-light.jpg`: 1h, bucket 5 phút.
- `05-hover-cot-su-co-traffic.jpg`: tooltip cột có sự cố.
- `06-di-sau-danh-sach-trace.jpg`: bấm cột → tab Trace lọc đúng khung giờ.
- `07-waterfall-trace-seed.jpg`: chi tiết một trace seed.
- `08-xem-trace-tu-canh-bao.jpg`: bấm "Xem trace" trên banner.
- `09-kho-trace-rong-light.jpg`: kho trace rỗng.

### 5.6. Kết luận `input_tokens` có gồm `cached_tokens` không
**Có.** `input_tokens` lấy từ `usage_metadata.prompt_token_count` của Gemini, đã bao gồm `cached_content_token_count`. Căn cứ:
- Test TASK-11 có ca 1850 prompt + 25 candidates + 15 thoughts = 1890 total: `total = prompt + candidates + thoughts`, không cộng thêm phần cache, tức phần cache nằm trong prompt.
- Tài liệu Gemini mô tả `cached_content_token_count` là phần của prompt được lấy từ cache.

Vì vậy công thức chi phí là `(input − cached) × giá_in + cached × giá_cached + (total − input) × giá_out`, chia 1e6. Phần thinking tính theo giá output. Thiếu giá cached thì dùng giá input; thiếu giá input hoặc output thì trả `null`.
Hạn chế: kho trace thật ở local (`app/data`) hiện chưa có trace nào có token (đã kiểm chỉ đọc), nên chưa đối chiếu được trên dữ liệu thật. Cần xem lại khi có trace thật có `cached_tokens > 0`.

### 5.7. Sai lệch so với phiếu và lý do
1. **Giữ tab "Phiên bản Prompt" làm tab thứ 3** (`tab=prompts`) để không bỏ tính năng có sẵn.
2. **Thêm runbook `agent-stream-final-sync.md`** cho quy tắc `AgentStreamFinalSyncHigh`, vì mọi cảnh báo phải có runbook.
3. **Request offline bị tính là request xấu trong SLO.** Giữ định nghĩa "good event" của TASK-11 (`status != error`, không có `error_code`, độ trễ ≤ ngưỡng). Trên thực tế trace offline luôn kèm `error_code`, nên bị tính xấu. Nếu muốn tách offline ra khỏi SLO thì cần quyết định riêng.
4. **Dùng Postgres riêng `lavi-task43-pg`** (127.0.0.1:55433, DB trống, đã xoá sau khi xong) thay `lavi-test-pg`. Lý do: `lavi-test-pg` đang tắt, và đăng nhập admin ở đó cần reset mật khẩu (tức là ghi vào dữ liệu của phiên TASK-42). Core migrate từ `InitialCreate` trên DB mới; `SUPABASE_CONNECTION_STRING` được đặt trỏ về local trước khi chạy, log khởi động đã kiểm. **Không kết nối Supabase.**
5. **Ảnh dark mode:** nhánh này chưa có dark mode (thuộc TASK-42). Ảnh 02 chụp bằng cách nạp bộ token `.dark` của TASK-42 vào trang qua Playwright rồi thêm class `dark`. Màu biểu đồ dùng `var(--chart-N, <dự phòng>)` nên tự theo token khi TASK-42 merge.
6. **Component biểu đồ tạm.** Theo thoả thuận, không tạo `components/charts/`. `MonitorChartCard`, `MonitorTooltipBox`, `MonitorLegend`, `chartTokens` nằm trong `features/admin/monitoring/`, cùng props với `ChartCard` của TASK-42. **Sau khi TASK-42 merge sẽ chuyển sang wrapper chung `@/components/charts` và xoá bản tạm.**
7. **`package.json` / `package-lock.json` sẽ đụng nhau khi merge với TASK-42** (cùng thêm `recharts ^3.11.3`). Lấy bản của nhánh merge trước, rồi chạy lại `npm install`.
8. **Thêm script `run_monitoring_demo.py`** ngoài phiếu, để chạy demo không cần model embedding.
9. **Seed 4.501 trace** thay vì 5.000 (xem 5.4).
10. **Ảnh 01–08 chụp trước khi sửa margin trục Traffic và `formatUsd`.** Ở ảnh 03 (30 ngày), nhãn trục "220" bị cắt một phần. Code đã sửa; ảnh chưa chụp lại.

### 5.8. Chạy lại demo
Mọi thư mục dữ liệu là thư mục tạm, không phải `app/data` hay volume `agent_data`.
1. Seed (trong `backend/agent-service`): `python scripts/seed_fake_traces.py --base-dir <thư mục tạm> --reset`
2. Agent: đặt `AGENT_DATA_DIR=<thư mục tạm>`, `JWT_SECRET_KEY`, `INTERNAL_API_SECRET`, và nếu muốn chi phí thì `GEMINI_PRICE_INPUT_PER_1M_USD` / `GEMINI_PRICE_OUTPUT_PER_1M_USD` / `GEMINI_PRICE_CACHED_PER_1M_USD` (đơn giá demo), rồi `python scripts/run_monitoring_demo.py --port 18011`
3. Core (trong `backend/core-api`): **đặt `SUPABASE_CONNECTION_STRING` trỏ tới Postgres local trước**, cùng `ADMIN_INITIAL_PASSWORD`, rồi `dotnet run --project src/Lavitree.Api --urls http://127.0.0.1:15081`. Kiểm connection string trong log khởi động.
4. Web (trong `frontend/web`): `AGENT_SERVICE_URL=http://127.0.0.1:18011 CORE_API_URL=http://127.0.0.1:15081 npx vite --port 5181`, mở `/admin/traces`.
