/**
 * Sửa ngay dữ liệu đang có trên màn hình sau khi dời / đánh dấu việc, không chờ máy chủ tính lại cả lịch (vài giây).
 * File thuần, không import alias, để test bằng node --test.
 */
interface StepLike {
  id: string;
}
interface PlanLike<S extends StepLike> {
  id: string;
  steps: S[];
}

/** Sửa một việc trong một kế hoạch; các kế hoạch khác giữ nguyên. */
export function patchStep<D extends { plans: PlanLike<StepLike>[] }>(
  data: D | undefined,
  planId: string,
  stepId: string,
  patch: Partial<D["plans"][number]["steps"][number]>
): D | undefined {
  if (!data) return data;
  return {
    ...data,
    plans: data.plans.map((p) =>
      p.id === planId ? { ...p, steps: p.steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s)) } : p
    ),
  };
}

/** Thay cả kế hoạch bằng bản máy chủ vừa trả về (có row_version mới, nên dời tiếp việc khác không bị báo lệch bản). */
export function replacePlan<P extends { id: string }, D extends { plans: P[] }>(data: D | undefined, plan: P | null | undefined): D | undefined {
  if (!data || !plan) return data;
  return { ...data, plans: data.plans.map((p) => (p.id === plan.id ? plan : p)) };
}

/** Bỏ thẻ dời vì mưa vừa xử lý. */
export function withoutRainMove<M extends { proposal_id: string }, R extends { pending?: M[] }>(run: R | undefined, proposalId: string): R | undefined {
  if (!run?.pending) return run;
  return { ...run, pending: run.pending.filter((m) => m.proposal_id !== proposalId) };
}
