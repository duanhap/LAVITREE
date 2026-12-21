import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, ImageIcon, MessageSquareText, MessagesSquare, Search } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import ExpertChat from '@/features/expert/ExpertChat';
import Pager from '@/features/expert/Pager';
import { assignmentView, caseTitle, formatThreadTime, type FarmerGroup, type TimelineCase } from '@/features/expert/thread';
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

const STATUS_LABEL: Record<string, string> = { WAITING: 'Chờ xử lý', DISCUSSING: 'Đang trao đổi', CLOSED: 'Đã chốt' };

/**
 * Ngăn mép phải: bảng kê riêng của nông dân đang mở (mọi ca, ca chưa xử lý lên đầu).
 * Luôn có mấu để kéo ra; còn ca chưa xử lý thì mấu màu cam, nhấp nháy.
 */
const CasesDrawer: React.FC<{ cases: TimelineCase[]; titles: Map<string, string>; meId?: string; onPick: (c: TimelineCase) => void }> = ({
  cases,
  titles,
  meId,
  onPick,
}) => {
  const [open, setOpen] = useState(false);
  if (cases.length === 0) return null;
  const isPending = (c: TimelineCase) =>
    c.status !== 'CLOSED' && assignmentView(c.assigned_expert_id, c.assigned_expert_name, meId).state !== 'other';
  const pending = cases.filter(isPending).length;
  const sorted = [...cases].sort((a, b) => Number(isPending(b)) - Number(isPending(a)));
  return (
    <div className="pointer-events-none absolute inset-y-0 right-0 z-10 flex items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? 'Thu bảng ca vào' : pending > 0 ? `Còn ${pending} ca chưa xử lý, bấm để xem` : 'Xem các ca của nông dân'}
        className={cn(
          'pointer-events-auto flex flex-col items-center gap-1 rounded-l-xl px-1.5 py-3 shadow-md transition-colors',
          pending > 0 ? 'bg-amber-500 text-white hover:bg-amber-600' : 'border border-r-0 border-border bg-card text-muted-foreground hover:text-foreground',
          pending > 0 && !open && 'animate-pulse'
        )}
      >
        {open ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        <span className="text-xs font-bold">{pending > 0 ? pending : cases.length}</span>
        <span className="text-[10px] font-semibold [writing-mode:vertical-rl]">{pending > 0 ? 'chưa xử lý' : 'các ca'}</span>
      </button>
      {open && (
        <aside aria-label="Các ca của nông dân" className="pointer-events-auto flex h-full w-80 max-w-[85vw] flex-col border-l border-border bg-card shadow-xl">
          <p className="shrink-0 border-b border-border px-4 py-3 text-sm font-bold text-foreground">
            {cases.length} ca{pending > 0 && <span className="font-semibold text-amber-700 dark:text-amber-400"> · {pending} chưa xử lý</span>}
          </p>
          <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {sorted.map((c) => {
              const who = assignmentView(c.assigned_expert_id, c.assigned_expert_name, meId);
              const Icon = c.kind === 'diagnosis' ? ImageIcon : MessageSquareText;
              const closed = c.status === 'CLOSED';
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onPick(c);
                    }}
                    className={cn('flex w-full min-w-0 items-center gap-2.5 rounded-xl p-2 text-left hover:bg-muted/60', closed && 'opacity-70')}
                  >
                    {c.image_url ? (
                      <img src={c.image_url} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />
                    ) : (
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-sm leading-snug text-foreground">{titles.get(c.id) ?? caseTitle(c)}</span>
                      <span
                        className={cn(
                          'text-xs',
                          closed ? 'text-emerald-700 dark:text-emerald-400' : who.state === 'none' ? 'font-semibold text-amber-700 dark:text-amber-400' : 'text-muted-foreground'
                        )}
                      >
                        {closed ? STATUS_LABEL.CLOSED : who.state === 'none' ? 'Chưa ai nhận' : `${STATUS_LABEL[c.status] ?? ''} · ${who.label}`}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>
      )}
    </div>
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
      </header>
      <ExpertChat chat={chat} draftKey={opened.farmerId} focus={{ id: opened.caseId, key: opened.key }} onConclude={onConclude} />
      <CasesDrawer
        cases={chat.data?.cases ?? []}
        titles={titles}
        meId={meId}
        onPick={(c) => {
          onFocus(c.id);
          if (c.kind !== 'general') onConclude(c);
        }}
      />
    </div>
  );
};

export const ExpertThreadsTab: React.FC<{ onConclude: (item: TimelineCase) => void }> = ({ onConclude }) => {
  const { user } = useAuth();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  // Một danh sách duy nhất: mọi nông dân, máy chủ xếp ai có tin mới / vừa nhắn lên đầu
  const load = useCallback((page: number) => fetchFarmerQueue({ view: 'all', page, q: query || undefined }), [query]);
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
          <p className="p-8 text-center text-sm text-muted-foreground">{query ? `Không thấy "${query}".` : 'Chưa có nông dân nào nhắn.'}</p>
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
          <p className="font-semibold text-foreground">Chọn một nông dân để trả lời</p>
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
