import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertOctagon, AlertTriangle, BookOpen, CheckCircle2, ChevronDown, Info, ListFilter } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AlertSeverity, MonitoringAlert } from './types';
import { formatClockVn } from './monitoringUtils';
import { alertChipLabel, alertHeadline, alertHeadlineShort, alertKey, decideAutoOpen, formatWindowMinutes, highestSeverity, sinceLabel, sortBySeverity } from './alertUtils';

/** Tiền tố khoá sessionStorage mặc định (tab Trợ lý AI, TASK-43). Tab Nhận diện ảnh dùng khoá riêng. */
const DEFAULT_STORAGE_KEY = 'lavi.monitor.alerts';
const PULSE_MS = 8_000;

const SEVERITY_STYLE: Record<AlertSeverity, { strip: string; chip: string; icon: React.ElementType; label: string }> = {
  critical: {
    strip: 'border-destructive/30 border-l-destructive bg-status-uncertain-bg text-status-uncertain',
    chip: 'border-destructive/30 text-status-uncertain',
    icon: AlertOctagon,
    label: 'Nghiêm trọng',
  },
  warning: {
    strip: 'border-status-confusion/30 border-l-status-confusion bg-status-confusion-bg text-status-confusion',
    chip: 'border-status-confusion/40 text-status-confusion',
    icon: AlertTriangle,
    label: 'Cảnh báo',
  },
  info: {
    strip: 'border-info/30 border-l-info bg-info-bg text-info',
    chip: 'border-info/30 text-info',
    icon: Info,
    label: 'Lưu ý',
  },
};

function styleOf(severity: string) {
  return SEVERITY_STYLE[severity as AlertSeverity] ?? SEVERITY_STYLE.info;
}

function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string) {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // sessionStorage bị chặn: chỉ mất phần "nhớ trạng thái", không ảnh hưởng hiển thị
  }
}

