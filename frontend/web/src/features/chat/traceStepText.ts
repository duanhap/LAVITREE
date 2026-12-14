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

export function describeToolStep(tool: string | null | undefined): string {
  return (tool && TOOL_LABELS[tool]) || 'Tra thêm thông tin';
}

/** Kết quả của một bước: câu chữ ngắn thì hiện, còn dữ liệu máy (JSON, quá dài) thì chỉ báo đã có. */
export function describeObservation(observation: unknown): string {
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
  steps: ReadonlyArray<{ type?: string; tool?: string | null }> | null | undefined,
  hasAnswerText: boolean,
): string {
  if (hasAnswerText) return 'Đang soạn câu trả lời…';
  const lastAction = [...(steps ?? [])].reverse().find((s) => s.type === 'action');
  if (lastAction) return `${describeToolStep(lastAction.tool)}…`;
  return 'Lavi đang đọc câu hỏi…';
}
