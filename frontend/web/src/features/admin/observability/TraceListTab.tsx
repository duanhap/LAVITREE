import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CalendarClock, ChevronLeft, ChevronRight, Eye, RefreshCw, Search, X } from 'lucide-react';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { TraceStatusBadge } from '@/features/admin/observability/TraceDetailView';
import type { PromptsResponse, TraceFilterMode, TraceListResponse } from '@/features/admin/observability/types';
import {
  formatEpochRangeVn,
  formatMs,
  formatVnDateTimeInput,
  parseVnDateTimeInput,
} from '@/features/admin/monitoring/monitoringUtils';

export const FILTER_OPTIONS: Array<{ value: TraceFilterMode; label: string }> = [
  { value: 'all', label: 'Tất cả' },
  { value: 'phi', label: 'Chặn PHI' },
  { value: 'offline', label: 'Offline IPM' },
  { value: 'slow', label: 'Chậm (> SLO)' },
  { value: 'error', label: 'Sự cố / Lỗi' },
];

export function isTraceFilter(value: string | null): value is TraceFilterMode {
  return FILTER_OPTIONS.some((o) => o.value === value);
}

interface VnDateTimeInputProps {
  value: number | null;
  onCommit: (epoch: number | null) => void;
  label: string;
}

/**
 * Ô nhập thời điểm dạng "dd/MM/yyyy HH:mm", giờ VN 24 giờ (ô `datetime-local` hiện theo locale
 * trình duyệt nên ra "02:00 AM" kiểu Mỹ). Áp dụng khi rời ô hoặc nhấn Enter; sai định dạng thì báo đỏ, không lọc.
 */
const VnDateTimeInput: React.FC<VnDateTimeInputProps> = ({ value, onCommit, label }) => {
  const [text, setText] = useState(() => formatVnDateTimeInput(value));
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    setText(formatVnDateTimeInput(value));
    setInvalid(false);
  }, [value]);

  const commit = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setInvalid(false);
      if (value !== null) onCommit(null);
      return;
    }
    const epoch = parseVnDateTimeInput(trimmed);
    if (epoch === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (epoch !== value) onCommit(epoch);
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      value={text}
      placeholder="dd/mm/yyyy hh:mm"
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
      aria-label={`${label} (giờ Việt Nam, dd/mm/yyyy hh:mm)`}
      aria-invalid={invalid || undefined}
      title={invalid ? 'Nhập theo dạng dd/mm/yyyy hh:mm, ví dụ 10/12/2026 14:30' : 'Giờ Việt Nam, 24 giờ'}
      className={`h-8 w-[9.5rem] rounded-md border bg-background px-2 font-mono text-xs tabular-nums text-foreground ${
        invalid ? 'border-destructive focus-visible:ring-destructive' : 'border-input'
      }`}
    />
  );
};

interface TraceListTabProps {
  filterMode: TraceFilterMode;
  fromEpoch: number | null;
  toEpoch: number | null;
  slowThresholdMs: number;
  prompts: PromptsResponse | undefined;
  onFilterChange: (filter: TraceFilterMode) => void;
  onRangeChange: (fromEpoch: number | null, toEpoch: number | null) => void;
  onTotalChange?: (total: number) => void;
}

/**
 * Tab "Danh sách trace": giữ nguyên chức năng cũ (tìm, lọc sự cố, lọc prompt, phân trang, mở waterfall),
 * thêm bộ lọc khung giờ `from_epoch` / `to_epoch` (TASK-43) để đi sâu từ biểu đồ.
 * Bộ lọc sự cố và khung giờ nằm trên URL để link từ cảnh báo / biểu đồ mở đúng danh sách.
 */
