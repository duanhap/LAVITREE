// Bộ biểu đồ dùng chung cho khu Admin (TASK-42; TASK-43 dùng lại cho trang Giám sát agent).
// Chỉ import từ các trang Admin (lazy-load), để Recharts không vào bundle trang nông dân.
export { ChartCard } from './ChartCard';
export type { ChartCardProps } from './ChartCard';
export { ChartTooltipBox, ChartLegend } from './ChartTooltip';
export type { ChartTooltipRow } from './ChartTooltip';
export { chartColors, axisProps, gridProps, BAR_RADIUS_TOP, BAR_RADIUS_END } from './chartTheme';
export * from './format';
