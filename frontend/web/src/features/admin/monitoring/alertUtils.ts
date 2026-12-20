/**
 * Hàm thuần cho dải cảnh báo gọn (TASK-43): mức nặng nhất, nhãn chip rút gọn, dòng tóm tắt,
 * và quyết định "chỉ tự mở với cảnh báo critical MỚI". Không phụ thuộc React để test bằng `node --test`.
 */
import type { AlertSeverity, MonitoringAlert } from './types';

const SEVERITY_RANK: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 };

const SEVERITY_LABEL: Record<AlertSeverity, string> = {
  critical: 'nghiêm trọng',
  warning: 'cảnh báo',
  info: 'lưu ý',
};

/**
 * Lavi không trả lời: Nginx trả 5xx hoặc chờ quá giờ. Cảnh báo do chính Lavi tính nên lúc Lavi chết thì không có,
 * phải tự dựng ở đây. 4xx (hết phiên, không có quyền) và mất mạng của chính máy admin thì không kết luận.
 */
export function isAgentDown(error: unknown): boolean {
  const e = error as { code?: string; response?: { status?: number } } | null | undefined;
  return (e?.response?.status ?? 0) >= 500 || e?.code === 'ECONNABORTED';
}

export function agentDownAlert(sinceMs: number): MonitoringAlert {
  return {
    name: 'AgentDown',
    severity: 'critical',
    summary: 'Lavi không trả lời: nông dân đang không chat được',
    description: 'Dịch vụ trợ lý AI trả lỗi 5xx hoặc chờ quá giờ. Số liệu bên dưới có thể đã cũ.',
    value: 1,
    threshold: 0,
    window_minutes: 0,
    requests: 0,
    since: new Date((sinceMs || Date.now()) + 7 * 3_600_000).toISOString().replace('Z', '+07:00'),
    runbook_url: 'https://github.com/duanhap/LAVITREE/blob/main/docs/runbooks/agent-down.md',
    traces_link: '/admin/traces',
  };
}

type AlertLike = Pick<MonitoringAlert, 'name' | 'severity' | 'value' | 'since'>;

function rank(severity: string): number {
  return SEVERITY_RANK[severity as AlertSeverity] ?? 3;
}

/** Mức nặng nhất trong danh sách; rỗng → null. Mức lạ coi nhẹ hơn info. */
export function highestSeverity(alerts: ReadonlyArray<Pick<MonitoringAlert, 'severity'>> | null | undefined): AlertSeverity | null {
  if (!alerts || alerts.length === 0) return null;
  let best: AlertSeverity = 'info';
  let bestRank = 99;
  for (const a of alerts) {
    const r = rank(a.severity);
    if (r < bestRank) {
      bestRank = r;
      best = (r <= 2 ? a.severity : 'info') as AlertSeverity;
    }
  }
  return best;
}

/** Sắp critical → warning → info, cùng mức thì giữ thứ tự backend. */
export function sortBySeverity<T extends Pick<MonitoringAlert, 'severity'>>(alerts: ReadonlyArray<T>): T[] {
  return alerts
    .map((a, i) => ({ a, i }))
    .sort((x, y) => rank(x.a.severity) - rank(y.a.severity) || x.i - y.i)
    .map((x) => x.a);
}

function vn(value: number, digits: number): string {
  return value.toFixed(digits).replace('.', ',');
}

/** Số % gọn: 25 → "25%", 3.75 → "3,8%", 0.4 → "0,4%". */
function pct(value: number): string {
  return Number.isInteger(value) || Math.abs(value) >= 10 ? `${Math.round(value)}%` : `${vn(value, 1)}%`;
}

function seconds(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  return `${vn(s, s >= 100 ? 0 : 1)} s`;
}

/**
 * Nhãn chip rút gọn kèm số, ví dụ "Ngân sách lỗi ×39,8", "Lỗi 25%", "Offline 25%", "P95 8,5 s".
 * Rule chưa biết → tên rule bỏ tiền tố "Agent".
 */
