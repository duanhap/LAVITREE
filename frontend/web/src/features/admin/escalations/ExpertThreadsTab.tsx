import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, ChevronDown, ImageIcon, ListChecks, MessageSquareText, MessagesSquare, Search, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import ExpertChat from '@/features/expert/ExpertChat';
import Pager from '@/features/expert/Pager';
import { assignmentView, caseTitle, formatThreadTime, type FarmerGroup, type TimelineCase } from '@/features/expert/thread';
import { canHandleCases } from '@/lib/roles';
import { fetchFarmerQueue } from '@/features/expert/threadApi';
import { useThreadList } from '@/features/expert/useThreadList';
import { useTimeline } from '@/features/expert/useTimeline';

/**
 * UAT 21/12 (luồng đã thống nhất với người dùng): trang chuyên gia chỉ còn chat.
 * Trái: nông dân, ai nhắn mới lên đầu; chấm đỏ = tin mới chưa đọc, chấm cam = còn ca chưa xử lý.
 * Giữa: đoạn chat. "Nhận ca" trên thẻ ca = khóa ca cho mình + mở ngay hộp xử lý.
 * Còn ca chưa xử lý: tab nhấp nháy ở mép phải, kéo ra chọn ca để xử lý tiếp.
 */

interface Opened {
  farmerId: string;
  caseId: string;
  key: number;
}

const initialOf = (name?: string | null) => (name?.trim().split(/\s+/).filter((w) => /^\p{L}/u.test(w)).pop()?.[0] ?? 'N').toUpperCase();

const FarmerRow: React.FC<{ group: FarmerGroup; active: boolean; onOpen: () => void }> = ({ group, active, onOpen }) => {
  const unread = group.cases.reduce((sum, c) => sum + c.unread, 0);
  const pending = group.cases.filter((c) => c.status !== 'CLOSED').length;
  const latest = group.cases[0];
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active || undefined}
      className={cn(
        'relative flex w-full min-w-0 items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active && 'bg-secondary'
      )}
    >
      {active && <span aria-hidden="true" className="absolute inset-y-2 left-0 w-1 rounded-full bg-primary" />}
      <span className="relative shrink-0">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary" aria-hidden="true">
          {initialOf(group.farmer_name)}
        </span>
        {(unread > 0 || pending > 0) && (
          <span
            aria-hidden="true"
            className={cn('absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full ring-2 ring-card', unread > 0 ? 'bg-red-600' : 'bg-amber-500')}
          />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn('truncate text-sm text-foreground', unread > 0 ? 'font-bold' : 'font-semibold')}>{group.farmer_name || 'Nông dân'}</span>
          <span className="shrink-0 text-[11px] text-muted-foreground">{formatThreadTime(latest?.last_activity_at)}</span>
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className={cn('truncate text-xs', unread > 0 ? 'font-medium text-foreground' : 'text-muted-foreground')}>{latest?.title ?? ''}</span>
          {unread > 0 ? (
            <span className="shrink-0 rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-5 text-white" aria-label={`${unread} tin mới`}>
              {unread}
            </span>
          ) : pending > 0 ? (
            <span className="shrink-0 text-[11px] font-semibold text-amber-700 dark:text-amber-400">{pending} chưa xử lý</span>
          ) : null}
        </span>
      </span>
    </button>
  );
};

const pendingFor = (c: TimelineCase, meId?: string) =>
  c.status !== 'CLOSED' && assignmentView(c.assigned_expert_id, c.assigned_expert_name, meId).state !== 'other';

