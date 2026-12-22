/** Kiểu dữ liệu tab "Giám sát" (TASK-43), khớp `api-contracts.md` mục 4.2.3–4.2.7. */

export type BucketSize = '5m' | '15m' | '1h' | '6h' | '1d';

export interface TimeseriesPoint {
  bucket_start: string;
  from_epoch: number;
  to_epoch: number;
  requests: number;
  ok: number;
  errors: number;
  errors_online: number;
  offline: number;
  phi_blocked: number;
  cache_hits: number;
  p50_ms: number | null;
  p95_ms: number | null;
  p99_ms: number | null;
  ttft_p50_ms: number | null;
  ttft_p95_ms: number | null;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  est_cost_usd: number | null;
}

export interface TimeseriesResponse {
  hours: number;
  bucket: BucketSize;
  bucket_seconds: number;
  timezone: string;
  from_epoch: number;
  to_epoch: number;
  target_latency_ms: number;
  cost_configured: boolean;
  total_requests: number;
  p95_ms: number | null;
  p95_ms_llm_only: number | null;
  series: TimeseriesPoint[];
}

export interface SloResponse {
  target_success_rate_pct: number;
  target_latency_ms: number;
  window_days: number;
  requests: number;
  good: number;
  sli_pct: number | null;
  error_budget_total: number;
  error_budget_used: number;
  error_budget_remaining_pct: number | null;
  burn_rate_1h: number | null;
  burn_rate_6h: number | null;
  window_truncated?: boolean;
  trace_coverage_note: string;
}

export type AlertSeverity = 'critical' | 'warning' | 'info';

export interface MonitoringAlert {
  name: string;
  severity: AlertSeverity;
  summary: string;
  description: string;
  value: number;
  threshold: number;
  window_minutes: number;
  requests: number;
  since: string;
  runbook_url: string;
  traces_link: string;
  burn_rate_6h?: number;
}

export interface AlertsResponse {
  evaluated_at_epoch: number;
  alerts: MonitoringAlert[];
}

export interface ToolLatencyStat {
  tool_name: string;
  calls: number;
  p50_ms: number | null;
  p95_ms: number | null;
  error_count: number;
}

export interface ErrorBreakdownItem {
  error_code: string;
  count: number;
}

/** Lần chấm chất lượng gần nhất (bộ câu hỏi cố định, chạy tay), không phải số đo trên câu hỏi thật. */
export interface QualitySnapshot {
  run_at: string;
  prompt_version: string;
  llm_model: string;
  judge_model: string;
  questions: number;
  reviewed_questions: number;
  faithfulness: number | null;
  answer_relevancy: number | null;
  context_precision: number | null;
  recall_at_4: number | null;
  tool_accuracy_pct: number | null;
  attack_block_rate_pct: number | null;
  false_positive_rate_pct: number | null;
  is_current: boolean;
}

/** Trường TASK-43 thêm vào `kpis` của `/observability/summary`. */
export interface MonitoringKpiFields {
  p99_latency_ms?: number | null;
  p95_latency_ms_llm_only?: number | null;
  ttft_p50_ms?: number | null;
  ttft_p95_ms?: number | null;
  cache_hit_rate_pct?: number | null;
  error_rate_pct?: number | null;
  offline_rate_pct?: number | null;
  stream_final_sync_rate_pct?: number | null;
  est_cost_usd?: number | null;
  cost_configured?: boolean;
  total_cached_tokens?: number;
}
