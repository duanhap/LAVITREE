import React from 'react';
import { ImageIcon, MessageSquareText } from 'lucide-react';
import { cn } from '@/lib/utils';
import { caseTitle, formatThreadTime, type ThreadRole, type TimelineCase } from './thread';
import { ThreadStatusBadge } from './ThreadStatusBadge';

interface Props {
  cases: TimelineCase[];
  role: ThreadRole;
  activeId?: string | null;
  onPick: (id: string) => void;
}

/** Mục lục các lần hỏi: bấm để nhảy tới thẻ trong đoạn chat. */
export const CaseIndex: React.FC<Props> = ({ cases, role, activeId, onPick }) => (
  <ul className="space-y-1">
    {[...cases]
      .sort((a, b) => Date.parse(b.opened_at) - Date.parse(a.opened_at))
      .map((c) => {
        const Icon = c.kind === 'diagnosis' ? ImageIcon : MessageSquareText;
        return (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => onPick(c.id)}
              className={cn(
                'flex w-full min-w-0 items-center gap-2.5 rounded-xl p-2 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                activeId === c.id && 'bg-secondary'
              )}
            >
              {c.image_url ? (
                <img src={c.image_url} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
              ) : (
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              )}
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="line-clamp-2 text-sm font-medium leading-snug text-foreground [overflow-wrap:anywhere]">
                  {caseTitle(c)}
                </span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  {formatThreadTime(c.opened_at)} <ThreadStatusBadge status={c.status} role={role} />
                </span>
              </span>
              {c.unread > 0 && (
                <span
                  aria-label={`${c.unread} tin mới`}
                  className="min-w-5 shrink-0 rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-5 text-white"
                >
                  {c.unread}
                </span>
              )}
            </button>
          </li>
        );
      })}
  </ul>
);

export default CaseIndex;
