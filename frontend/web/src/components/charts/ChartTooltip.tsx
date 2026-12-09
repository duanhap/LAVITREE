import React from 'react';

export interface ChartTooltipRow {
  label: string;
  value: string;
  /** Màu ô vuông nhận diện chuỗi; chữ vẫn dùng màu chữ chuẩn. */
  color?: string;
  emphasis?: boolean;
}

/**
 * Hộp tooltip dùng chung, nền theo token thẻ (đổi theo sáng/tối).
 * Dùng trong `content` của <Tooltip> Recharts: tự dựng các dòng từ payload.
 */
export const ChartTooltipBox: React.FC<{ title: string; rows: ChartTooltipRow[] }> = ({ title, rows }) => (
  <div className="min-w-[160px] rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
    <p className="mb-1.5 font-semibold text-foreground">{title}</p>
    <ul className="space-y-1">
      {rows.map((r) => (
        <li key={r.label} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            {r.color && <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: r.color }} aria-hidden="true" />}
            {r.label}
          </span>
          <span className={r.emphasis ? 'font-semibold tabular-nums text-foreground' : 'tabular-nums text-foreground'}>
            {r.value}
          </span>
        </li>
      ))}
    </ul>
  </div>
);

/** Chú thích dạng chip, đặt phía trên biểu đồ. */
export const ChartLegend: React.FC<{ items: Array<{ label: string; color: string }> }> = ({ items }) => (
  <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Chú thích">
    {items.map((i) => (
      <li key={i.label} className="flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} aria-hidden="true" />
        {i.label}
      </li>
    ))}
  </ul>
);
