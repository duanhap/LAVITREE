/**
 * Màu và thông số nét vẽ cho Recharts, lấy từ token CSS (globals.css) để tự đổi theo giao diện sáng/tối.
 * Màu chuỗi dùng theo THỨ TỰ CỐ ĐỊNH (series[0], series[1], ...), không xoay vòng, không gán theo hạng.
 */
export const chartColors = {
  series: ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)'] as const,
  primary: 'var(--primary)',
  muted: 'var(--chart-muted)',
  grid: 'var(--chart-grid)',
  axis: 'var(--chart-axis)',
  cursor: 'var(--chart-cursor)',
  surface: 'var(--card)',
  /** Lỗi / đường ngưỡng SLO (TASK-43). */
  danger: 'var(--destructive)',
  /** Đường phụ cần nổi trên nền (chi phí, nhãn trục tùy biến). */
  foreground: 'var(--foreground)',
} as const;

/** Thuộc tính trục dùng chung: chữ nhỏ, màu phụ, không vẽ đường trục. */
export const axisProps = {
  stroke: chartColors.axis,
  tick: { fill: chartColors.axis, fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const;

/** Lưới ngang mờ, không có lưới dọc. */
export const gridProps = {
  stroke: chartColors.grid,
  strokeDasharray: '3 3',
  vertical: false,
} as const;

/** Bo 4px ở đầu cột (đầu dữ liệu), chân cột nằm sát trục. */
export const BAR_RADIUS_TOP: [number, number, number, number] = [4, 4, 0, 0];
export const BAR_RADIUS_END: [number, number, number, number] = [0, 4, 4, 0];