export function alertChipLabel(alert: Pick<MonitoringAlert, 'name' | 'value'>): string {
  const v = Number(alert.value);
  const has = Number.isFinite(v);
  switch (alert.name) {
    case 'AgentDown':
      return 'Lavi không trả lời';
    case 'AgentErrorBudgetFastBurn':
      return has ? `Ngân sách lỗi ×${vn(v, 1)}` : 'Ngân sách lỗi';
    case 'AgentHighErrorRate':
      return has ? `Lỗi ${pct(v)}` : 'Tỷ lệ lỗi';
    case 'AgentHighOfflineFallback':
      return has ? `Offline ${pct(v)}` : 'Offline';
    case 'AgentHighLatencyP95':
      return has ? `P95 ${seconds(v)}` : 'P95 chậm';
    case 'AgentStreamFinalSyncHigh':
      return has ? `Lệch stream ${pct(v)}` : 'Lệch stream';
    // Nhận diện ảnh (TASK-44)
    case 'VisionServiceDown':
      return 'Ảnh: AI không trả lời';
    case 'VisionHighErrorRate':
      return has ? `Ảnh: lỗi ${pct(v)}` : 'Ảnh: lỗi';
    case 'VisionHighLatencyP95':
      return has ? `Ảnh: P95 ${seconds(v)}` : 'Ảnh: P95 chậm';
    case 'VisionOodSpike':
      return has ? `Ảnh: OOD ${pct(v)}` : 'Ảnh: OOD tăng';
    case 'VisionConfidenceDrift':
      return has ? `Drift −${vn(Math.abs(v), 2)}` : 'Drift confidence';
    case 'VisionExpertAccuracyLow':
      return has ? `Độ chính xác ${pct(v)}` : 'Độ chính xác thấp';
    default:
      return alert.name.replace(/^(Agent|Vision)/, '');
  }
}

/** "hh:mm" từ `since` ISO có offset +07:00 (đã là giờ VN). */
export function sinceClock(since: string): string {
  return since.length >= 16 ? since.slice(11, 16) : since;
}

/**
 * Mốc "từ ..." theo cửa sổ: cảnh báo cửa sổ ≥ 1 ngày (drift 7 ngày, độ chính xác 30 ngày) hiện ngày "dd/MM",
 * còn lại hiện giờ "hh:mm".
 */
export function sinceLabel(since: string, windowMinutes?: number | null): string {
  if ((windowMinutes ?? 0) >= 1440 && since.length >= 10) return `${since.slice(8, 10)}/${since.slice(5, 7)}`;
  return sinceClock(since);
}

/** Thời điểm bắt đầu sớm nhất (so chuỗi ISO cùng offset là đủ). */
export function earliestSince(alerts: ReadonlyArray<Pick<MonitoringAlert, 'since'>>): string | null {
  let min: string | null = null;
  for (const a of alerts) if (a.since && (min === null || a.since < min)) min = a.since;
  return min;
}

/** "4 cảnh báo đang bật · 3 nghiêm trọng · 1 cảnh báo · từ 02:30". */
export function alertHeadline(alerts: ReadonlyArray<Pick<MonitoringAlert, 'severity' | 'since'>>): string {
  if (alerts.length === 0) return 'Không có cảnh báo';
  const parts = [`${alerts.length} cảnh báo đang bật`];
  for (const sev of ['critical', 'warning', 'info'] as AlertSeverity[]) {
    const n = alerts.filter((a) => a.severity === sev).length;
    if (n > 0) parts.push(`${n} ${SEVERITY_LABEL[sev]}`);
  }
  const first = earliestSince(alerts);
  if (first) parts.push(`từ ${sinceClock(first)}`);
  return parts.join(' · ');
}

/** Bản ngắn cho mobile: "4 cảnh báo · 3 nghiêm trọng". */
export function alertHeadlineShort(alerts: ReadonlyArray<Pick<MonitoringAlert, 'severity'>>): string {
  if (alerts.length === 0) return 'Không có cảnh báo';
  const critical = alerts.filter((a) => a.severity === 'critical').length;
  return critical > 0 ? `${alerts.length} cảnh báo · ${critical} nghiêm trọng` : `${alerts.length} cảnh báo`;
}

