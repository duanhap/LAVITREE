import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

interface ActionLogItem {
  id: string;
  created_at: string;
  actor_name: string | null;
  actor_email: string | null;
  action: string;
  summary: string;
}

interface ActionLogPage {
  total: number;
  page: number;
  page_size: number;
  items: ActionLogItem[];
}

const ACTION_LABELS: Record<string, string> = {
  USER_ROLE: 'Đổi quyền',
  USER_CREATE: 'Tạo tài khoản',
  USER_LOCK: 'Khóa tài khoản',
  USER_UNLOCK: 'Mở khóa',
  USER_RESET_PASSWORD: 'Đặt lại mật khẩu',
  PRODUCT_STOCK: 'Sửa tồn kho',
  PRODUCT_ALLOWED: 'Lưu hành thuốc',
  DOSE_SAVE: 'Ghi liều',
  DOSE_DELETE: 'Xóa liều',
  CASE_TAKEOVER: 'Nhận lại ca',
};

const PAGE_SIZE = 10;

/** Nhật ký thao tác nhạy cảm của quản trị viên và chuyên gia: ai làm gì, lúc nào. Chỉ đọc. */
export const AdminActionLogCard: React.FC = () => {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const logs = useQuery({
    queryKey: ['admin-action-logs', page, action],
    queryFn: async () =>
      (
        await apiClient.get<ActionLogPage>('/admin/action-logs', {
          params: { page, page_size: PAGE_SIZE, action: action || undefined },
        })
      ).data,
    placeholderData: (prev) => prev,
  });
  const totalPages = Math.max(1, Math.ceil((logs.data?.total ?? 0) / PAGE_SIZE));

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <History className="h-4 w-4" aria-hidden="true" /> Nhật ký thao tác
          </h2>
          <p className="text-xs text-muted-foreground">
            Ghi lại đổi quyền, khóa tài khoản, đặt lại mật khẩu, sửa tồn kho, bật/dừng lưu hành và nhận lại ca.
          </p>
        </div>
        <select
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setPage(1);
          }}
          aria-label="Lọc theo loại thao tác"
          className="h-8 rounded-md border border-border bg-background px-2 text-xs"
        >
          <option value="">Tất cả thao tác</option>
          {Object.entries(ACTION_LABELS).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {logs.isError ? (
        <p className="text-xs text-rose-600">Không tải được nhật ký: {getErrorMessage(logs.error)}</p>
      ) : logs.isLoading ? (
        <p className="text-xs text-muted-foreground">Đang tải…</p>
      ) : (logs.data?.items.length ?? 0) === 0 ? (
        <p className="text-xs text-muted-foreground">Chưa có thao tác nào được ghi.</p>
      ) : (
        <ul className="divide-y divide-border text-xs">
          {logs.data!.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
              <time className="w-28 shrink-0 tabular-nums text-muted-foreground" dateTime={item.created_at}>
                {new Date(item.created_at).toLocaleString('vi-VN', {
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
              <span className="w-32 shrink-0 font-medium">{ACTION_LABELS[item.action] ?? item.action}</span>
              <span className="min-w-0 flex-1 break-words">{item.summary}</span>
              <span className="text-muted-foreground" title={item.actor_email ?? undefined}>
                {item.actor_name ?? 'Tài khoản đã xóa'}
              </span>
            </li>
          ))}
        </ul>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs">
          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Trước
          </Button>
          <span className="tabular-nums">
            Trang {page}/{totalPages}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            Sau
          </Button>
        </div>
      )}
    </Card>
  );
};
