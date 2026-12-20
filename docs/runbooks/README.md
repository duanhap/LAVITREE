# Runbook cảnh báo Agent (TASK-43)

Cảnh báo hiện trên tab **Giám sát** của `/admin/traces` (tính khi đọc, `GET /api/v1/agent/observability/alerts`).
Quy tắc nằm ở `backend/agent-service/app/observability/alert_rules.py`. Mỗi cảnh báo dẫn tới một runbook dưới đây.

| Cảnh báo | Mức | Runbook |
|---|---|---|
| `AgentDown` (trang admin tự dựng khi Lavi không trả lời) | critical | [agent-down.md](agent-down.md) |
| `AgentHighLatencyP95` | warning | [agent-high-latency.md](agent-high-latency.md) |
| `AgentHighErrorRate` | critical | [agent-high-error-rate.md](agent-high-error-rate.md) |
| `AgentHighOfflineFallback` | critical | [agent-offline-fallback.md](agent-offline-fallback.md) |
| `AgentErrorBudgetFastBurn` | critical | [agent-error-budget-burn.md](agent-error-budget-burn.md) |
| `AgentStreamFinalSyncHigh` | info | [agent-stream-final-sync.md](agent-stream-final-sync.md) |

Nguyên tắc chung:
- Cảnh báo theo **triệu chứng người dùng gặp**, không theo CPU/RAM. Cửa sổ 15 phút chỉ xét khi có ≥ 10 request.
- Runbook **không** chứa lệnh chạy lên production hay Supabase. Bước nào cần quyền hạ tầng thì **báo chủ dự án**.

## Cảnh báo Nhận diện ảnh (TASK-44)

Hiện trên tab **Nhận diện ảnh** của `/admin/traces?service=vision` (tính khi đọc, `GET /api/v1/admin/stats/vision/alerts`).
Quy tắc nằm ở `backend/core-api/src/Lavitree.Infrastructure/Services/VisionStatsService.cs` (`EvaluateAlerts`).
Cửa sổ 30 phút chỉ xét khi có ≥ 10 request, trừ `VisionServiceDown`.

| Cảnh báo | Mức | Runbook |
|---|---|---|
| `VisionServiceDown` | critical | [vision-service-down.md](vision-service-down.md) |
| `VisionHighErrorRate` | critical | [vision-high-error-rate.md](vision-high-error-rate.md) |
| `VisionHighLatencyP95` | warning | [vision-high-latency.md](vision-high-latency.md) |
| `VisionOodSpike` | warning | [vision-ood-spike.md](vision-ood-spike.md) |
| `VisionConfidenceDrift` | warning | [vision-confidence-drift.md](vision-confidence-drift.md) |
| `VisionExpertAccuracyLow` | warning | [vision-expert-accuracy-low.md](vision-expert-accuracy-low.md) |
