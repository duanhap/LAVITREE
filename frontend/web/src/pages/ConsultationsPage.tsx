import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Camera,
  ExternalLink,
  ImageIcon,
  Loader2,
  MessageSquarePlus,
  MessageSquareText,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { ClampedText } from '@/features/expert/ExpertContextView';
import ExpertThreadPanel from '@/features/expert/ExpertThreadPanel';
import Pager from '@/features/expert/Pager';
import ThreadListRow from '@/features/expert/ThreadListRow';
import {
  CONSULTATION_THREAD_ACTIVE_EVENT,
  consultationThreadHref,
  formatThreadLabels,
  threadHref,
  type ThreadListItem,
} from '@/features/expert/thread';
import { fetchMyThreads, fetchThreadByCase } from '@/features/expert/threadApi';
import { useThreadList } from '@/features/expert/useThreadList';
import { THREADS_CHANGED_EVENT } from '@/features/expert/useUnreadThreads';

const loadMine = (page: number) => fetchMyThreads(page);

interface HistoryPickerItem {
  id: string;
  created_at: string;
  plant_name: string;
  disease_name: string;
  original_image_url: string;
  requires_expert: boolean;
}

/**
 * TASK-74 Phần 1: Gom toàn bộ trao đổi với chuyên gia về một hộp chat duy nhất (/consultations).
 * - Máy tính: danh sách ca bên trái, đoạn chat (ExpertThreadPanel) bên phải.
 * - Điện thoại: danh sách, bấm vào mở chat toàn màn hình, có nút Quay lại, ô nhập ghim ở đáy.
 */
