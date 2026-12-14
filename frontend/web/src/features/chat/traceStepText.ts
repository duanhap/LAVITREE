/**
 * TASK-68 đợt 2: khung "bước tra cứu" dưới câu trả lời của Lavi là cho nông dân đọc. Không hiện tên hàm
 * ("Gọi công cụ: lookup_disease_knowledge"), tham số ("top_k": 3) hay JSON thô; trang quản trị vẫn xem đủ.
 */
const TOOL_LABELS: Record<string, string> = {
  lookup_disease_knowledge: 'Tra sổ tay về bệnh và cách chữa',
  check_weather_risk: 'Xem dự báo thời tiết ở vườn',
  query_pesticide_store: 'Tìm thuốc phù hợp trong cửa hàng',
  verify_phi_safety: 'Kiểm tra số ngày phải chờ sau khi phun mới được hái',
  lookup_farmer_history: 'Xem lại các lần khám lá trước của bạn',
  list_my_care_plans: 'Xem các kế hoạch chăm vườn của bạn',
  get_care_plan: 'Mở kế hoạch chăm vườn',
  edit_care_plan: 'Soạn thay đổi cho kế hoạch',
  propose_care_plan_change: 'Soạn đề xuất đổi kế hoạch để bạn duyệt',
  suggest_care_schedule: 'Xếp lịch làm việc theo thời tiết',
};

/** Câu ngắn agent gửi kèm (đã qua chốt chặn ở agent-service); quá dài hoặc trông như dữ liệu máy thì bỏ. */
function plainLine(text: unknown, max = 200): string | null {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (!t || t.length > max || /^[[{]/.test(t) || /"\w+"\s*:/.test(t) || /\b[a-z]+_[a-z_]+\b/.test(t)) return null;
  return t;
}

/**
 * Dòng hành động. Agent gửi `label` ("Xem dự báo thời tiết ở Hà Nội"); bản tin cũ không có thì dùng nhãn chung
 * theo công cụ.
 */
export function describeToolStep(tool: string | null | undefined, label?: string | null): string {
  return plainLine(label) ?? ((tool && TOOL_LABELS[tool]) || 'Tra thêm thông tin');
}

/**
 * Kết quả của một bước. Agent gửi `summary` ("3 ngày tới có mưa…") thì hiện câu đó; không có thì câu chữ ngắn
 * vẫn hiện, còn dữ liệu máy (JSON, quá dài) chỉ báo đã có.
 */
export function describeObservation(observation: unknown, summary?: string | null): string {
  const s = plainLine(summary);
  if (s) return s;
  if (typeof observation === 'string') {
    const t = observation.trim();
    if (t && t.length <= 160 && !/^[[{]/.test(t) && !/"\w+"\s*:/.test(t)) return t;
  }
  return 'Đã có kết quả.';
}

/**
 * UAT Gemini 14/12 (P1-5): trong lúc chờ, dòng trạng thái nói Lavi đang làm bước nào (đổi theo từng sự kiện
 * "action"), và "Đang soạn câu trả lời…" khi chữ đã bắt đầu về.
 */
export function describeWaitingStatus(
  steps: ReadonlyArray<{ type?: string; tool?: string | null; label?: string | null }> | null | undefined,
  hasAnswerText: boolean,
): string {
  if (hasAnswerText) return 'Đang soạn câu trả lời…';
  const lastAction = [...(steps ?? [])].reverse().find((s) => s.type === 'action');
  if (lastAction) return `${describeToolStep(lastAction.tool, lastAction.label)}…`;
  return 'Lavi đang đọc câu hỏi…';
}

/**
 * Số trên nút "N bước tra cứu": đếm số lần Lavi tra (mỗi lần gọi công cụ), không đếm dòng suy nghĩ / kết quả.
 * Không có lần tra nào (câu trả lời lưu sẵn) thì đếm số dòng.
 */
export function countLookupSteps(steps: ReadonlyArray<{ type?: string }> | null | undefined): number {
  const list = steps ?? [];
  const actions = list.filter((s) => s.type === 'action').length;
  return actions > 0 ? actions : list.length;
}

/**
 * Thứ tự hiện cho nông dân: khi Lavi tra nhiều thứ cùng lúc, agent gửi hết các dòng hành động rồi mới tới các
 * kết quả. Đặt mỗi kết quả ngay dưới hành động cùng công cụ (theo thứ tự), để đọc thành từng cặp "làm gì → thấy gì".
 * Kết quả không ghép được (bản tin cũ không có `tool`) giữ nguyên chỗ cũ.
 */
export function orderTraceForDisplay<T extends { type?: string; tool?: string | null }>(
  steps: ReadonlyArray<T> | null | undefined,
): T[] {
  const list = [...(steps ?? [])];
  const claimed = new Set<number>();
  const out: T[] = [];
  list.forEach((step, i) => {
    if (claimed.has(i)) return;
    out.push(step);
    if (step.type !== 'action' || !step.tool) return;
    const j = list.findIndex(
      (s, k) => k > i && !claimed.has(k) && s.type === 'observation' && s.tool === step.tool,
    );
    if (j > 0) {
      claimed.add(j);
      out.push(list[j]);
    }
  });
  return out;
}
