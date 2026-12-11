# Runbook cảnh báo Agent (TASK-43)

Cảnh báo hiện trên tab **Giám sát** của `/admin/traces` (tính khi đọc, `GET /api/v1/agent/observability/alerts`).
Quy tắc nằm ở `backend/agent-service/app/observability/alert_rules.py`. Mỗi cảnh báo dẫn tới một runbook dưới đây.

| Cảnh báo | Mức | Runbook |
|---|---|---|
| `AgentHighLatencyP95` | warning | [agent-high-latency.md](agent-high-latency.md) |
| `AgentHighErrorRate` | critical | [agent-high-error-rate.md](agent-high-error-rate.md) |
| `AgentHighOfflineFallback` | critical | [agent-offline-fallback.md](agent-offline-fallback.md) |
| `AgentErrorBudgetFastBurn` | critical | [agent-error-budget-burn.md](agent-error-budget-burn.md) |
| `AgentStreamFinalSyncHigh` | info | [agent-stream-final-sync.md](agent-stream-final-sync.md) |

Nguyên tắc chung:
- Cảnh báo theo **triệu chứng người dùng gặp**, không theo CPU/RAM. Cửa sổ 15 phút chỉ xét khi có ≥ 10 request.
- Runbook **không** chứa lệnh chạy lên production hay Supabase. Bước nào cần quyền hạ tầng thì **báo chủ dự án**.
