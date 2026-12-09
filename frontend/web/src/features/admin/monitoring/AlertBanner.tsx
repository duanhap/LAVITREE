import React from 'react';
import { Link } from 'react-router-dom';
import { AlertOctagon, AlertTriangle, BookOpen, CheckCircle2, Info, ListFilter } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { MonitoringAlert } from './types';
import { formatClockVn } from './monitoringUtils';

const SEVERITY_STYLE: Record<MonitoringAlert['severity'], { box: string; icon: React.ElementType; label: string }> = {
  critical: {
    box: 'border-destructive/40 bg-status-uncertain-bg text-status-uncertain',
    icon: AlertOctagon,
    label: 'Nghiêm trọng',
  },
  warning: {
    box: 'border-status-confusion/40 bg-status-confusion-bg text-status-confusion',
    icon: AlertTriangle,
    label: 'Cảnh báo',
  },
  info: {
    box: 'border-info/30 bg-info-bg text-info',
    icon: Info,
    label: 'Lưu ý',
  },
};

interface AlertBannerProps {
  alerts: MonitoringAlert[] | undefined;
  loading: boolean;
  error: boolean;
  updatedAt: number;
}

/** Banner cảnh báo theo triệu chứng: đỏ critical, vàng warning; không có thì dải xanh nhỏ. */
export const AlertBanner: React.FC<AlertBannerProps> = ({ alerts, loading, error, updatedAt }) => {
  if (loading && !alerts) {
    return <div className="h-9 animate-pulse rounded-lg bg-muted/70" aria-hidden="true" />;
  }
  if (error && !alerts) {
    return (
      <div role="status" className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
        Không tải được danh sách cảnh báo. Các biểu đồ bên dưới vẫn dùng được.
      </div>
    );
  }
  const updated = updatedAt ? formatClockVn(updatedAt) : '—';
  if (!alerts || alerts.length === 0) {
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border border-status-ok/30 bg-status-ok-bg px-3 py-1.5 text-xs font-medium text-status-ok"
      >
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Không có cảnh báo · cập nhật {updated}</span>
      </div>
    );
  }

  return (
    <section aria-label="Cảnh báo đang kích hoạt" className="space-y-2">
      {alerts.map((alert) => {
        const style = SEVERITY_STYLE[alert.severity] ?? SEVERITY_STYLE.info;
        const Icon = style.icon;
        return (
          <div
            key={alert.name}
            role="alert"
            className={cn('flex flex-col gap-2 rounded-lg border px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between', style.box)}
          >
            <div className="flex min-w-0 items-start gap-2">
              <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-semibold leading-snug">
                  <span className="sr-only">{style.label}: </span>
                  {alert.summary}
                </p>
                <p className="mt-0.5 text-[11px] opacity-80">
                  <span className="font-mono">{alert.name}</span> · từ {alert.since.slice(11, 16)} · {alert.requests} request trong{' '}
                  {alert.window_minutes} phút
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3 pl-6 text-xs font-semibold sm:pl-0">
              <a
                href={alert.runbook_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline-offset-2 hover:underline"
              >
                <BookOpen className="h-3.5 w-3.5" /> Xem runbook
              </a>
              <Link to={alert.traces_link} className="inline-flex items-center gap-1 underline-offset-2 hover:underline">
                <ListFilter className="h-3.5 w-3.5" /> Xem trace
              </Link>
            </div>
          </div>
        );
      })}
      <p className="text-[11px] text-muted-foreground">Cập nhật {updated} · cảnh báo tự tắt khi chỉ số về dưới ngưỡng</p>
    </section>
  );
};

export default AlertBanner;
