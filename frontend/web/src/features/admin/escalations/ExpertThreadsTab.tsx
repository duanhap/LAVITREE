import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, ImageIcon, Inbox, MessageSquareText, MessagesSquare, PanelLeftClose, PanelLeftOpen, Search, UserCheck, Users } from 'lucide-react';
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

interface Opened {
  farmerId: string;
  caseId: string;
  key: number;
}

interface FarmerChatProps {
  opened: Opened;
  onBack: () => void;
  /** Màn rộng: ẩn/hiện cột danh sách để khung chat rộng hơn */
  listHidden: boolean;
  onToggleList: () => void;
  onActiveCase: (id: string | null) => void;
  onConclude: (item: TimelineCase) => void;
}

/** Đoạn chat gộp với một nông dân: đọc thẻ ca, nhận ca, trả lời hoặc kết luận ngay tại đây. */
const FarmerChat: React.FC<FarmerChatProps> = ({ opened, onBack, listHidden, onToggleList, onActiveCase, onConclude }) => {
  const chat = useTimeline(opened.farmerId);
  return (
    <>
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
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-bold text-foreground">{chat.data?.farmer_name || 'Nông dân'}</h2>
          {chat.data && (
            <p className="text-xs text-muted-foreground">
              {[chat.data.farmer_phone, `${chat.data.cases.length} lần hỏi`].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      </header>
      <ExpertChat
        chat={chat}
        draftKey={opened.farmerId}
        focus={{ id: opened.caseId, key: opened.key }}
        onActiveCase={onActiveCase}
        onConclude={onConclude}
      />
    </>
  );
};

/** Một vấn đề trong khối của nông dân. */
const CaseRow: React.FC<{ item: FarmerCase; active: boolean; meId?: string; onOpen: () => void }> = ({ item, active, meId, onOpen }) => {
  const Icon = item.kind === 'diagnosis' ? ImageIcon : MessageSquareText;
  const who = item.status === 'CLOSED' ? null : assignmentView(item.assigned_expert_id, item.assigned_expert_name, meId);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active || undefined}
      className={cn(
        'flex w-full min-w-0 items-center gap-2.5 rounded-xl p-2 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active && 'bg-secondary'
      )}
    >
      {item.image_url ? (
        <img src={item.image_url} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
      ) : (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      )}
      <span className="min-w-0 flex-1 space-y-1">
        <span className="line-clamp-2 text-sm leading-snug text-foreground [overflow-wrap:anywhere]">{item.title}</span>
        <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <ThreadStatusBadge status={item.status} />
          {who && <span className={who.state === 'none' ? 'font-semibold text-status-confusion' : ''}>{who.label}</span>}
        </span>
      </span>
      {item.unread > 0 && (
        <span
          aria-label={`${item.unread} tin mới`}
          className="min-w-5 shrink-0 rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-5 text-white"
        >
          {item.unread}
        </span>
      )}
    </button>
  );
};

const CASES_PREVIEW = 3;

/** Vấn đề hiện trong khối: 3 cái đầu (máy chủ đã xếp tin mới, việc mới lên trước); ca đang mở luôn hiện. */
function visibleCases(group: FarmerGroup, all: boolean, activeCase: string | null): FarmerCase[] {
  if (all || group.cases.length <= CASES_PREVIEW) return group.cases;
  const head = group.cases.slice(0, CASES_PREVIEW);
  const active = group.cases.find((c) => c.id === activeCase);
  return active && !head.includes(active) ? [...head, active] : head;
}

const initialOf = (name?: string | null) => (name?.trim().split(/\s+/).filter((w) => /^\p{L}/u.test(w)).pop()?.[0] ?? 'N').toUpperCase();

// UAT 21/12: bảng số nhỏ thay cho 4 nút lọc khó hiểu; mỗi ô vừa là con số vừa là bộ lọc
const VIEWS: { key: QueueView; label: string; hint: string; icon: React.ElementType; tone: string }[] = [
  { key: 'open', label: 'Cần xử lý', hint: 'Chưa chốt, chờ chuyên gia', icon: Inbox, tone: 'text-red-700 dark:text-red-400' },
  { key: 'mine', label: 'Ca của tôi', hint: 'Bạn đã nhận, chưa chốt', icon: UserCheck, tone: 'text-primary' },
  { key: 'closed', label: 'Đã chốt', hint: 'Đã có kết luận', icon: CheckCircle2, tone: 'text-emerald-700 dark:text-emerald-400' },
  { key: 'all', label: 'Tất cả', hint: 'Mọi ca của mọi nông dân', icon: Users, tone: 'text-muted-foreground' },
];

const STEPS = ['Chọn một vấn đề ở cột trái', 'Nhắn trả lời ngay: gửi tin đầu là tự nhận ca', 'Bấm "Kết luận" khi đã đủ cơ sở'];

const EMPTY: Record<QueueView, string> = {
  open: 'Không còn ca nào chờ xử lý.',
  mine: 'Bạn chưa nhận ca nào.',
  closed: 'Chưa có ca nào đã chốt.',
  all: 'Chưa có nông dân nào hỏi.',
};

/** Bên trái: mỗi nông dân một khối, trong khối là các vấn đề. Bên phải: đoạn chat với người đó, nhảy tới đúng vấn đề. */
export const ExpertThreadsTab: React.FC<{ onConclude: (item: TimelineCase) => void }> = ({ onConclude }) => {
  const { user } = useAuth();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [activeCase, setActiveCase] = useState<string | null>(null);
  const [listHidden, setListHidden] = useState(false);
  // UAT 21/12: nông dân hỏi nhiều thì khối dài lê thê; chỉ hiện vài vấn đề mới nhất, bấm mới mở hết
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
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

  const open = (group: FarmerGroup, caseId: string) =>
    setOpened((prev) => ({ farmerId: group.farmer_id, caseId, key: (prev?.key ?? 0) + 1 }));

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
            'ml-auto flex h-10 items-center gap-2 rounded-full px-3.5 text-sm',
            unreadCases > 0 ? 'bg-red-50 font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-400' : 'text-muted-foreground'
          )}
          title="Nông dân nhắn mà chưa đọc"
        >
          <MessagesSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
          {unreadCases > 0 ? `${unreadCases} ca có tin mới` : 'Không có tin mới'}
        </span>
      </div>
    <div
      className={cn(
        'grid h-[calc(100dvh-12.5rem)] min-h-[36rem] min-w-0 grid-cols-1 overflow-hidden rounded-2xl border border-border bg-card',
        opened && listHidden ? 'lg:grid-cols-1' : 'lg:grid-cols-[20rem_minmax(0,1fr)]'
      )}
    >
      <div className={cn('flex min-h-0 min-w-0 flex-col gap-3 border-border p-3 lg:border-r', opened && 'max-lg:hidden', opened && listHidden && 'lg:hidden')}>
        <div className="relative shrink-0">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm tên, số điện thoại, câu hỏi"
            aria-label="Tìm nông dân hoặc câu hỏi"
            className="h-10 pl-8 text-sm"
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
          <div className="h-28 animate-pulse rounded-xl bg-muted/50" role="status" aria-label="Đang tải" />
        ) : data.items.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted-foreground">{query ? `Không thấy "${query}".` : EMPTY[view]}</p>
        ) : (
          <>
            <ul className="min-h-0 flex-1 space-y-2.5 overflow-y-auto">
              {data.items.map((group) => {
                const unread = group.cases.reduce((sum, c) => sum + c.unread, 0);
                const isOpen = opened?.farmerId === group.farmer_id;
                return (
                  <li
                    key={group.farmer_id}
                    className={cn('min-w-0 overflow-hidden rounded-2xl border bg-card', isOpen ? 'border-primary' : 'border-border')}
                  >
                    <button
                      type="button"
                      onClick={() => group.cases[0] && open(group, group.cases[0].id)}
                      className="flex w-full min-w-0 items-center gap-2.5 p-2.5 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary" aria-hidden="true">
                        {initialOf(group.farmer_name)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold text-foreground">{group.farmer_name || 'Nông dân'}</span>
                        <span className="block text-xs text-muted-foreground">
                          {group.cases.length} vấn đề · {formatThreadTime(group.cases[0]?.last_activity_at)}
                        </span>
                      </span>
                      {unread > 0 && (
                        <span className="shrink-0 rounded-full bg-red-600 px-2 text-[11px] font-bold leading-5 text-white">{unread} tin mới</span>
                      )}
                    </button>
                    <ul className="space-y-0.5 border-t border-border p-1.5">
                      {visibleCases(group, expanded.has(group.farmer_id), activeCase).map((c) => (
                        <li key={c.id}>
                          <CaseRow item={c} meId={user?.id} active={activeCase === c.id} onOpen={() => open(group, c.id)} />
                        </li>
                      ))}
                      {group.cases.length > CASES_PREVIEW && (
                        <li>
                          <button
                            type="button"
                            className="min-h-9 w-full rounded-lg px-2 text-left text-xs font-semibold text-primary hover:bg-muted/60"
                            onClick={() =>
                              setExpanded((prev) => {
                                const next = new Set(prev);
                                if (next.has(group.farmer_id)) next.delete(group.farmer_id);
                                else next.add(group.farmer_id);
                                return next;
                              })
                            }
                          >
                            {expanded.has(group.farmer_id) ? 'Thu gọn' : `Xem thêm ${group.cases.length - visibleCases(group, false, activeCase).length} vấn đề`}
                          </button>
                        </li>
                      )}
                    </ul>
                  </li>
                );
              })}
            </ul>
            <Pager page={page} pages={pages} onChange={setPage} />
          </>
        )}
      </div>

      <div className={cn('flex min-h-0 min-w-0 flex-col bg-muted/20', !opened && 'max-lg:hidden')}>
        {opened ? (
          <FarmerChat
            key={opened.farmerId}
            opened={opened}
            onBack={() => {
              setOpened(null);
              setActiveCase(null);
            }}
            listHidden={listHidden}
            onToggleList={() => setListHidden((v) => !v)}
            onActiveCase={setActiveCase}
            onConclude={onConclude}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-sm text-muted-foreground">
            <MessagesSquare className="h-9 w-9 text-primary" aria-hidden="true" />
            <p className="font-semibold text-foreground">Cách xử lý một ca</p>
            <ol className="space-y-2">
              {STEPS.map((t, i) => (
                <li key={t} className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">{i + 1}</span>
                  {t}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </div>
    </div>
  );
};

export default ExpertThreadsTab;
