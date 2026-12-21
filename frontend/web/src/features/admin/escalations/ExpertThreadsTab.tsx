import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ImageIcon,
  Inbox,
  MessageSquareText,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  UserCheck,
  Users,
} from 'lucide-react';
import { useUnreadThreads } from '@/features/expert/useUnreadThreads';
import { useAuth } from '@/context/AuthContext';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import ExpertChat from '@/features/expert/ExpertChat';
import Pager from '@/features/expert/Pager';
import {
  assignmentView,
  formatThreadTime,
  type FarmerCase,
  type FarmerGroup,
  type QueueView,
  type TimelineCase,
} from '@/features/expert/thread';
import { fetchFarmerQueue } from '@/features/expert/threadApi';
import { ThreadStatusBadge } from '@/features/expert/ThreadStatusBadge';
import { useThreadList } from '@/features/expert/useThreadList';
import { useTimeline } from '@/features/expert/useTimeline';

/**
 * UAT 21/12: trang chuyên gia 3 cột, một bộ lọc duy nhất ở trên.
 * Trái: chỉ nông dân (chấm đỏ = có tin mới, chấm cam = có ca chưa ai nhận).
 * Giữa: đoạn chat riêng với nông dân đó. Phải: các vấn đề của người đó, theo đúng bộ lọc đang chọn.
 */

interface Opened {
  farmerId: string;
  caseId: string;
  key: number;
}

const VIEWS: { key: QueueView; label: string; hint: string; icon: React.ElementType; tone: string }[] = [
  { key: 'open', label: 'Cần xử lý', hint: 'Chưa chốt, chờ chuyên gia', icon: Inbox, tone: 'text-red-700 dark:text-red-400' },
  { key: 'mine', label: 'Ca của tôi', hint: 'Bạn đã nhận, chưa chốt', icon: UserCheck, tone: 'text-primary' },
  { key: 'closed', label: 'Đã chốt', hint: 'Đã có kết luận', icon: CheckCircle2, tone: 'text-emerald-700 dark:text-emerald-400' },
  { key: 'all', label: 'Tất cả', hint: 'Mọi ca của mọi nông dân', icon: Users, tone: 'text-muted-foreground' },
];

const EMPTY: Record<QueueView, string> = {
  open: 'Không còn ca nào chờ xử lý.',
  mine: 'Bạn chưa nhận ca nào.',
  closed: 'Chưa có ca nào đã chốt.',
  all: 'Chưa có nông dân nào hỏi.',
};

const STEPS = ['Chọn một nông dân ở cột trái', 'Nhắn trả lời ngay: gửi tin đầu là tự nhận ca', 'Bấm "Kết luận" khi đã đủ cơ sở'];

const initialOf = (name?: string | null) => (name?.trim().split(/\s+/).filter((w) => /^\p{L}/u.test(w)).pop()?.[0] ?? 'N').toUpperCase();

/** Tình trạng gọn của một nông dân để tô chấm ở danh sách. */
function farmerSignal(group: FarmerGroup, meId?: string) {
  const unread = group.cases.reduce((sum, c) => sum + c.unread, 0);
  const waiting = group.cases.filter(
    (c) => c.status !== 'CLOSED' && assignmentView(c.assigned_expert_id, c.assigned_expert_name, meId).state === 'none'
  ).length;
  const open = group.cases.filter((c) => c.status !== 'CLOSED').length;
  return { unread, waiting, open };
}

/** Một nông dân ở cột trái: chỉ tên, câu hỏi mới nhất và dấu hiệu cần chú ý. */
const FarmerRow: React.FC<{ group: FarmerGroup; active: boolean; meId?: string; onOpen: () => void }> = ({ group, active, meId, onOpen }) => {
  const { unread, waiting, open } = farmerSignal(group, meId);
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
        {(unread > 0 || waiting > 0) && (
          <span
            aria-hidden="true"
            className={cn(
              'absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full ring-2 ring-card',
              unread > 0 ? 'bg-red-600' : 'animate-pulse bg-amber-500'
            )}
          />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn('truncate text-sm text-foreground', unread > 0 ? 'font-bold' : 'font-semibold')}>
            {group.farmer_name || 'Nông dân'}
          </span>
          <span className="shrink-0 text-[11px] text-muted-foreground">{formatThreadTime(latest?.last_activity_at)}</span>
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className={cn('truncate text-xs', unread > 0 ? 'font-medium text-foreground' : 'text-muted-foreground')}>
            {latest?.title ?? ''}
          </span>
          {unread > 0 ? (
            <span className="shrink-0 rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-5 text-white" aria-label={`${unread} tin mới`}>
              {unread}
            </span>
          ) : waiting > 0 ? (
            <span className="shrink-0 text-[11px] font-semibold text-amber-700 dark:text-amber-400">{waiting} chờ nhận</span>
          ) : open === 0 ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-label="Đã chốt hết" />
          ) : null}
        </span>
      </span>
    </button>
  );
};

