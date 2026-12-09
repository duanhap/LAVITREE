import React, { useId, useState } from 'react';
import { AlertCircle, BarChart3, Info, RefreshCw, Table2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/*
 * TẠM THỜI cho TASK-43: cùng giao diện và props với `components/charts/ChartCard` của TASK-42.
 * TASK-42 merge xong thì xoá file này và đổi import sang `@/components/charts` (không đổi props).
 */
export interface MonitorChartCardProps {
  title: string;
  subtitle?: React.ReactNode;
  info?: string;
  ariaLabel: string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  isEmpty?: boolean;
  emptyText?: string;
  table?: React.ReactNode;
  actions?: React.ReactNode;
  height?: number;
  className?: string;
  children: React.ReactNode;
}

export const MonitorChartCard: React.FC<MonitorChartCardProps> = ({
  title,
  subtitle,
  info,
  ariaLabel,
  loading,
  error,
  onRetry,
  isEmpty,
  emptyText = 'Chưa có dữ liệu trong khoảng này',
  table,
  actions,
  height = 240,
  className,
  children,
}) => {
  const [showTable, setShowTable] = useState(false);
  const titleId = useId();

  let body: React.ReactNode;
  if (loading) {
    body = <Skeleton className="w-full rounded-lg" style={{ height }} />;
  } else if (error) {
    body = (
      <div
        role="alert"
        className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-destructive/30 bg-status-uncertain-bg/30 px-4 text-center"
        style={{ minHeight: Math.min(height, 180) }}
      >
        <AlertCircle className="h-5 w-5 text-destructive" aria-hidden="true" />
        <p className="text-sm text-foreground">{error}</p>
        {onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry} className="gap-1.5">
            <RefreshCw className="h-3.5 w-3.5" /> Thử lại
          </Button>
        )}
      </div>
    );
  } else if (isEmpty) {
    body = (
      <div
        className="flex items-center justify-center rounded-lg border border-dashed border-border px-4 text-center text-sm text-muted-foreground"
        style={{ minHeight: Math.min(height, 180) }}
      >
        {emptyText}
      </div>
    );
  } else if (showTable && table) {
    body = <div className="max-h-[320px] overflow-auto rounded-lg border border-border">{table}</div>;
  } else {
    body = (
      <div role="figure" aria-label={`${title}. ${ariaLabel}`} className="w-full">
        {children}
      </div>
    );
  }

  const canToggle = !!table && !loading && !error && !isEmpty;

  return (
    <Card className={cn('border-border', className)} aria-labelledby={titleId}>
      <CardHeader className="flex flex-col gap-2 space-y-0 pb-3 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <CardTitle id={titleId} className="text-base font-semibold">
              {title}
            </CardTitle>
            {info && (
              <TooltipProvider delayDuration={150}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`Cách tính: ${info}`}
                    >
                      <Info className="h-3.5 w-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs text-xs leading-relaxed">{info}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
          </div>
          {subtitle && <div className="mt-0.5 text-xs text-muted-foreground">{subtitle}</div>}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          {!error && !isEmpty && actions}
          {canToggle && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => setShowTable((v) => !v)}
              aria-pressed={showTable}
            >
              {showTable ? <BarChart3 className="h-3.5 w-3.5" /> : <Table2 className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{showTable ? 'Biểu đồ' : 'Xem dạng bảng'}</span>
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="pt-0">{body}</CardContent>
    </Card>
  );
};

export interface TooltipRow {
  label: string;
  value: string;
  color?: string;
  emphasis?: boolean;
}

/** Hộp tooltip (cùng kiểu `ChartTooltipBox` của TASK-42). */
export const MonitorTooltipBox: React.FC<{ title: string; rows: TooltipRow[]; note?: string; hint?: string }> = ({
  title,
  rows,
  note,
  hint,
}) => (
  <div className="min-w-[170px] rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
    <p className="mb-1.5 font-semibold text-foreground">{title}</p>
    <ul className="space-y-1">
      {rows.map((r) => (
        <li key={r.label} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            {r.color && <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: r.color }} aria-hidden="true" />}
            {r.label}
          </span>
          <span className={r.emphasis ? 'font-semibold tabular-nums text-foreground' : 'tabular-nums text-foreground'}>{r.value}</span>
        </li>
      ))}
    </ul>
    {note && <p className="mt-1.5 text-[11px] text-muted-foreground">{note}</p>}
    {hint && <p className="mt-1 text-[11px] font-medium text-primary">{hint}</p>}
  </div>
);

export const MonitorLegend: React.FC<{ items: Array<{ label: string; color: string; dashed?: boolean }> }> = ({ items }) => (
  <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Chú thích">
    {items.map((i) => (
      <li key={i.label} className="flex items-center gap-1.5">
        {i.dashed ? (
          <span className="h-0 w-3.5 border-t-2 border-dashed" style={{ borderColor: i.color }} aria-hidden="true" />
        ) : (
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} aria-hidden="true" />
        )}
        {i.label}
      </li>
    ))}
  </ul>
);