/** Nút "Các ca" trên đầu khung chat. Còn ca chưa xử lý thì có chấm cam lan sóng. */
const CasesButton: React.FC<{ total: number; pending: number; open: boolean; onToggle: () => void }> = ({ total, pending, open, onToggle }) => (
  <button
    type="button"
    onClick={onToggle}
    aria-expanded={open}
    aria-label={pending > 0 ? `Các ca của nông dân, còn ${pending} ca chưa xử lý` : 'Các ca của nông dân'}
    className={cn(
      'relative inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-colors',
      open ? 'border-primary bg-primary text-primary-foreground' : pending > 0 ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300' : 'border-border bg-card text-foreground hover:bg-muted'
    )}
  >
    <ListChecks className="h-4 w-4" aria-hidden="true" />
    Các ca
    <span className={cn('rounded-full px-1.5 text-xs leading-5', open ? 'bg-primary-foreground/20' : pending > 0 ? 'bg-amber-500 text-white' : 'bg-muted text-muted-foreground')}>
      {pending > 0 ? `${pending}/${total}` : total}
    </span>
    {pending > 0 && !open && (
      <span className="absolute -right-0.5 -top-0.5 flex h-3 w-3" aria-hidden="true">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
        <span className="relative inline-flex h-3 w-3 rounded-full bg-amber-500 ring-2 ring-card" />
      </span>
    )}
  </button>
);

