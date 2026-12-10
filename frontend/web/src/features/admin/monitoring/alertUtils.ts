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
    default:
      return alert.name.replace(/^Agent/, '');
  }
}

/** "hh:mm" từ `since` ISO có offset +07:00 (đã là giờ VN). */
export function sinceClock(since: string): string {
  return since.length >= 16 ? since.slice(11, 16) : since;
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