function readSeen(key: string): string[] {
  try {
    const parsed = JSON.parse(readSession(key) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const AlertLinks: React.FC<{ alert: MonitoringAlert; tracesLabel: string }> = ({ alert, tracesLabel }) => (
  <span className="inline-flex shrink-0 items-center gap-3 whitespace-nowrap text-xs font-semibold">
    <a
      href={alert.runbook_url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 rounded-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" /> Xem runbook
    </a>
    <Link
      to={alert.traces_link}
      className="inline-flex items-center gap-1 rounded-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ListFilter className="h-3.5 w-3.5" aria-hidden="true" /> {tracesLabel}
    </Link>
  </span>
);

interface AlertBannerProps {
  alerts: MonitoringAlert[] | undefined;
  loading: boolean;
  error: boolean;
  updatedAt: number;
  /** Tiền tố khoá sessionStorage (nhớ mở/đóng và critical đã thấy), mỗi tab một khoá. */
  storageKey?: string;
  /** Nhãn link thứ hai của mỗi cảnh báo (mặc định "Xem trace"). */
  tracesLabel?: string;
}

/**
 * Dải cảnh báo gọn (TASK-43): MỘT dòng tóm tắt + chip từng cảnh báo, mặc định thu gọn.
 * Chi tiết mở trong popover nổi (không đẩy layout), nhớ trạng thái trong sessionStorage,
 * chỉ tự mở 1 lần khi xuất hiện cảnh báo critical mới.
 */
export const AlertBanner: React.FC<AlertBannerProps> = ({
  alerts,
  loading,
  error,
  updatedAt,
  storageKey = DEFAULT_STORAGE_KEY,
  tracesLabel = 'Xem trace',
}) => {
  const STORAGE_OPEN = `${storageKey}.open`;
  const STORAGE_SEEN = `${storageKey}.seenCritical`;
  const [open, setOpenState] = useState(() => readSession(STORAGE_OPEN) === '1');
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [freshKeys, setFreshKeys] = useState<string[]>([]);
  const [announce, setAnnounce] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const setOpen = useCallback((value: boolean) => {
    setOpenState(value);
    writeSession(STORAGE_OPEN, value ? '1' : '0');
  }, [STORAGE_OPEN]);

  // Cảnh báo critical mới (rule + thời điểm bắt đầu chưa từng thấy) → tự mở 1 lần, nhấp nháy chip, đọc to.
  useEffect(() => {
    if (!alerts) return;
    const decision = decideAutoOpen(alerts, readSeen(STORAGE_SEEN));
    writeSession(STORAGE_SEEN, JSON.stringify(decision.seen));
    if (!decision.open) return;
    setFreshKeys(decision.freshKeys);
    setAnnounce(`Cảnh báo nghiêm trọng mới: ${alerts.filter((a) => decision.freshKeys.includes(alertKey(a))).map((a) => a.summary).join('. ')}`);
    if (alerts.length > 1) setOpen(true);
    const timer = window.setTimeout(() => setFreshKeys([]), PULSE_MS);
    return () => window.clearTimeout(timer);
  }, [alerts, setOpen, STORAGE_SEEN]);

  // Esc và bấm ra ngoài thì đóng popover.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    const onPointer = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer);
    };
  }, [open, setOpen]);

  // Mở bằng chip → cuộn tới dòng tương ứng trong popover.
  useEffect(() => {
    if (!open || !focusKey) return;
    document.getElementById(`${panelId}-${focusKey}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, focusKey, panelId]);

  const liveRegion = (
    <span className="sr-only" role="alert" aria-live="assertive">
      {announce}
    </span>
  );

  if (loading && !alerts) {
    return <div className="h-11 animate-pulse rounded-lg bg-muted/70" aria-hidden="true" />;
  }
  if (error && !alerts) {
    return (
      <div role="status" className="rounded-lg border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground">
        Không tải được danh sách cảnh báo. Các biểu đồ bên dưới vẫn dùng được.
      </div>
    );
  }
  const updated = updatedAt ? formatClockVn(updatedAt) : '—';

  if (!alerts || alerts.length === 0) {
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border border-status-ok/30 bg-status-ok-bg px-3 py-1 text-xs font-medium text-status-ok"
      >
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Không có cảnh báo · cập nhật {updated}</span>
        {liveRegion}
      </div>
    );
  }

  const sorted = sortBySeverity(alerts);
  const top = styleOf(highestSeverity(sorted) ?? 'info');
  const TopIcon = top.icon;

  // Chỉ 1 cảnh báo: một dòng đủ câu triệu chứng + link, không chip, không popover.
  if (sorted.length === 1) {
    const alert = sorted[0];
    return (
      <div
        role="status"
        aria-label="Cảnh báo đang bật"
        className={cn(
          'flex min-h-11 flex-col gap-1 rounded-lg border border-l-4 px-3 py-2 sm:flex-row sm:items-center sm:gap-3',
          top.strip,
          freshKeys.length > 0 && 'motion-safe:animate-pulse',
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2 sm:items-center">
          <TopIcon className="mt-0.5 h-4 w-4 shrink-0 sm:mt-0" aria-hidden="true" />
          <p className="min-w-0 text-sm font-semibold leading-snug sm:truncate" title={alert.summary}>
            <span className="sr-only">{top.label}: </span>
            {alert.summary}
          </p>
          <span className="hidden shrink-0 text-[11px] opacity-80 md:inline">
            · từ {sinceLabel(alert.since, alert.window_minutes)}{alert.window_minutes > 0 && ` · ${alert.requests} request`}
          </span>
        </div>
        <div className="pl-6 sm:pl-0">
          <AlertLinks alert={alert} tracesLabel={tracesLabel} />
        </div>
        {liveRegion}
      </div>
    );
  }

  const openAt = (key: string | null) => {
    if (open && focusKey === key) {
      setOpen(false);
      return;
    }
    setFocusKey(key);
    setOpen(true);
  };

  return (
    <div ref={rootRef} className="relative">
      <div
        role="status"
        aria-label="Cảnh báo đang bật"
        className={cn('flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-l-4 px-3 py-1.5', top.strip)}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
          <TopIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="text-xs font-semibold sm:hidden">{alertHeadlineShort(sorted)}</span>
          <span className="hidden whitespace-nowrap text-xs font-semibold sm:inline">{alertHeadline(sorted)}</span>
        </div>

        <div
          className="order-3 -mx-1 flex w-full gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] sm:order-2 sm:mx-0 sm:w-auto sm:flex-1 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0"
          aria-label="Danh sách cảnh báo"
        >
          {sorted.map((alert) => {
            const s = styleOf(alert.severity);
            const Icon = s.icon;
            const key = alertKey(alert);
            return (
              <button
                key={key}
                type="button"
                onClick={() => openAt(key)}
                aria-expanded={open && focusKey === key}
                aria-controls={panelId}
                title={alert.summary}
                className={cn(
                  'relative inline-flex h-6 shrink-0 items-center gap-1 rounded-full border bg-card/80 px-2 text-[11px] font-semibold tabular-nums transition-colors hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  s.chip,
                  freshKeys.includes(key) && 'motion-safe:animate-pulse',
                )}
              >
                <Icon className="h-3 w-3" aria-hidden="true" />
                <span className="sr-only">{s.label}: </span>
                {alertChipLabel(alert)}
              </button>
            );
          })}
        </div>

        <button
          ref={toggleRef}
          type="button"
          onClick={() => openAt(null)}
          aria-expanded={open}
          aria-controls={panelId}
          className="order-2 inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-semibold underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:order-3"
        >
          Chi tiết
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} aria-hidden="true" />
        </button>
        {liveRegion}
      </div>

      {open && (
        <div
          id={panelId}
          role="region"
          aria-label="Chi tiết cảnh báo"
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-[min(60vh,420px)] overflow-y-auto rounded-lg border border-border bg-card shadow-lg"
        >
          <ul className="divide-y divide-border">
            {sorted.map((alert) => {
              const s = styleOf(alert.severity);
              const Icon = s.icon;
              const key = alertKey(alert);
              return (
                <li
                  key={key}
                  id={`${panelId}-${key}`}
                  className={cn(
                    'flex flex-col gap-1.5 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4',
                    focusKey === key && 'bg-muted/60',
                  )}
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', s.chip)} aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold leading-snug text-foreground">
                        <span className="sr-only">{s.label}: </span>
                        {alert.summary}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        <span className="font-mono">{alert.name}</span> · từ {sinceLabel(alert.since, alert.window_minutes)} · {alert.requests} request trong{' '}
                        {formatWindowMinutes(alert.window_minutes)}
                      </p>
                    </div>
                  </div>
                  <div className="pl-6 text-primary sm:pl-0">
                    <AlertLinks alert={alert} tracesLabel={tracesLabel} />
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
            Cập nhật {updated} · cảnh báo tự tắt khi chỉ số về dưới ngưỡng · Esc để đóng
          </p>
        </div>
      )}
    </div>
  );
};

export default AlertBanner;