export const ConsultationsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const threadParam = searchParams.get('thread');
  const { data, failed, page, pages, setPage, refresh } = useThreadList(loadMine);

  const [resolvedItem, setResolvedItem] = useState<ThreadListItem | null>(null);
  // Kết quả dò ca, gắn với đúng mã đã dò: 'missing' = đã xem hết danh sách mà không có, 'failed' = lỗi mạng
  const [lookup, setLookup] = useState<{ id: string; result: 'missing' | 'failed' } | null>(null);
  const [lookupTry, setLookupTry] = useState(0);

  const [askOpen, setAskOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyItems, setHistoryItems] = useState<HistoryPickerItem[]>([]);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [farmerNotes, setFarmerNotes] = useState('');
  const [submittingAsk, setSubmittingAsk] = useState(false);

  const items = useMemo(() => data?.items ?? [], [data]);

  // 74-3: Trên màn rộng (>= 768px), nếu chưa có ?thread= thì gắn ca đầu vào URL một lần (replace) để không nhảy ca khi danh sách đổi thứ tự
  useEffect(() => {
    if (threadParam || items.length === 0) return;
    if (typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches) {
      navigate(consultationThreadHref(items[0].id), { replace: true });
    }
  }, [threadParam, items, navigate]);

  const inCurrentPage = useMemo<ThreadListItem | null>(() => {
    if (!threadParam) return null;
    return items.find((it) => it.id === threadParam) ?? null;
  }, [items, threadParam]);

  const listSettled = Boolean(data) || failed;

  // 74-4: Nếu ?thread=<id> không nằm trong trang danh sách hiện tại, dò lần lượt các trang /expert-threads/mine
  useEffect(() => {
    if (!threadParam) {
      setResolvedItem(null);
      return;
    }
    if (inCurrentPage) {
      setResolvedItem(inCurrentPage);
      return;
    }
    if (resolvedItem && resolvedItem.id === threadParam) return;
    // Chờ danh sách tải xong: phần lớn trường hợp ca nằm ngay trong đó
    if (!listSettled) return;

    let cancelled = false;
    setLookup(null);
    (async () => {
      try {
        let p = 1;
        let totalPages = 1;
        while (p <= totalPages && !cancelled) {
          const res = await fetchMyThreads(p);
          if (cancelled) return;
          const found = res.items.find((it) => it.id === threadParam);
          if (found) {
            setResolvedItem(found);
            return;
          }
          totalPages = Math.max(1, Math.ceil(res.total / Math.max(1, res.page_size)));
          p += 1;
        }
        if (!cancelled) setLookup({ id: threadParam, result: 'missing' });
      } catch {
        if (!cancelled) setLookup({ id: threadParam, result: 'failed' });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [threadParam, inCurrentPage, resolvedItem, listSettled, lookupTry]);

  const activeItem = inCurrentPage ?? (resolvedItem?.id === threadParam ? resolvedItem : null);
  const mobileThreadOpen = Boolean(threadParam && activeItem);

  // 74-4: Thông báo cho AppShell chỉ ẩn menu dưới khi đang mở thật một đoạn chat hợp lệ (tránh mất menu khi 404)
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent(CONSULTATION_THREAD_ACTIVE_EVENT, { detail: { active: mobileThreadOpen } })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent(CONSULTATION_THREAD_ACTIVE_EVENT, { detail: { active: false } })
      );
    };
  }, [mobileThreadOpen]);

  const openThread = (id: string) => {
    navigate(consultationThreadHref(id));
  };

  const closeThreadMobile = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('thread');
    // replace: bấm Back của điện thoại không mở lại đoạn chat vừa thoát
    setSearchParams(next, { replace: true });
  };

  const openAskDialog = async () => {
    setAskOpen(true);
    setPickedId(null);
    setFarmerNotes('');
    setHistoryLoading(true);
    try {
      const res = await apiClient.get<{ items: HistoryPickerItem[] }>('/diagnose/history', {
        params: { page: 1, pageSize: 10 },
      });
      setHistoryItems(res.data?.items ?? []);
    } catch {
      setHistoryItems([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const submitAskExisting = async () => {
    if (!pickedId || submittingAsk) return;
    const chosen = historyItems.find((h) => h.id === pickedId);
    if (chosen?.requires_expert) {
      const existing = items.find((t) => t.diagnosis_id === chosen.id);
      if (existing) {
        setAskOpen(false);
        openThread(existing.id);
        return;
      }
      setSubmittingAsk(true);
      try {
        const threadPage = await fetchThreadByCase({ diagnosisId: chosen.id });
        setAskOpen(false);
        openThread(threadPage.id);
      } catch (err) {
        toast.error(getErrorMessage(err));
      } finally {
        setSubmittingAsk(false);
      }
      return;
    }
    setSubmittingAsk(true);
    try {
      await apiClient.post(`/diagnose/${encodeURIComponent(pickedId)}/request-expert`, {
        farmer_notes: farmerNotes.trim() || null,
      });
      toast.success('Đã gửi ca tới chuyên gia Lavitree.');
      setAskOpen(false);
      window.dispatchEvent(new Event(THREADS_CHANGED_EVENT));
      const threadPage = await fetchThreadByCase({ diagnosisId: pickedId });
      await refresh();
      openThread(threadPage.id);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSubmittingAsk(false);
    }
  };

  const activeTarget = activeItem
    ? activeItem.kind === 'diagnosis' && activeItem.diagnosis_id
      ? { diagnosisId: activeItem.diagnosis_id }
      : activeItem.approval_id
        ? { approvalId: activeItem.approval_id }
        : null
    : null;

  const activeLabels = activeItem ? formatThreadLabels(activeItem, 'FARMER') : null;
  const detailLink = activeItem ? threadHref(activeItem) : null;
  const lookupResult = threadParam && !activeItem && lookup?.id === threadParam ? lookup.result : null;
  const threadLoading = Boolean(threadParam && !activeItem && !lookupResult);

  return (
    <div className="mx-auto flex h-full min-h-0 min-w-0 w-full max-w-7xl flex-col overflow-hidden md:flex-row md:border-x md:border-border bg-card/60">
      {/* CỘT TRÁI: DANH SÁCH CA CHAT */}
      <aside
        aria-label="Danh sách ca chat với chuyên gia"
        className={cn(
          'flex min-h-0 min-w-0 flex-col border-border bg-card md:w-80 lg:w-96 md:shrink-0 md:border-r',
          threadParam ? 'hidden md:flex' : 'flex flex-1 md:flex-initial'
        )}
      >
        <div className="shrink-0 space-y-2 border-b border-border px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-lg font-bold tracking-tight text-foreground">Chat với chuyên gia</h1>
            <Button type="button" size="sm" onClick={() => void openAskDialog()} className="h-8 gap-1.5 text-xs cursor-pointer shrink-0">
              <MessageSquarePlus className="h-3.5 w-3.5" />
              <span>Hỏi chuyên gia</span>
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Chuyên gia trả lời khi rảnh, có thể mất vài ngày. Cần gấp thì hỏi Lavi hoặc cán bộ khuyến nông xã.
          </p>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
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
                <div key={i} className="h-20 animate-pulse rounded-xl border border-border bg-muted/40" />
              ))}
            </div>
          ) : data.total === 0 ? (
            <div className="space-y-3 rounded-xl border border-dashed border-border bg-card p-6 text-center">
              <UserCheck className="mx-auto h-8 w-8 text-primary" aria-hidden="true" />
              <p className="text-sm font-medium text-foreground">Bạn chưa có đoạn chat nào với chuyên gia.</p>
              <p className="text-xs text-muted-foreground">
                Chọn một ca khám lá đã có hoặc chụp ảnh lá mới để nhờ chuyên gia Lavitree xem giúp.
              </p>
              <Button type="button" size="sm" onClick={() => void openAskDialog()} className="cursor-pointer">
                Hỏi chuyên gia
              </Button>
            </div>
          ) : (
            <>
              <ul className="space-y-2">
                {items.map((item) => (
                  <li key={item.id}>
                    <ThreadListRow
                      item={item}
                      role="FARMER"
                      active={activeItem?.id === item.id}
                      onOpen={() => openThread(item.id)}
                    />
                  </li>
                ))}
              </ul>
              <Pager page={page} pages={pages} onChange={setPage} />
            </>
          )}
        </div>
      </aside>

      {/* CỘT PHẢI: ĐOẠN CHAT HIỆN TẠI (74-1: min-w-0 overflow-hidden chống tràn ngang khi tên/câu dài) */}
      <section
        aria-label="Nội dung đoạn chat với chuyên gia"
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background',
          threadParam ? 'flex' : 'hidden md:flex'
        )}
      >
        {threadLoading ? (
          <div className="flex flex-1 items-center justify-center p-6 text-muted-foreground" role="status" aria-label="Đang tìm đoạn chat">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : activeItem && activeTarget && activeLabels ? (
          <>
            <header className="flex min-w-0 shrink-0 items-center gap-3 border-b border-border bg-card px-3 py-2.5 sm:px-4">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={closeThreadMobile}
                className="md:hidden h-8 px-2 gap-1 shrink-0 cursor-pointer"
                aria-label="Quay lại danh sách"
              >
                <ArrowLeft className="h-4 w-4" />
                <span className="text-xs">Quay lại</span>
              </Button>

              {activeItem.image_url ? (
                <img
                  src={activeItem.image_url}
                  alt={activeLabels.primary}
                  className="h-10 w-10 shrink-0 rounded-lg border border-border object-cover"
                />
              ) : (
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  {activeItem.kind === 'diagnosis' ? (
                    <ImageIcon className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <MessageSquareText className="h-4 w-4" aria-hidden="true" />
                  )}
                </span>
              )}

              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <h2 className="min-w-0 flex-1 truncate text-sm font-bold text-foreground">
                    {activeLabels.primary}
                  </h2>
                  {detailLink && (
                    <Link
                      to={detailLink}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline shrink-0 whitespace-nowrap"
                    >
                      <span className="sm:hidden">Hồ sơ</span>
                      <span className="hidden sm:inline">Xem hồ sơ ca này</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Chuyên gia trả lời khi rảnh, có thể mất vài ngày. Cần gấp thì hỏi Lavi hoặc cán bộ khuyến nông xã.
                </p>
              </div>
            </header>

            {/* 74-2: Câu hỏi đầy đủ hiện thành khối đầu tiên trong đoạn chat, dài thì có "Xem hết" */}
            {activeItem.kind === 'chat' && activeItem.title && (
              <div className="max-h-[30dvh] min-w-0 shrink-0 overflow-y-auto border-b border-border/70 bg-muted/35 px-3 py-2 text-xs sm:px-4">
                <p className="mb-0.5 text-[11px] font-semibold text-muted-foreground">Câu hỏi gốc của bạn:</p>
                <ClampedText text={activeItem.title} className="text-foreground [overflow-wrap:anywhere]" />
              </div>
            )}

            <ExpertThreadPanel
              key={activeItem.id}
              target={activeTarget}
              fillHeight
              className="rounded-none border-0 bg-muted/20"
            />
          </>
        ) : lookupResult === 'failed' ? (
          <div className="flex flex-1 flex-col items-center justify-center p-6 text-center space-y-3">
            <p className="text-sm text-foreground">Chưa mở được đoạn chat. Bạn kiểm tra mạng rồi thử lại.</p>
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={() => setLookupTry((n) => n + 1)} className="cursor-pointer">
                Thử lại
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={closeThreadMobile} className="cursor-pointer">
                Về danh sách
              </Button>
            </div>
          </div>
        ) : lookupResult === 'missing' ? (
          <div className="flex flex-1 flex-col items-center justify-center p-6 text-center space-y-3">
            <UserCheck className="h-10 w-10 text-muted-foreground" />
            <p className="text-sm font-semibold text-foreground">Không tìm thấy đoạn chat này</p>
            <p className="text-xs text-muted-foreground max-w-sm">
              Ca tư vấn có thể đã bị xóa hoặc bạn không có quyền xem đoạn chat này.
            </p>
            <Button type="button" size="sm" variant="outline" onClick={closeThreadMobile} className="cursor-pointer">
              Về danh sách
            </Button>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center p-6 text-center space-y-3">
            <UserCheck className="h-10 w-10 text-primary/70" />
            <p className="text-sm font-medium text-foreground">
              Chọn một ca bên trái để bắt đầu chat với chuyên gia.
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => void openAskDialog()} className="cursor-pointer">
              Hỏi chuyên gia
            </Button>
          </div>
        )}
      </section>

      {/* DIALOG HỎI CHUYÊN GIA: Chọn ca khám đã có hoặc khám ảnh mới */}
      <Dialog open={askOpen} onOpenChange={setAskOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85dvh] flex flex-col">
          <DialogHeader className="text-left pr-8">
            <DialogTitle className="text-base font-bold">Hỏi chuyên gia Lavitree</DialogTitle>
            <DialogDescription className="text-xs">
              Chọn một ca khám lá đã có để mở chat, hoặc chụp ảnh lá mới để gửi chuyên gia.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-3 py-1">
            <Button asChild variant="outline" className="w-full justify-start gap-2 h-10 text-xs">
              <Link to="/" onClick={() => setAskOpen(false)}>
                <Camera className="h-4 w-4 text-primary" />
                <span>Chụp / tải ảnh lá mới để hỏi chuyên gia</span>
              </Link>
            </Button>

            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-muted-foreground">Hoặc chọn ca khám gần đây:</p>
              {historyLoading ? (
                <div className="py-6 flex justify-center">
                  <Loader2 className="h-5 w-5 animate-spin text-primary" />
                </div>
              ) : historyItems.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  Bạn chưa có ca khám lá nào. Hãy chụp ảnh lá mới để bắt đầu.
                </p>
              ) : (
                <ul className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                  {historyItems.map((h) => {
                    const selected = pickedId === h.id;
                    return (
                      <li key={h.id}>
                        <button
                          type="button"
                          onClick={() => setPickedId(h.id)}
                          className={cn(
                            'flex w-full items-center gap-2.5 rounded-xl border p-2 text-left text-xs transition-colors cursor-pointer',
                            selected
                              ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                              : 'border-border hover:bg-muted/50'
                          )}
                        >
                          <img
                            src={h.original_image_url}
                            alt={h.disease_name}
                            className="h-11 w-11 shrink-0 rounded-lg border border-border object-cover"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-foreground truncate">{h.disease_name}</p>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {h.plant_name} · {formatDate(h.created_at, false)}
                              {h.requires_expert ? ' · Đã có chat' : ''}
                            </p>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {pickedId && !historyItems.find((h) => h.id === pickedId)?.requires_expert && (
              <div className="space-y-1.5">
                <label htmlFor="ask-expert-notes" className="text-xs font-medium text-foreground block">
                  Ghi chú gửi chuyên gia (không bắt buộc):
                </label>
                <Textarea
                  id="ask-expert-notes"
                  rows={2}
                  maxLength={500}
                  value={farmerNotes}
                  onChange={(e) => setFarmerNotes(e.target.value)}
                  placeholder="Ví dụ: Vườn đang ra hoa, có nên phun thuốc này không?"
                  className="text-xs"
                />
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button type="button" variant="outline" size="sm" onClick={() => setAskOpen(false)}>
              Đóng
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!pickedId || submittingAsk}
              onClick={() => void submitAskExisting()}
              className="cursor-pointer"
            >
              {submittingAsk && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {historyItems.find((h) => h.id === pickedId)?.requires_expert ? 'Mở đoạn chat' : 'Gửi chuyên gia'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ConsultationsPage;