export const TraceListTab: React.FC<TraceListTabProps> = ({
  filterMode,
  fromEpoch,
  toEpoch,
  slowThresholdMs,
  prompts,
  onFilterChange,
  onRangeChange,
  onTotalChange,
}) => {
  const [promptFilter, setPromptFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  useEffect(() => setPage(1), [filterMode, fromEpoch, toEpoch]);

  const traces = useQuery({
    queryKey: ['agent-observability', 'traces', page, filterMode, promptFilter, searchQuery, fromEpoch, toEpoch],
    queryFn: async () =>
      (
        await apiClient.get<TraceListResponse>('/agent/traces', {
          params: {
            page,
            page_size: pageSize,
            filter: filterMode,
            prompt_version: promptFilter || undefined,
            search: searchQuery || undefined,
            from_epoch: fromEpoch ?? undefined,
            to_epoch: toEpoch ?? undefined,
          },
        })
      ).data,
    placeholderData: keepPreviousData,
  });
  const traceList = traces.data;

  useEffect(() => {
    if (traceList && onTotalChange) onTotalChange(traceList.total);
  }, [traceList, onTotalChange]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setSearchQuery(searchInput.trim());
  };

  const totalPages = traceList ? Math.max(1, Math.ceil(traceList.total / traceList.page_size)) : 1;
  const hasRange = fromEpoch !== null || toEpoch !== null;

  return (
    <div className="space-y-4">
      {/* Bộ lọc */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-12">
        <form onSubmit={handleSearchSubmit} className="flex gap-2 md:col-span-5">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Tìm theo trace_id, nội dung câu hỏi, mã bệnh..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="h-9 pl-9 text-xs"
            />
          </div>
          <Button type="submit" variant="secondary" size="sm" className="h-9 text-xs">
            Tìm
          </Button>
        </form>

        <div className="flex flex-wrap items-center gap-1.5 md:col-span-5">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onFilterChange(opt.value)}
              title={opt.value === 'slow' ? `Chữ đầu tiên hiện sau hơn ${formatMs(slowThresholdMs)}` : undefined}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                filterMode === opt.value
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="md:col-span-2">
          <select
            value={promptFilter}
            onChange={(e) => {
              setPromptFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 w-full rounded-md border border-input bg-background px-2.5 py-1 text-xs shadow-xs"
            aria-label="Lọc theo phiên bản Prompt"
          >
            <option value="">Mọi Prompt</option>
            {(prompts?.versions || []).map((v) => (
              <option key={v.version} value={v.version}>
                Prompt {v.version}
              </option>
            ))}
          </select>
        </div>

        {/* Khung giờ (TASK-43) */}
        <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:flex-wrap sm:items-center md:col-span-12">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <CalendarClock className="h-3.5 w-3.5" /> Khung giờ
          </span>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            Từ
            <VnDateTimeInput value={fromEpoch} onCommit={(epoch) => onRangeChange(epoch, toEpoch)} label="Từ thời điểm" />
          </label>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            Đến
            <VnDateTimeInput value={toEpoch} onCommit={(epoch) => onRangeChange(fromEpoch, epoch)} label="Đến thời điểm" />
          </label>
          {hasRange && (
            <Badge variant="secondary" className="gap-1 text-[11px] font-medium">
              {fromEpoch !== null && toEpoch !== null
                ? `Giờ VN: ${formatEpochRangeVn(fromEpoch, toEpoch)}`
                : 'Đang lọc theo khung giờ'}
              <button
                type="button"
                onClick={() => onRangeChange(null, null)}
                className="ml-0.5 rounded-full hover:text-foreground"
                aria-label="Bỏ lọc khung giờ"
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          )}
        </div>
      </div>

      {/* Bảng Traces */}
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-border bg-muted/60 font-semibold text-muted-foreground">
              <tr>
                <th className="px-4 py-3">Thời điểm</th>
                <th className="px-4 py-3">Câu hỏi & Mã Trace</th>
                <th className="px-4 py-3">Công cụ gọi</th>
                <th className="px-4 py-3 text-right">Độ trễ / Token</th>
                <th className="px-4 py-3 text-center">Trạng thái</th>
                <th className="px-4 py-3 text-right">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {traces.isLoading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-muted-foreground">
                    <RefreshCw className="mx-auto mb-2 h-5 w-5 animate-spin text-primary" />
                    <span>Đang tải danh sách vết thực thi...</span>
                  </td>
                </tr>
              ) : traces.isError ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-destructive">
                    Không thể tải danh sách Agent Traces: {getErrorMessage(traces.error)}
                  </td>
                </tr>
              ) : !traceList || traceList.items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-muted-foreground">
                    {hasRange
                      ? 'Không có vết thực thi nào trong khung giờ và bộ lọc đang chọn.'
                      : 'Chưa có vết thực thi nào phù hợp với bộ lọc hiện tại. Hãy thử nhắn một câu với Trợ lý Lavi!'}
                  </td>
                </tr>
              ) : (
                traceList.items.map((item) => (
                  <tr key={item.trace_id} className="transition-colors hover:bg-muted/30">
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums text-muted-foreground">
                      {new Date(item.timestamp).toLocaleString('vi-VN', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                        timeZone: 'Asia/Ho_Chi_Minh',
                      })}
                    </td>
                    <td className="max-w-md space-y-0.5 px-4 py-3">
                      <Link
                        to={`/admin/traces/${encodeURIComponent(item.trace_id)}`}
                        className="line-clamp-2 block font-medium text-foreground transition-colors hover:text-primary"
                      >
                        {item.query_preview || '—'}
                      </Link>
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground">
                        <Link to={`/admin/traces/${encodeURIComponent(item.trace_id)}`} className="hover:text-primary hover:underline">
                          {item.trace_id}
                        </Link>
                        <span>•</span>
                        <span>{item.prompt_version}</span>
                        {item.disease_code && (
                          <>
                            <span>•</span>
                            <span className="text-primary">{item.disease_code}</span>
                          </>
                        )}
                        {item.cache_hit && (
                          <>
                            <span>•</span>
                            <span className="text-status-ok">cache</span>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {item.tools_called.length > 0 ? (
                        <div className="flex max-w-xs flex-wrap gap-1">
                          {item.tools_called.map((t) => (
                            <Badge key={t} variant="secondary" className="px-1.5 py-0 font-mono text-[10px]">
                              {t}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted-foreground/60">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums">
                      <div className={(item.ttft_ms ?? item.total_duration_ms) > slowThresholdMs ? 'font-semibold text-destructive' : 'font-semibold text-foreground'}>
                        {formatMs(item.total_duration_ms)}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {item.total_tokens !== null && item.total_tokens !== undefined
                          ? `${item.total_tokens.toLocaleString('vi-VN')} tok`
                          : '—'}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-center">
                      <TraceStatusBadge status={item.status} isOffline={item.is_offline_fallback} guardrail={item.guardrail_triggered} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        asChild
                        className="h-8 gap-1 border-primary/30 text-xs text-primary hover:bg-primary/10"
                      >
                        <Link to={`/admin/traces/${encodeURIComponent(item.trace_id)}`}>
                          <Eye className="h-3.5 w-3.5" />
                          <span>Chi tiết</span>
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Phân trang */}
        {traceList && traceList.total > pageSize && (
          <div className="flex items-center justify-between border-t border-border bg-muted/20 px-4 py-3 text-xs">
            <span className="text-muted-foreground">
              Trang {page} / {totalPages} ({traceList.total} phiên)
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-7 gap-1 px-2 text-xs"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Trước
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-7 gap-1 px-2 text-xs"
              >
                Sau <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default TraceListTab;