/** Một vấn đề ở cột phải. */
const CaseRow: React.FC<{ item: FarmerCase; active: boolean; meId?: string; onOpen: () => void }> = ({ item, active, meId, onOpen }) => {
  const Icon = item.kind === 'diagnosis' ? ImageIcon : MessageSquareText;
  const who = item.status === 'CLOSED' ? null : assignmentView(item.assigned_expert_id, item.assigned_expert_name, meId);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active || undefined}
      className={cn(
        'flex w-full min-w-0 items-center gap-2.5 rounded-xl border p-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active ? 'border-primary bg-secondary/60' : 'border-transparent'
      )}
    >
      {item.image_url ? (
        <img src={item.image_url} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />
      ) : (
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      )}
      <span className="min-w-0 flex-1 space-y-1">
        <span className="line-clamp-2 text-sm leading-snug text-foreground [overflow-wrap:anywhere]">{item.title}</span>
        <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <ThreadStatusBadge status={item.status} />
          {who && <span className={who.state === 'none' ? 'font-semibold text-amber-700 dark:text-amber-400' : ''}>{who.label}</span>}
        </span>
      </span>
      {item.unread > 0 && (
        <span aria-label={`${item.unread} tin mới`} className="min-w-5 shrink-0 rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-5 text-white">
          {item.unread}
        </span>
      )}
    </button>
  );
};

interface FarmerChatProps {
  opened: Opened;
  group: FarmerGroup | null;
  view: QueueView;
  meId?: string;
  listHidden: boolean;
  onToggleList: () => void;
  onBack: () => void;
  onPick: (caseId: string) => void;
  onActiveCase: (id: string | null) => void;
  activeCase: string | null;
  onConclude: (item: TimelineCase) => void;
}

/** Giữa: đoạn chat. Phải: vấn đề của nông dân theo bộ lọc. Màn hẹp thì vấn đề thành một hàng chip trên đầu chat. */
const FarmerWorkspace: React.FC<FarmerChatProps> = ({
  opened,
  group,
  view,
  meId,
  listHidden,
  onToggleList,
  onBack,
  onPick,
  onActiveCase,
  activeCase,
  onConclude,
}) => {
  const chat = useTimeline(opened.farmerId);
  const cases = group?.cases ?? [];
  const viewLabel = VIEWS.find((v) => v.key === view)?.label ?? '';
  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-col bg-muted/20">
        <header className="flex min-w-0 shrink-0 items-center gap-2 border-b border-border bg-card px-3 py-2.5">
          <Button type="button" size="icon" variant="ghost" className="lg:hidden" aria-label="Về danh sách nông dân" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="max-lg:hidden"
            aria-label={listHidden ? 'Hiện danh sách nông dân' : 'Thu gọn danh sách, mở rộng khung chat'}
            title={listHidden ? 'Hiện danh sách nông dân' : 'Thu gọn danh sách'}
            onClick={onToggleList}
          >
            {listHidden ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </Button>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary" aria-hidden="true">
            {initialOf(chat.data?.farmer_name ?? group?.farmer_name)}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-bold text-foreground">{chat.data?.farmer_name || group?.farmer_name || 'Nông dân'}</h2>
            {chat.data && (
              <p className="text-xs text-muted-foreground">
                {[chat.data.farmer_phone, `${chat.data.cases.length} lần hỏi`].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
        </header>
        {cases.length > 0 && (
          <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-border bg-card px-3 py-2 xl:hidden [scrollbar-width:none]">
            {cases.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onPick(c.id)}
                className={cn(
                  'flex h-8 max-w-[14rem] shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs',
                  activeCase === c.id ? 'border-primary bg-secondary font-semibold' : 'border-border hover:bg-muted/50'
                )}
              >
                {c.unread > 0 && <span className="h-2 w-2 shrink-0 rounded-full bg-red-600" aria-hidden="true" />}
                <span className="truncate">{c.title}</span>
              </button>
            ))}
          </div>
        )}
        <ExpertChat
          chat={chat}
          draftKey={opened.farmerId}
          focus={{ id: opened.caseId, key: opened.key }}
          onActiveCase={onActiveCase}
          onConclude={onConclude}
        />
      </div>

      <aside aria-label="Vấn đề của nông dân" className="flex min-h-0 min-w-0 flex-col border-l border-border max-xl:hidden">
        <div className="shrink-0 border-b border-border px-4 py-3">
          <p className="text-sm font-bold text-foreground">Vấn đề</p>
          <p className="text-xs text-muted-foreground">
            {viewLabel} · {cases.length} vấn đề
          </p>
        </div>
        {cases.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">Không có vấn đề nào ở mục "{viewLabel}". Đổi bộ lọc ở trên để xem.</p>
        ) : (
          <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {cases.map((c) => (
              <li key={c.id}>
                <CaseRow item={c} meId={meId} active={activeCase === c.id} onOpen={() => onPick(c.id)} />
              </li>
            ))}
          </ul>
        )}
      </aside>
    </>
  );
};

