import React from 'react';
import { Link } from 'react-router-dom';
import { ImageIcon, MessageSquareText } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { plainText } from './plainText';
import {
  formatThreadLabels,
  formatThreadTime,
  lastMessageText,
  type ThreadListItem,
  type ThreadRole,
  assignmentView,
} from './thread';

interface Props {
  item: ThreadListItem;
  role: ThreadRole;
  /** Có đường dẫn thì mở trang; không có thì gọi onOpen */
  href?: string | null;
  active?: boolean;
  onOpen?: () => void;
}

/** Một ca trong danh sách tư vấn (kiểu ứng dụng nhắn tin). Dùng chung cho nông dân và chuyên gia. */
export const ThreadListRow: React.FC<Props> = ({ item, role, href, active, onOpen }) => {
  const Icon = item.kind === 'diagnosis' ? ImageIcon : MessageSquareText;
  const { primary, secondary } = formatThreadLabels(item, role);
  const { user } = useAuth();
  const assignment = role === 'EXPERT' && item.status !== 'CLOSED' ? assignmentView(item.assigned_expert_id, item.assigned_expert_name, user?.id) : null;
  const className = cn(
    'flex w-full min-w-0 items-center gap-3 rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    active
      ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
      : item.unread > 0
        ? 'border-primary/60'
        : 'border-border'
  );
  const content = (
    <>
      <span className="relative shrink-0">
        {item.image_url ? (
          <img src={item.image_url} alt="" className="h-11 w-11 rounded-lg border border-border object-cover" />
        ) : (
          <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-secondary text-primary">
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
        )}
        {item.unread > 0 && (
          <span
            aria-label={`${item.unread} tin mới`}
            className="absolute -right-1.5 -top-1.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-4 text-white shadow-2xs"
          >
            {item.unread > 99 ? '99+' : item.unread}
          </span>
        )}
      </span>

      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate text-sm font-semibold text-foreground">{primary}</span>
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
            {formatThreadTime(item.last_activity_at)}
          </span>
        </span>
        {secondary && (
          <span className="block truncate text-xs font-medium text-foreground/80">{secondary}</span>
        )}
        <span className="block truncate text-xs text-muted-foreground">
          {plainText(lastMessageText(item, role))}
        </span>
        {assignment && (
          <span
            className={cn(
              'inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold',
              assignment.state === 'none' && 'bg-status-confusion-bg text-status-confusion',
              assignment.state === 'mine' && 'bg-primary/10 text-primary',
              assignment.state === 'other' && 'bg-muted text-muted-foreground'
            )}
          >
            {assignment.label}
          </span>
        )}
      </span>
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