/** Ngăn trượt từ phải: bảng ca riêng của nông dân đang mở, ca chưa xử lý lên đầu. */
const CasesPanel: React.FC<{
  cases: TimelineCase[];
  titles: Map<string, string>;
  meId?: string;
  onClose: () => void;
  onPick: (c: TimelineCase) => void;
}> = ({ cases, titles, meId, onClose, onPick }) => {
  // Hai nhóm: chưa xử lý ở trên; đã xong (và ca người khác giữ) ở dưới, thu gọn sẵn khi còn việc
  const pending = cases.filter((c) => pendingFor(c, meId));
  const rest = cases.filter((c) => !pendingFor(c, meId));
  const [showRest, setShowRest] = useState(pending.length === 0);
  const row = (c: TimelineCase) => {
    const who = assignmentView(c.assigned_expert_id, c.assigned_expert_name, meId);
    const Icon = c.kind === 'diagnosis' ? ImageIcon : MessageSquareText;
    const closed = c.status === 'CLOSED';
    return (
      <li key={c.id}>
        <button
          type="button"
          onClick={() => onPick(c)}
          className="flex w-full min-w-0 items-center gap-3 rounded-xl p-2 text-left hover:bg-muted/60"
        >
          {c.image_url ? (
            <img src={c.image_url} alt="" className={cn('h-12 w-12 shrink-0 rounded-lg object-cover', closed && 'opacity-60')} />
          ) : (
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
              <Icon className="h-5 w-5" aria-hidden="true" />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className={cn('line-clamp-2 text-sm leading-snug', closed ? 'text-muted-foreground' : 'font-medium text-foreground')}>
              {titles.get(c.id) ?? caseTitle(c)}
            </span>
            <span
              className={cn(
                'mt-0.5 inline-block rounded-full px-2 text-[11px] font-semibold leading-5',
                closed
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'
                  : who.state === 'none'
                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400'
                    : 'bg-muted text-muted-foreground'
              )}
            >
              {closed ? 'Đã xong' : who.state === 'none' ? 'Chưa ai nhận' : who.label}
            </span>
          </span>
        </button>
      </li>
    );
  };
  return (
    <aside aria-label="Các ca của nông dân" className="absolute bottom-0 right-0 top-[3.75rem] z-20 flex w-80 max-w-[90%] flex-col border-l border-border bg-card shadow-2xl">
      <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
        <p className="text-sm font-bold text-foreground">Các ca của nông dân</p>
        <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Đóng" onClick={onClose}>
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2">
        {pending.length > 0 && (
          <section aria-label="Ca chưa xử lý">
            <p className="px-2 pb-1 text-xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">Chưa xử lý ({pending.length})</p>
            <ul className="space-y-1">{pending.map(row)}</ul>
          </section>
        )}
        {rest.length > 0 && (
          <section aria-label="Ca đã xong">
            <button
              type="button"
              onClick={() => setShowRest((v) => !v)}
              aria-expanded={showRest}
              className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-xs font-bold uppercase tracking-wide text-muted-foreground hover:text-foreground"
            >
              {rest.every((c) => c.status === 'CLOSED') ? 'Đã xong' : 'Đã xong / người khác giữ'} ({rest.length})
              <ChevronDown className={cn('h-4 w-4 transition-transform', showRest && 'rotate-180')} aria-hidden="true" />
            </button>
            {showRest && <ul className="mt-1 space-y-1">{rest.map(row)}</ul>}
          </section>
        )}
      </div>
    </aside>
  );
};

const FarmerChat: React.FC<{
  opened: Opened;
  meId?: string;
  onBack: () => void;
  onFocus: (caseId: string) => void;
  onConclude: (item: TimelineCase) => void;
}> = ({ opened, meId, onBack, onFocus, onConclude }) => {
  const chat = useTimeline(opened.farmerId);
  const [panel, setPanel] = useState(false);
  // Ca "Hỏi chung" không có tiêu đề riêng: lấy tin nông dân nhắn gần nhất trong ca
  const titles = new Map<string, string>();
  for (const m of chat.data?.messages ?? []) {
    if (m.thread_id && m.sender_role === 'FARMER' && m.kind === 'TEXT' && m.body.trim()) titles.set(m.thread_id, m.body.trim());
  }
  return (
    <div className="relative flex min-h-0 min-w-0 flex-col bg-muted/20">
      <header className="flex min-w-0 shrink-0 items-center gap-2 border-b border-border bg-card px-3 py-2.5">
        <Button type="button" size="icon" variant="ghost" className="lg:hidden" aria-label="Về danh sách nông dân" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary" aria-hidden="true">
          {initialOf(chat.data?.farmer_name)}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-bold text-foreground">{chat.data?.farmer_name || 'Nông dân'}</h2>
          {chat.data && (
            <p className="text-xs text-muted-foreground">
              {[chat.data.farmer_phone, `${chat.data.cases.length} lần hỏi`].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        {chat.data && chat.data.cases.length > 0 && (
          <CasesButton
            total={chat.data.cases.length}
            pending={chat.data.cases.filter((c) => pendingFor(c, meId)).length}
            open={panel}
            onToggle={() => setPanel((v) => !v)}
          />
        )}
      </header>
      <ExpertChat chat={chat} draftKey={opened.farmerId} focus={{ id: opened.caseId, key: opened.key }} onConclude={onConclude} />
      {panel && chat.data && (
        <CasesPanel
            cases={chat.data.cases}
            titles={titles}
            meId={meId}
            onClose={() => setPanel(false)}
            onPick={(c) => {
              setPanel(false);
              onFocus(c.id);
              if (c.kind !== 'general') onConclude(c);
            }}
          />
      )}
    </div>
  );
};

export const ExpertThreadsTab: React.FC<{ onConclude: (item: TimelineCase) => void }> = ({ onConclude }) => {
  const { user } = useAuth();
  // Mở từ trang Tổng quan: ?view=pending lọc sẵn, ?farmer=..&case=.. vào thẳng nông dân đó
  const [params, setParams] = useSearchParams();
  const [opened, setOpened] = useState<Opened | null>(() => {
    const farmerId = params.get('farmer');
    const caseId = params.get('case');
    return farmerId && caseId ? { farmerId, caseId, key: 1 } : null;
  });
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  // Một danh sách duy nhất: mọi nông dân, máy chủ xếp ai có tin mới / vừa nhắn lên đầu
  const [view, setView] = useState<'pending' | 'all'>(params.get('view') === 'pending' ? 'pending' : 'all');
  useEffect(() => {
    if (!['view', 'farmer', 'case'].some((k) => params.has(k))) return;
    const rest = new URLSearchParams(params);
    ['view', 'farmer', 'case'].forEach((k) => rest.delete(k));
    setParams(rest, { replace: true });
  }, [params, setParams]);
  const load = useCallback((page: number) => fetchFarmerQueue({ view, page, q: query || undefined }), [view, query]);
  const { data, failed, page, pages, setPage, refresh } = useThreadList(load);
  const open = (farmerId: string, caseId: string) => setOpened((prev) => ({ farmerId, caseId, key: (prev?.key ?? 0) + 1 }));

  return (
    <div className="grid h-[calc(100dvh-3.5rem)] min-h-[30rem] min-w-0 grid-cols-1 overflow-hidden bg-card lg:h-dvh lg:grid-cols-[19rem_minmax(0,1fr)]">
      <nav aria-label="Danh sách nông dân" className={cn('flex min-h-0 min-w-0 flex-col border-border lg:border-r', opened && 'max-lg:hidden')}>
        <div className="relative shrink-0 p-3 pb-2">
          <Search className="pointer-events-none absolute left-5.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm nông dân"
            aria-label="Tìm nông dân hoặc câu hỏi"
            className="h-10 rounded-full pl-9 text-sm"
            maxLength={80}
          />
        </div>
        <div role="tablist" aria-label="Lọc nông dân" className="mx-3 mb-2 grid shrink-0 grid-cols-2 gap-1 rounded-full bg-muted p-1">
          {(
            [
              ['pending', 'Cần xử lý', data?.counts.farmers_pending],
              ['all', 'Tất cả', undefined],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              onClick={() => setView(key)}
              className={cn(
                'flex h-8 items-center justify-center gap-1 rounded-full text-xs font-semibold transition-colors',
                view === key ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {label}
              {!!count && <span className="rounded-full bg-amber-500 px-1.5 text-[10px] leading-4 text-white">{count}</span>}
            </button>
          ))}
        </div>
        {!data && failed ? (
          <div className="space-y-3 p-6 text-center text-sm">
            <p>Chưa tải được danh sách.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
              Thử lại
            </Button>
          </div>
        ) : !data ? (
          <div className="m-3 h-28 animate-pulse rounded-xl bg-muted/50" role="status" aria-label="Đang tải" />
        ) : data.items.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted-foreground">{query ? `Không thấy "${query}".` : view === 'pending' ? 'Không còn nông dân nào cần xử lý.' : 'Chưa có nông dân nào ở đây.'}</p>
        ) : (
          <>
            <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
              {data.items.map((group) => (
                <li key={group.farmer_id}>
                  <FarmerRow
                    group={group}
                    active={opened?.farmerId === group.farmer_id}
                    onOpen={() => {
                      // Mở thẳng vào ca đang chờ xử lý, không vào ca đã chốt
                      const first = group.cases.find((c) => c.status !== 'CLOSED') ?? group.cases[0];
                      if (first) open(group.farmer_id, first.id);
                    }}
                  />
                </li>
              ))}
            </ul>
            <div className="shrink-0 pb-2">
              <Pager page={page} pages={pages} onChange={setPage} />
            </div>
          </>
        )}
      </nav>

      {opened ? (
        <FarmerChat
          key={opened.farmerId}
          opened={opened}
          meId={user?.id}
          onBack={() => setOpened(null)}
          onFocus={(caseId) => open(opened.farmerId, caseId)}
          onConclude={onConclude}
        />
      ) : (
        <div className="flex min-h-0 flex-col items-center justify-center gap-3 bg-muted/20 p-6 text-center text-sm text-muted-foreground max-lg:hidden">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
            <MessagesSquare className="h-7 w-7 text-primary" aria-hidden="true" />
          </span>
          <p className="font-semibold text-foreground">{canHandleCases(user?.role) ? 'Chọn một nông dân để trả lời' : 'Chọn một nông dân để xem'}</p>
          <p className="flex items-center gap-4 text-xs">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-red-600" /> Tin mới</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Còn ca chưa xử lý</span>
          </p>
        </div>
      )}
    </div>
  );
};

export default ExpertThreadsTab;
