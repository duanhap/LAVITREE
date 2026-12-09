import React, { useId, useState } from 'react';
import { AlertCircle, Info, RefreshCw, Table2, BarChart3 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export interface ChartCardProps {
  title: string;
  /** Dòng phụ dưới tiêu đề. */
  subtitle?: React.ReactNode;
  /** Giải thích cách tính, hiện khi rê chuột / focus vào biểu tượng (i). */
  info?: string;
  /** Mô tả cho trình đọc màn hình, gắn vào vùng biểu đồ. */
  ariaLabel: string;
  loading?: boolean;
  /** Thông báo lỗi riêng của khối này (không làm hỏng cả trang). */
  error?: string | null;
  onRetry?: () => void;
  isEmpty?: boolean;
  emptyText?: string;
  /** Bảng dữ liệu thay thế; có thì hiện nút "Xem dạng bảng". */
  table?: React.ReactNode;
  /** Nút / chú thích ở góc phải tiêu đề. */
  actions?: React.ReactNode;
  /** Chiều cao vùng biểu đồ (px), dùng cho skeleton và trạng thái rỗng. */
  height?: number;
  className?: string;
  children: React.ReactNode;
}

/**
 * Khung dùng chung cho mọi biểu đồ admin (TASK-42, TASK-43): tiêu đề, giải thích cách tính,
 * skeleton khi tải, trạng thái rỗng, trạng thái lỗi riêng, và nút chuyển sang dạng bảng.
 */
export const ChartCard: React.FC<ChartCardProps> = ({
  title,
  subtitle,
  info,
  ariaLabel,
  loading,
  error,
  onRetry,
  isEmpty,
  emptyText = 'Chưa có dữ liệu trong kỳ này',
  table,
  actions,
  height = 260,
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
    body = <div className="max-h-[360px] overflow-auto rounded-lg border border-border">{table}</div>;
  } else {
    body = (
      <div role="figure" aria-label={`${title}. ${ariaLabel}`} className="w-full">
        {children}
      </div>
    );
  }

  const canToggle = !!table && !loading && !error && !isEmpty;

  return (
    <Card className={cn('border-border', className)}>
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

export default ChartCard;
