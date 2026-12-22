import type { TraceDetail, TraceStep } from './types';

/**
 * Dựng dữ liệu cho sơ đồ gọi công cụ (kiểu ADK Web, Day 26): câu hỏi → Lavi → công cụ MCP → nơi lấy dữ liệu,
 * rồi chốt chặn → câu trả lời. Hàm thuần, chỉ dùng những gì trace đã ghi.
 */

export type FlowStatus = 'ok' | 'warning' | 'error';

export const SOURCE_LABELS = {
  knowledge: 'Sổ tay bệnh cây',
  weather: 'Dự báo thời tiết',
  store: 'Kho thuốc',
  garden: 'Vườn và kế hoạch',
  rules: 'Luật an toàn trong code',
} as const;

export type FlowSource = keyof typeof SOURCE_LABELS;

export const TOOL_INFO: Record<string, { label: string; source: FlowSource }> = {
  lookup_disease_knowledge: { label: 'Tra sổ tay bệnh', source: 'knowledge' },
  check_weather_risk: { label: 'Xem thời tiết', source: 'weather' },
  query_pesticide_store: { label: 'Tìm thuốc trong kho', source: 'store' },
  verify_phi_safety: { label: 'Kiểm tra cách ly', source: 'rules' },
  lookup_farmer_history: { label: 'Xem lần khám trước', source: 'garden' },
  list_my_care_plans: { label: 'Xem các kế hoạch', source: 'garden' },
  get_care_plan: { label: 'Mở kế hoạch', source: 'garden' },
  edit_care_plan: { label: 'Sửa kế hoạch', source: 'garden' },
  propose_care_plan_change: { label: 'Đề xuất đổi kế hoạch', source: 'garden' },
  suggest_care_schedule: { label: 'Xếp lịch chăm vườn', source: 'garden' },
};

export const toolLabel = (tool: string): string => TOOL_INFO[tool]?.label ?? tool;

const GUARD_LABELS: Record<string, string> = {
  verify_phi_safety: 'Kiểm tra cách ly',
  circuit_breaker_resilience: 'Gemini không trả lời',
  unsupported_subject: 'Ngoài sổ tay',
};

export interface FlowCall {
  order: number;
  tool: string;
  label: string;
  source: FlowSource | null;
  durationMs: number;
  status: FlowStatus;
  input: Record<string, unknown> | undefined;
  output: unknown;
}

export interface FlowGuard {
  label: string;
  status: FlowStatus;
  reason: string;
}

export interface ToolFlow {
  calls: FlowCall[];
  sources: FlowSource[];
  guards: FlowGuard[];
  unusedTools: string[];
  llmRounds: number;
  llmMs: number;
  answerStatus: FlowStatus;
  answerLabel: string;
}

const guardStatus = (step: TraceStep): FlowStatus =>
  step.status === 'DIVERTED_TO_OFFLINE_CACHE' ? 'error' : step.status?.startsWith('BLOCKED') ? 'warning' : 'ok';

export function buildToolFlow(trace: TraceDetail): ToolFlow {
  const steps = trace.steps ?? [];
  const claimed = new Set<number>();
  const calls: FlowCall[] = [];

  steps.forEach((step, i) => {
    if (step.type !== 'action' || !step.tool_name) return;
    const tool = step.tool_name;
    // Gọi nhiều công cụ một lúc thì kết quả về sau, nên ghép theo tên và theo thứ tự
    const j = steps.findIndex((s, k) => k > i && !claimed.has(k) && s.type === 'observation' && s.tool_name === tool);
    if (j >= 0) claimed.add(j);
    const failed = trace.error_code === `MCP_${tool.toUpperCase()}_FAILED`;
    calls.push({
      order: calls.length + 1,
      tool,
      label: toolLabel(tool),
      source: TOOL_INFO[tool]?.source ?? null,
      durationMs: step.duration_ms ?? 0,
      status: failed ? 'error' : j < 0 ? 'warning' : 'ok',
      input: step.tool_input,
      output: j >= 0 ? steps[j].tool_output : undefined,
    });
  });

  // Cùng một chốt chạy nhiều lần: chỉ giữ lần đáng chú ý nhất
  const rank: Record<FlowStatus, number> = { ok: 0, warning: 1, error: 2 };
  const guards = new Map<string, FlowGuard>();
  for (const step of steps) {
    if (step.type !== 'guardrail_check') continue;
    const name = step.guardrail_name ?? 'guardrail';
    const guard: FlowGuard = { label: GUARD_LABELS[name] ?? name, status: guardStatus(step), reason: step.reason ?? '' };
    const seen = guards.get(name);
    if (!seen || rank[guard.status] > rank[seen.status]) guards.set(name, guard);
  }

  const turns = trace.llm_turns ?? [];
  const thinking = steps.filter((s) => s.type === 'thought' || s.type === 'final_answer');
  const failed = trace.is_offline_fallback || trace.status === 'error' || Boolean(trace.error_code);
  return {
    calls,
    sources: [...new Set(calls.flatMap((c) => (c.source ? [c.source] : [])))],
    guards: [...guards.values()],
    unusedTools: Object.keys(TOOL_INFO).filter((t) => !calls.some((c) => c.tool === t)),
    llmRounds: turns.length,
    llmMs: (turns.length > 0 ? turns : thinking).reduce((sum, t) => sum + Math.max(0, t.duration_ms ?? 0), 0),
    answerStatus: failed ? 'error' : 'ok',
    answerLabel: trace.is_offline_fallback ? 'Trả câu soạn sẵn' : failed ? 'Trả lời bị lỗi' : 'Trả lời nông dân',
  };
}
