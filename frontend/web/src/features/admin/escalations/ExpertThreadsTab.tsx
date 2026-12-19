import React, { useCallback, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import Pager from '@/features/expert/Pager';
import ThreadListRow from '@/features/expert/ThreadListRow';
import { THREAD_STATUS_LABEL, type ThreadListItem, type ThreadStatus } from '@/features/expert/thread';
import { fetchExpertThreads } from '@/features/expert/threadApi';
import { useThreadList } from '@/features/expert/useThreadList';

type Filter = 'ALL' | 'UNREAD' | 'MINE' | 'UNASSIGNED' | ThreadStatus;

/** TASK-71: mọi ca nông dân gửi (khám ảnh và chat) trong một danh sách, ca có tin mới lên đầu, lọc theo trạng thái. */
export const ExpertThreadsTab: React.FC<{ onOpen: (item: ThreadListItem) => void }> = ({ onOpen }) => {
  const [filter, setFilter] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  // Gõ xong 0,3 giây mới tìm, khỏi gọi máy chủ theo từng chữ
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const load = useCallback(
    (page: number) =>
      fetchExpertThreads({
        page,
        page_size: 20,
        q: query || undefined,
        unread: filter === 'UNREAD' || undefined,
        assigned: filter === 'MINE' ? 'me' : filter === 'UNASSIGNED' ? 'none' : undefined,
        status: filter === 'ALL' || filter === 'UNREAD' || filter === 'MINE' || filter === 'UNASSIGNED' ? undefined : filter,
      }),
    [filter, query]
  );
  const { data, failed, page, pages, setPage, refresh } = useThreadList(load);
  const counts = data?.status_counts;
  const filters: { key: Filter; label: string; count?: number }[] = [
    { key: 'ALL', label: 'Tất cả', count: counts && counts.waiting + counts.discussing + counts.closed },
    { key: 'UNREAD', label: 'Có tin mới', count: data?.unread_threads },
    { key: 'MINE', label: 'Ca của tôi', count: data?.mine_open ?? undefined },
    { key: 'UNASSIGNED', label: 'Chưa ai nhận', count: data?.unassigned_open ?? undefined },
    { key: 'WAITING', label: THREAD_STATUS_LABEL.WAITING, count: counts?.waiting },
    { key: 'DISCUSSING', label: THREAD_STATUS_LABEL.DISCUSSING, count: counts?.discussing },
    { key: 'CLOSED', label: THREAD_STATUS_LABEL.CLOSED, count: counts?.closed },
  ];

  return (
    <div className="space-y-4">
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm theo tên, số điện thoại, tên bệnh hoặc câu hỏi"
          aria-label="Tìm ca theo tên, số điện thoại, tên bệnh hoặc câu hỏi"
          className="h-9 pl-8 text-sm"
          maxLength={80}
        />
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc ca">
        {filters.map((f) => (
          <Button
            key={f.key}
            type="button"
            size="sm"
            aria-pressed={filter === f.key}
            variant={filter === f.key ? 'default' : 'outline'}
            onClick={() => setFilter(f.key)}
            className="h-8 px-3 text-xs"
          >
            {f.label}
            {f.count != null && <span className="ml-1.5 tabular-nums opacity-80">{f.count}</span>}
          </Button>
        ))}
      </div>

      {!data && failed ? (
        <div className="space-y-3 rounded-xl border border-border bg-card p-6 text-center text-sm">
          <p>Chưa tải được danh sách ca.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
            Thử lại
          </Button>
        </div>
      ) : !data ? (
        <div className="h-28 animate-pulse rounded-xl border border-border bg-card" role="status" aria-label="Đang tải" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
          {query ? `Không tìm thấy ca nào khớp "${query}".` : 'Không có ca nào trong mục này.'}
        </p>
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-2.5 xl:grid-cols-2">
            {data.items.map((item) => (
              <li key={item.id} className="min-w-0">
                <ThreadListRow item={item} role="EXPERT" onOpen={() => onOpen(item)} />
              </li>
            ))}
          </ul>
          <Pager page={page} pages={pages} onChange={setPage} />
        </>
      )}
    </div>
  );
};

export default ExpertThreadsTab;
