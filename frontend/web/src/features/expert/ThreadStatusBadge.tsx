import React from 'react';
import { cn } from '@/lib/utils';
import { THREAD_STATUS_LABEL, type ThreadRole, type ThreadStatus } from './thread';

const STYLE: Record<ThreadStatus, string> = {
  WAITING: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200',
  DISCUSSING: 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200',
  CLOSED: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200',
};

const FARMER_LABEL: Record<ThreadStatus, string> = {
  WAITING: 'Đang chờ trả lời',
  DISCUSSING: 'Đang trao đổi',
  CLOSED: 'Đã có kết luận',
};

export const ThreadStatusBadge: React.FC<{ status: ThreadStatus; role?: ThreadRole }> = ({ status, role }) => (
  <span className={cn('whitespace-nowrap rounded-full border px-2 py-px text-[11px] font-semibold', STYLE[status])}>
    {(role === 'FARMER' ? FARMER_LABEL : THREAD_STATUS_LABEL)[status]}
  </span>
);

export default ThreadStatusBadge;
