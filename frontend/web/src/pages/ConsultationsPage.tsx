import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ExpertThreadPanel from '@/features/expert/ExpertThreadPanel';
import Pager from '@/features/expert/Pager';
import ThreadListRow from '@/features/expert/ThreadListRow';
import { threadHref, type ThreadListItem } from '@/features/expert/thread';
import { fetchMyThreads } from '@/features/expert/threadApi';
import { useThreadList } from '@/features/expert/useThreadList';

const loadMine = (page: number) => fetchMyThreads(page);

/** TASK-71: mọi ca nông dân đã gửi chuyên gia, ca có tin mới lên đầu; bấm vào mở đúng chỗ. */
export const ConsultationsPage: React.FC = () => {
  const { data, failed, page, pages, setPage, refresh } = useThreadList(loadMine);
  const [opened, setOpened] = useState<ThreadListItem | null>(null);

  return (
    <div className="mx-auto max-w-3xl space-y-5 py-2">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Tư vấn từ chuyên gia</h1>
        <p className="text-sm text-muted-foreground">Các ca khám ảnh và câu trả lời của Lavi bạn đã nhờ chuyên gia xem.</p>
      </div>

      {!data && failed ? (
        <div className="space-y-3 rounded-xl border border-border bg-card p-6 text-center">
          <p className="text-sm text-foreground">Chưa tải được danh sách. Bạn kiểm tra mạng rồi thử lại.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
            Thử lại
          </Button>
        </div>
      ) : !data ? (
        <div className="space-y-2.5" role="status" aria-label="Đang tải">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-border bg-card" />
          ))}
        </div>
      ) : data.total === 0 ? (
        <div className="space-y-3 rounded-xl border border-dashed border-border bg-card p-8 text-center">
          <UserCheck className="mx-auto h-9 w-9 text-primary" aria-hidden="true" />
          <p className="text-sm text-foreground">Bạn chưa hỏi chuyên gia lần nào.</p>
          <p className="text-xs text-muted-foreground">
            Khi Lavi trả lời về thuốc, cách chữa hoặc kết quả khám ảnh, bấm “Hỏi chuyên gia” ngay dưới câu đó.
          </p>
          <Button asChild size="sm">
            <Link to="/chat">Trò chuyện với Lavi</Link>
          </Button>
        </div>
      ) : (
        <>
          <ul className="space-y-2.5">
            {data.items.map((item) => (
              <li key={item.id}>
                <ThreadListRow item={item} role="FARMER" href={threadHref(item)} onOpen={() => setOpened(item)} />
              </li>
            ))}
          </ul>
          <Pager page={page} pages={pages} onChange={setPage} />
        </>
      )}

      {/* Cuộc trò chuyện với Lavi đã bị xóa: vẫn đọc và nhắn được ngay tại đây */}
      <Dialog open={!!opened} onOpenChange={(open) => !open && setOpened(null)}>
        <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] overflow-y-auto overflow-x-hidden rounded-2xl p-4 sm:max-w-xl">
          <DialogHeader className="pr-8 text-left">
            <DialogTitle className="break-words text-base">{opened?.title}</DialogTitle>
            <DialogDescription className="text-xs">Bạn đã xóa cuộc trò chuyện này với Lavi. Phần trao đổi với chuyên gia vẫn còn.</DialogDescription>
          </DialogHeader>
          {opened?.approval_id && <ExpertThreadPanel target={{ approvalId: opened.approval_id }} />}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ConsultationsPage;
