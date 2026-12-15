import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, ImageIcon, MessageSquareText, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { plainText } from '@/features/expert/plainText';
import { useExpertInbox } from '@/features/expert/useExpertInbox';

/** TASK-71: mọi ca nông dân đã gửi chuyên gia, phản hồi mới lên đầu; bấm vào mở đúng chỗ. */
export const ConsultationsPage: React.FC = () => {
  const { items, loading, failed, refresh } = useExpertInbox();

  return (
    <div className="mx-auto max-w-3xl space-y-5 py-2">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Tư vấn từ chuyên gia</h1>
        <p className="text-sm text-muted-foreground">Các ca khám ảnh và câu trả lời của Lavi bạn đã nhờ chuyên gia xem.</p>
      </div>

      {loading ? (
        <div className="space-y-2.5" role="status" aria-label="Đang tải">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-border bg-card" />
          ))}
        </div>
      ) : failed ? (
        <div className="space-y-3 rounded-xl border border-border bg-card p-6 text-center">
          <p className="text-sm text-foreground">Chưa tải được danh sách. Bạn kiểm tra mạng rồi thử lại.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
            Thử lại
          </Button>
        </div>
      ) : items.length === 0 ? (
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
        <ul className="space-y-2.5">
          {items.map((item) => {
            const Icon = item.kind === 'diagnosis' ? ImageIcon : MessageSquareText;
            return (
              <li key={item.key}>
                <Link
                  to={item.href}
                  className={cn(
                    'flex min-w-0 items-start gap-3 rounded-xl border bg-card p-3.5 transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    item.isNew ? 'border-primary/60' : 'border-border'
                  )}
                >
                  {item.imageUrl ? (
                    <img src={item.imageUrl} alt="" className="h-14 w-14 shrink-0 rounded-lg border border-border object-cover" />
                  ) : (
                    <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                      <span>{item.kind === 'diagnosis' ? 'Ca khám ảnh' : 'Câu hỏi với Lavi'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDate(item.activityAt)}</span>
                      {item.isNew && (
                        <span className="rounded-full bg-red-600 px-2 py-px font-bold text-white">Trả lời mới</span>
                      )}
                    </span>
                    <span className="line-clamp-2 break-words text-sm font-semibold text-foreground">{item.title}</span>
                    <span className={cn('block text-xs', item.answered ? 'font-medium text-primary' : 'text-muted-foreground')}>
                      {item.statusLabel}
                    </span>
                    {item.reply && (
                      <span className="line-clamp-2 break-words text-xs text-muted-foreground">{plainText(item.reply)}</span>
                    )}
                  </span>
                  <ChevronRight className="mt-4 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default ConsultationsPage;
