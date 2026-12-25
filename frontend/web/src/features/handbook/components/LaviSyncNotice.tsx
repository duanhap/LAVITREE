import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import type { DoseConflict } from '../laviSync';
import { DoseConflictList } from './DoseConflictList';

const PATH = '/handbook/admin/knowledge-sync';

interface SyncState {
  published: number;
  missing: Array<{ class_code: string; title: string }>;
}
interface SyncResult {
  added: number;
  skipped: Array<{ class_code: string; title: string; conflicts: DoseConflict[] }>;
  reindex_status: string;
}

/** Bài đăng từ trước khi Lavi biết đọc Sổ tay: cho đưa vào một lần. Đủ bài rồi thì không hiện gì. */
export const LaviSyncNotice: React.FC = () => {
  const [state, setState] = useState<SyncState | null>(null);
  const [skipped, setSkipped] = useState<SyncResult['skipped']>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setState((await apiClient.get<SyncState>(PATH)).data);
    } catch {
      setState(null); // Phần phụ: không tải được thì trang Sổ tay vẫn dùng bình thường
    }
  }, []);
  useEffect(() => void load(), [load]);

  const run = async (confirm?: string) => {
    setBusy(true);
    try {
      const { data } = await apiClient.post<SyncResult>(PATH, undefined, { params: confirm ? { confirm } : undefined });
      setSkipped(data.skipped);
      if (data.added > 0) toast.success(`Đã đưa ${data.added} bài vào Lavi. Lavi học xong sau ít phút.`);
      await load();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const waiting = state?.missing.length ?? 0;
  if (waiting === 0) return null;
  return (
    <section aria-label="Bài Lavi chưa học" className="space-y-3 rounded-xl border border-border bg-secondary/50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-60 text-sm text-foreground">
          {skipped.length > 0
            ? `${skipped.length} bài có liều hoặc ngày cách ly khác nguồn khác nên Lavi chưa học. Bấm từng bài để xem số nào đúng.`
            : `Lavi chưa học ${waiting} trong ${state!.published} bài đang đăng.`}
        </p>
        {skipped.length === 0 && (
          <Button type="button" className="h-10" disabled={busy} onClick={() => void run()}>
            {busy ? 'Đang đưa vào...' : 'Cho Lavi học'}
          </Button>
        )}
      </div>
      {skipped.map((s) => (
        <details key={s.class_code} className="rounded-lg bg-card p-3 text-sm">
          <summary className="cursor-pointer font-semibold">{s.title}</summary>
          <div className="mt-2 space-y-2">
            <DoseConflictList conflicts={s.conflicts} />
            <div className="flex flex-wrap items-center gap-3">
              <Link
                to={`/admin/handbook/${encodeURIComponent(s.class_code)}`}
                className="inline-flex h-10 items-center rounded-lg bg-primary px-4 text-base font-medium text-primary-foreground hover:bg-primary-hover"
              >
                Sửa bài
              </Link>
              <Button type="button" variant="outline" className="h-10" disabled={busy} onClick={() => void run(s.class_code)}>
                Bài đúng, cho Lavi học
              </Button>
            </div>
          </div>
        </details>
      ))}
    </section>
  );
};

export default LaviSyncNotice;
