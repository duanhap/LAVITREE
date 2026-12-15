import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, ImageIcon, MessageSquareText } from 'lucide-react';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ThreadStatusBadge } from './ExpertThreadPanel';
import { plainText } from './plainText';
import { lastMessageText, type ThreadListItem, type ThreadRole } from './thread';

interface Props {
  item: ThreadListItem;
  role: ThreadRole;
  /** Có đường dẫn thì mở trang; không có thì gọi onOpen */
  href?: string | null;
  active?: boolean;
  onOpen?: () => void;
}

/** Một ca trong danh sách tư vấn. Dùng chung cho nông dân và chuyên gia. */
export const ThreadListRow: React.FC<Props> = ({ item, role, href, active, onOpen }) => {
  const Icon = item.kind === 'diagnosis' ? ImageIcon : MessageSquareText;
  const className = cn(
    'flex w-full min-w-0 items-start gap-3 rounded-xl border bg-card p-3.5 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    active
      ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
      : item.unread > 0
        ? 'border-primary/60'
        : 'border-border'
  );
  const content = (
    <>
      {item.image_url ? (
        <img src={item.image_url} alt="" className="h-14 w-14 shrink-0 rounded-lg border border-border object-cover" />
      ) : (
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
      )}
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <ThreadStatusBadge status={item.status} />
          {item.unread > 0 && (
            <span className="whitespace-nowrap rounded-full bg-red-600 px-2 py-px font-bold text-white">{item.unread} tin mới</span>
          )}
          <span>{formatDate(item.last_activity_at)}</span>
        </span>
        <span className="line-clamp-2 break-words text-sm font-semibold text-foreground">{item.title}</span>
        <span className="block text-[11px] text-muted-foreground">
          {item.kind === 'diagnosis' ? 'Ca khám ảnh' : 'Câu hỏi với Lavi'}
          {item.farmer_name ? ` · ${item.farmer_name}` : ''}
          {item.farmer_phone ? ` · ${item.farmer_phone}` : ''}
        </span>
        <span className="line-clamp-2 break-words text-xs text-muted-foreground">{plainText(lastMessageText(item, role))}</span>
      </span>
      <ChevronRight className="mt-4 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </>
  );
  return href ? (
    <Link to={href} className={className}>
      {content}
    </Link>
  ) : (
    <button type="button" onClick={onOpen} className={className}>
      {content}
    </button>
  );
};

export default ThreadListRow;
