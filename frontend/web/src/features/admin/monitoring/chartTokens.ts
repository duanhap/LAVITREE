/**
 * Màu biểu đồ lấy từ token CSS `--chart-*` mà TASK-42 thêm vào globals.css (đổi theo sáng/tối).
 * Trước khi TASK-42 merge, giá trị dự phòng trong var() giữ đúng bảng màu sáng của TASK-42.
 * Merge xong thì chuyển sang `chartColors` / `axisProps` / `gridProps` của `@/components/charts`.
 */
export const monitorColors = {
  series1: 'var(--chart-1, #257DE0)',
  series2: 'var(--chart-2, #F47230)',
  series3: 'var(--chart-3, #00B894)',
  muted: 'var(--chart-muted, #A3ABA6)',
  grid: 'var(--chart-grid, var(--border))',
  axis: 'var(--chart-axis, var(--muted-foreground))',
  cursor: 'var(--chart-cursor, rgba(28, 36, 32, 0.06))',
  danger: 'var(--destructive)',
  warning: 'var(--status-confusion)',
  foreground: 'var(--foreground)',
} as const;

export const monitorAxisProps = {
  stroke: monitorColors.axis,
  tick: { fill: monitorColors.axis, fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const;

export const monitorGridProps = {
  stroke: monitorColors.grid,
  strokeDasharray: '3 3',
  vertical: false,
} as const;