export const ExpertThreadsTab: React.FC<{ onConclude: (item: TimelineCase) => void }> = ({ onConclude }) => {
  const { user } = useAuth();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [activeCase, setActiveCase] = useState<string | null>(null);
  const [listHidden, setListHidden] = useState(false);
  const [view, setView] = useState<QueueView>('open');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  // Gõ xong 0,3 giây mới tìm, khỏi gọi máy chủ theo từng chữ
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const load = useCallback((page: number) => fetchFarmerQueue({ view, page, q: query || undefined }), [view, query]);
  const { data, failed, page, pages, setPage, refresh } = useThreadList(load);
  const unreadCases = useUnreadThreads('expert');

  const open = (farmerId: string, caseId: string) => setOpened((prev) => ({ farmerId, caseId, key: (prev?.key ?? 0) + 1 }));
  const openedGroup = opened ? data?.items.find((g) => g.farmer_id === opened.farmerId) ?? null : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Lọc ca theo tình trạng">
        {VIEWS.map((v) => {
          const count = v.key === 'all' ? null : data?.counts[v.key];
          const Icon = v.icon;
          return (
            <button
              key={v.key}
              type="button"
              aria-pressed={view === v.key}
              onClick={() => setView(v.key)}
              title={v.hint}
              className={cn(
                'flex h-10 items-center gap-2 rounded-full border bg-card px-3.5 text-sm transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                view === v.key ? 'border-primary bg-secondary ring-1 ring-primary' : 'border-border'
              )}
            >
              <Icon className={cn('h-4 w-4 shrink-0', v.tone)} aria-hidden="true" />
              <span className="font-semibold text-foreground">{v.label}</span>
              {count != null && <span className={cn('font-bold tabular-nums', v.tone)}>{count}</span>}
            </button>
          );
        })}
        <span
          className={cn(
            'flex h-10 items-center gap-2 rounded-full px-3.5 text-sm',
            unreadCases > 0 ? 'bg-red-50 font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-400' : 'text-muted-foreground'
          )}
          title="Nông dân nhắn mà chưa đọc"
        >
          <MessagesSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
          {unreadCases > 0 ? `${unreadCases} ca có tin mới` : 'Không có tin mới'}
        </span>
        <div className="relative ml-auto w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm tên, số điện thoại, câu hỏi"
            aria-label="Tìm nông dân hoặc câu hỏi"
            className="h-10 rounded-full pl-8 text-sm"
            maxLength={80}
          />
        </div>
      </div>

      <div
        className={cn(
          'grid h-[calc(100dvh-12.5rem)] min-h-[36rem] min-w-0 grid-cols-1 overflow-hidden rounded-2xl border border-border bg-card',
          opened
            ? listHidden
              ? 'lg:grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_20rem]'
              : 'lg:grid-cols-[17rem_minmax(0,1fr)] xl:grid-cols-[17rem_minmax(0,1fr)_20rem]'
            : 'lg:grid-cols-[17rem_minmax(0,1fr)]'
        )}
      >
        <nav
          aria-label="Danh sách nông dân"
          className={cn('flex min-h-0 min-w-0 flex-col border-border lg:border-r', opened && 'max-lg:hidden', opened && listHidden && 'lg:hidden')}
        >
          <p className="shrink-0 px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Nông dân {data ? `· ${data.total}` : ''}
          </p>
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
            <p className="p-8 text-center text-sm text-muted-foreground">{query ? `Không thấy "${query}".` : EMPTY[view]}</p>
          ) : (
            <>
              <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
                {data.items.map((group) => (
                  <li key={group.farmer_id}>
                    <FarmerRow
                      group={group}
                      meId={user?.id}
                      active={opened?.farmerId === group.farmer_id}
                      onOpen={() => group.cases[0] && open(group.farmer_id, group.cases[0].id)}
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
          <FarmerWorkspace
            key={opened.farmerId}
            opened={opened}
            group={openedGroup}
            view={view}
            meId={user?.id}
            listHidden={listHidden}
            onToggleList={() => setListHidden((v) => !v)}
            onBack={() => {
              setOpened(null);
              setActiveCase(null);
            }}
            onPick={(caseId) => open(opened.farmerId, caseId)}
            onActiveCase={setActiveCase}
            activeCase={activeCase}
            onConclude={onConclude}
          />
        ) : (
          <div className="flex min-h-0 flex-col items-center justify-center gap-4 bg-muted/20 p-6 text-sm text-muted-foreground max-lg:hidden">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
              <MessagesSquare className="h-7 w-7 text-primary" aria-hidden="true" />
            </span>
            <p className="font-semibold text-foreground">Cách xử lý một ca</p>
            <ol className="space-y-2">
              {STEPS.map((t, i) => (
                <li key={t} className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">{i + 1}</span>
                  {t}
                </li>
              ))}
            </ol>
            <p className="flex items-center gap-3 text-xs">
              <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-red-600" /> Có tin mới</span>
              <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Có ca chưa ai nhận</span>
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default ExpertThreadsTab;
