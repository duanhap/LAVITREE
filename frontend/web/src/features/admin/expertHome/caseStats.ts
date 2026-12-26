import type { EscalationItem } from '@/features/admin/types';

/** Số liệu trang Tổng quan của chuyên gia, tính từ danh sách ca khám nông dân đã gửi. Ngày theo giờ Việt Nam. */

export interface DayPoint {
  date: string;
  sent: number;
  concluded: number;
}

type CaseRow = Pick<EscalationItem, 'createdAt' | 'expertReviewedAt' | 'diseaseName' | 'expertDiseaseName' | 'classCode' | 'expertClassCode'>;

const VN_OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;

export function vnDay(value: string | Date): string | null {
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : new Date(time + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Mỗi ngày một điểm, kể cả ngày không có ca; ngày cuối là hôm nay. */
export function dailyCases(rows: CaseRow[], days: number, now: Date = new Date()): DayPoint[] {
  const points = Array.from({ length: days }, (_, i) => ({
    date: vnDay(new Date(now.getTime() - (days - 1 - i) * DAY_MS))!,
    sent: 0,
    concluded: 0,
  }));
  const byDate = new Map(points.map((p) => [p.date, p]));
  for (const row of rows) {
    const sent = byDate.get(vnDay(row.createdAt) ?? '');
    if (sent) sent.sent += 1;
    const concluded = row.expertReviewedAt ? byDate.get(vnDay(row.expertReviewedAt) ?? '') : undefined;
    if (concluded) concluded.concluded += 1;
  }
  return points;
}

/** Bệnh gặp nhiều trong các ca gửi trong kỳ; chuyên gia đã sửa bệnh thì tính theo chuyên gia. Lá khỏe không tính. */
export function topDiseases(rows: CaseRow[], days: number, limit = 5, now: Date = new Date()): { name: string; count: number }[] {
  const first = vnDay(new Date(now.getTime() - (days - 1) * DAY_MS))!;
  const counts = new Map<string, number>();
  for (const row of rows) {
    const day = vnDay(row.createdAt);
    const name = (row.expertDiseaseName || row.diseaseName || '').trim();
    const healthy = (row.expertDiseaseName ? row.expertClassCode : row.classCode)?.endsWith('___healthy');
    if (!day || day < first || !name || healthy) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'))
    .slice(0, limit);
}
