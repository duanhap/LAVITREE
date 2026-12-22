export type TraceStatus = 'ok' | 'phi_blocked' | 'offline' | 'error';
export type TraceFilterMode = 'all' | 'phi' | 'offline' | 'error' | 'slow';

export interface ObservabilitySlo {
  target_latency_ms: number;
  target_success_rate_pct: number;
  current_success_rate_pct: number | null;
  within_slo: boolean;
}

export interface ObservabilityKpis {
  total_requests: number;
  p50_latency_ms: number | null;
  p95_latency_ms: number | null;
  avg_ttft_ms: number | null;
  tool_call_rate_pct: number;
  phi_block_count: number;
  offline_fallback_count: number;
  error_count: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
}

export interface PromptVersionStats {
  prompt_version: string;
  requests: number;
  p50_latency_ms: number | null;
  p95_latency_ms: number | null;
  offline_rate_pct: number;
  phi_block_count: number;
}

export interface ToolCountStat {
  tool_name: string;
  count: number;
}

export interface ObservabilitySummary {
  window_hours: number;
  /** TASK-43 */
  tool_latency?: import('@/features/admin/monitoring/types').ToolLatencyStat[];
  /** TASK-43 */
  error_breakdown?: import('@/features/admin/monitoring/types').ErrorBreakdownItem[];
  active_prompt_version: string;
  active_model: string;
  /** Bảng giá Gemini đang dùng; null khi chưa cấu hình. */
  pricing?: import('@/features/admin/monitoring/monitoringUtils').GeminiPricing | null;
  /** null khi chưa từng chấm; thiếu hẳn với Lavi bản cũ. */
  quality?: import('@/features/admin/monitoring/types').QualitySnapshot | null;
  slo: ObservabilitySlo;
  kpis: ObservabilityKpis;
  by_prompt_version: PromptVersionStats[];
  top_tools: ToolCountStat[];
}

export interface TraceSummaryItem {
  trace_id: string;
  conversation_id?: string | null;
  timestamp: string;
  query_preview: string;
  disease_code?: string | null;
  prompt_version: string;
  model_name?: string | null;
  ttft_ms?: number | null;
  total_duration_ms: number;
  input_tokens?: number | null;
  output_tokens?: number | null;
  thoughts_tokens?: number | null;
  cached_tokens?: number | null;
  total_tokens?: number | null;
  llm_turns?: LlmTurnStat[];
  tools_called: string[];
  guardrail_triggered?: string | null;
  is_offline_fallback: boolean;
  stream_final_mismatch?: boolean;
  /** TASK-43: null với trace trước khi có cột cache_hit */
  cache_hit?: boolean | null;
  error_code?: string | null;
  status: TraceStatus | string;
}

export interface TraceListResponse {
  total: number;
  page: number;
  page_size: number;
  items: TraceSummaryItem[];
}

export interface TraceStep {
  step_order: number;
  type: 'thought' | 'action' | 'observation' | 'guardrail_check' | 'final_answer' | string;
  duration_ms: number;
  content?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_output?: unknown;
  guardrail_name?: string;
  status?: string;
  reason?: string;
}

export interface LlmTurnStat {
  turn: number;
  kind: 'tool_call' | 'final_answer' | 'empty' | string;
  duration_ms: number;
  input_tokens?: number | null;
  output_tokens?: number | null;
  thoughts_tokens?: number | null;
  cached_tokens?: number | null;
  total_tokens?: number | null;
  tools?: string[];
}

export interface WaterfallStep {
  phase: string;
  type?: string;
  duration_ms: number;
}

export interface RagDiagnosticItem {
  source_id?: string;
  source_title?: string;
  organization?: string;
  source_url?: string;
  unit_type?: string;
  is_verbatim?: boolean;
  rrf_score?: number | null;
  rerank_score?: number | null;
  disease_code?: string | null;
  query_focus?: string | null;
  excerpt?: string;
}

export interface SafetyAudit {
  phi_violation_detected?: boolean;
  chemical_pesticides_blocked?: string[];
  allowed_bio_medicines?: string[];
  draft_recommendation_applied?: boolean;
}

export interface TraceDetail {
  trace_id: string;
  conversation_id?: string | null;
  timestamp: string;
  query: string;
  disease_code?: string | null;
  prompt_version: string;
  model_name?: string | null;
  ttft_ms?: number | null;
  total_duration_ms: number;
  input_tokens?: number | null;
  output_tokens?: number | null;
  thoughts_tokens?: number | null;
  cached_tokens?: number | null;
  total_tokens?: number | null;
  llm_turns?: LlmTurnStat[];
  tools_called: string[];
  guardrail_triggered?: string | null;
  is_offline_fallback: boolean;
  stream_final_mismatch?: boolean;
  error_code?: string | null;
  status: TraceStatus | string;
  steps: TraceStep[];
  waterfall_steps: WaterfallStep[];
  rag_diagnostics: RagDiagnosticItem[];
  safety_audit: SafetyAudit;
}

export interface PromptVersionMeta {
  version: string;
  name: string;
  description: string;
  created_at: string;
  temperature_default: number;
  char_count: number;
  sha256: string;
  is_active: boolean;
  content?: string;
}

export interface PromptsResponse {
  active_version: string;
  versions: PromptVersionMeta[];
}
