/** Tính ô lịch một tháng, tuần bắt đầu từ thứ Hai. File thuần để chạy được bằng node --test. */

const pad = (n: number) => String(n).padStart(2, '0');

/** month dạng yyyy-mm */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** Các ô theo thứ tự hiển thị: null là ô trống trước ngày 1. */
export function monthCells(month: string): (string | null)[] {
  const [y, m] = month.split('-').map(Number);
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [...Array<null>(lead).fill(null), ...Array.from({ length: total }, (_, i) => `${month}-${pad(i + 1)}`)];
}