/** Khoá của một cảnh báo trong UI (chip, dòng chi tiết). */
export function alertKey(alert: Pick<MonitoringAlert, 'name'>): string {
  return alert.name;
}

export interface AutoOpenDecision {
  /** true khi có ít nhất 1 cảnh báo critical mới bật → tự mở chi tiết 1 lần, nhấp nháy, đọc to. */
  open: boolean;
  /** Khoá critical mới (để nhấp nháy đúng chip). */
  freshKeys: string[];
  /** Các rule critical đang bật, lưu lại để so ở lần làm mới sau. */
  seen: string[];
}

/**
 * Quyết định tự mở: chỉ khi có rule **critical** đang bật mà lần trước chưa bật (không có trong `seen`).
 * Warning/info, hay critical vẫn bật từ lần làm mới trước, không tự mở lại. `seen` chỉ giữ rule đang bật,
 * nên một rule đã tắt rồi bật lại được coi là mới. Không dựa vào `since` để khỏi phụ thuộc cách backend tính mốc.
 */
export function decideAutoOpen(alerts: ReadonlyArray<AlertLike>, seen: ReadonlyArray<string>): AutoOpenDecision {
  const seenSet = new Set(seen);
  const criticalKeys = alerts.filter((a) => a.severity === 'critical').map(alertKey);
  const freshKeys = criticalKeys.filter((k) => !seenSet.has(k));
  return { open: freshKeys.length > 0, freshKeys, seen: criticalKeys };
}

/** Cửa sổ đánh giá dễ đọc: 30 → "30 phút", 60 → "1 giờ", 10080 → "7 ngày". */
export function formatWindowMinutes(minutes: number | null | undefined): string {
  const m = Number(minutes);
  if (!Number.isFinite(m) || m <= 0) return '—';
  if (m < 60 || m % 60 !== 0) return `${Math.round(m)} phút`;
  if (m < 1440 || m % 1440 !== 0) return `${m / 60} giờ`;
  return `${m / 1440} ngày`;
}

export type AlertSource = 'agent' | 'vision';

/**
 * Gộp cảnh báo Trợ lý AI và Nhận diện ảnh cho chấm báo chung ở sidebar (TASK-44).
 * Nguồn nào lỗi/không có thì bỏ qua nguồn đó (không làm mất nguồn còn lại);
 * cả hai đều không có dữ liệu thì trả `null` để UI không hiện gì.
 */
export function mergeAlerts<T extends Pick<MonitoringAlert, 'name' | 'severity'>>(
  agent: ReadonlyArray<T> | null | undefined,
  vision: ReadonlyArray<T> | null | undefined,
): Array<T & { source: AlertSource }> | null {
  if (!agent && !vision) return null;
  const out: Array<T & { source: AlertSource }> = [];
  for (const a of agent ?? []) out.push({ ...a, source: 'agent' });
  for (const a of vision ?? []) out.push({ ...a, source: 'vision' });
  return sortBySeverity(out);
}

/** "2 cảnh báo Agent, 1 cảnh báo Nhận diện ảnh" cho nhãn trình đọc màn hình của chấm báo. */
export function mergedAlertLabel(alerts: ReadonlyArray<{ source: AlertSource; severity: string }>): string {
  const agent = alerts.filter((a) => a.source === 'agent').length;
  const vision = alerts.filter((a) => a.source === 'vision').length;
  const parts: string[] = [];
  if (agent > 0) parts.push(`${agent} cảnh báo Trợ lý AI`);
  if (vision > 0) parts.push(`${vision} cảnh báo Nhận diện ảnh`);
  const critical = alerts.some((a) => a.severity === 'critical');
  return `${parts.join(', ')} đang bật${critical ? ', có mức nghiêm trọng' : ''}`;
}
