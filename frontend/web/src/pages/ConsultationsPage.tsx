import React, { useCallback, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Camera, Loader2, MessageSquarePlus, Search, UserCheck } from 'lucide-react';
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
import CaseIndex from '@/features/expert/CaseIndex';
import { searchChat } from '@/features/expert/chatSearch';
import { jumpTo, messageDomId } from '@/features/expert/MessageBubble';
import { formatThreadTime } from '@/features/expert/thread';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { resultTitle } from '@/features/diagnose/confidence';
import ExpertChat from '@/features/expert/ExpertChat';
import { fetchThreadByCase } from '@/features/expert/threadApi';
import { useTimeline } from '@/features/expert/useTimeline';
import { THREADS_CHANGED_EVENT } from '@/features/expert/useUnreadThreads';

interface HistoryPickerItem {
  id: string;
  created_at: string;
  plant_name: string;
  disease_name: string;
  original_image_url: string;
  requires_expert: boolean;
  is_uncertain?: boolean;
  class_code?: string | null;
}

/**
 * Chat với chuyên gia: MỘT đoạn chat duy nhất. Mỗi lần hỏi là một thẻ ca trong đoạn chat (ảnh lá, câu hỏi, bối cảnh),
 * kết luận của chuyên gia cũng là một thẻ; nhắn tin thì trả lời thẳng vào thẻ hoặc vào từng tin.
 * ?thread=<mã> (đường dẫn cũ từ thông báo) mở đoạn chat và nhảy tới đúng thẻ.
 */
export const ConsultationsPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const threadParam = searchParams.get('thread');
  const chat = useTimeline(null);
  const cases = chat.data?.cases ?? [];

  const [jump, setJump] = useState<{ id: string; key: number } | null>(null);
  const [activeCase, setActiveCase] = useState<string | null>(null);
  // UAT 21/12: chỉ một đoạn chat; nút "Tìm" mở khung bên phải (như tìm trong Messenger) có danh sách lần gửi và ô tìm chữ
  const [panelOpen, setPanelOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const hits = searchChat(cases, chat.data?.messages ?? [], keyword);
  const focus = jump ?? (threadParam ? { id: threadParam, key: 0 } : null);
  const goTo = useCallback((id: string) => {
    setPanelOpen(false);
    setJump((prev) => ({ id, key: (prev?.key ?? 0) + 1 }));
  }, []);

  const [askOpen, setAskOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyItems, setHistoryItems] = useState<HistoryPickerItem[]>([]);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [farmerNotes, setFarmerNotes] = useState('');
  const [submittingAsk, setSubmittingAsk] = useState(false);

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
    const asked = historyItems.find((h) => h.id === pickedId)?.requires_expert;
    setSubmittingAsk(true);
    try {
      if (!asked) {
        await apiClient.post(`/diagnose/${encodeURIComponent(pickedId)}/request-expert`, {
          farmer_notes: farmerNotes.trim() || null,
        });
        toast.success('Đã gửi ca tới chuyên gia Lavitree.');
      }
      const thread = await fetchThreadByCase({ diagnosisId: pickedId });
      await chat.pull();
      setAskOpen(false);
      goTo(thread.id);
      window.dispatchEvent(new Event(THREADS_CHANGED_EVENT));
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSubmittingAsk(false);
    }
  };

  const askButton = (
    <Button type="button" size="sm" onClick={() => void openAskDialog()} className="h-9 shrink-0 gap-1.5">
      <MessageSquarePlus className="h-4 w-4" />
      Hỏi chuyên gia
    </Button>
  );

  return (
    <div className="mx-auto flex h-full min-h-0 w-full min-w-0 max-w-7xl overflow-hidden bg-card/60 md:border-x md:border-border">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/20">
        <header className="flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2.5 sm:px-4">
          <div className="min-w-0 flex-1 basis-52">
            <h1 className="text-base font-bold text-foreground sm:text-lg">Chat với chuyên gia</h1>
            <p className="text-xs text-muted-foreground">
              Trả lời khi rảnh, có thể mất vài ngày. Cần gấp thì hỏi Lavi hoặc cán bộ khuyến nông xã.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {cases.length > 0 && (
              <Button type="button" size="sm" variant="outline" onClick={() => setPanelOpen(true)} className="h-9 gap-1.5" aria-label="Tìm trong đoạn chat và xem các lần gửi chuyên gia">
                <Search className="h-4 w-4" /> <span className="hidden sm:inline">Tìm trong chat</span>
              </Button>
            )}
            {askButton}
          </div>
        </header>

        {chat.data && cases.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <UserCheck className="h-10 w-10 text-primary" aria-hidden="true" />
            <p className="font-semibold text-foreground">Bạn chưa hỏi chuyên gia lần nào</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Gửi một ca khám lá, hoặc bấm "Hỏi chuyên gia" dưới câu trả lời của Lavi. Mọi lần hỏi đều hiện ở đây.
            </p>
            {askButton}
          </div>
        ) : (
          <ExpertChat chat={chat} draftKey="me" focus={focus} onActiveCase={setActiveCase} />
        )}
      </div>

      <Sheet open={panelOpen} onOpenChange={setPanelOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-3 sm:max-w-sm">
          <SheetHeader className="text-left">
            <SheetTitle className="text-base font-bold">Tìm trong đoạn chat</SheetTitle>
            <SheetDescription className="text-xs">Gõ tên bệnh hoặc chữ trong tin nhắn. Bấm kết quả để tới đúng chỗ.</SheetDescription>
          </SheetHeader>
          <div className="relative shrink-0">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="VD: mốc sương, phun thuốc"
              aria-label="Từ cần tìm"
              className="h-10 pl-8 text-sm"
              maxLength={80}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {keyword.trim().length >= 2 ? (
              hits.length === 0 ? (
                <p className="p-4 text-center text-sm text-muted-foreground">Không thấy "{keyword.trim()}".</p>
              ) : (
                <ul className="space-y-1">
                  {hits.map((h) => (
                    <li key={`${h.kind}-${h.id}`}>
                      <button
                        type="button"
                        onClick={() => {
                          if (h.kind === 'case') goTo(h.id);
                          else {
                            setPanelOpen(false);
                            window.setTimeout(() => jumpTo(messageDomId(Number(h.id))), 250);
                          }
                        }}
                        className="w-full rounded-xl p-2 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="font-semibold text-foreground">{h.kind === 'case' ? 'Lần gửi chuyên gia' : h.title}</span>
                          {formatThreadTime(h.at)}
                        </span>
                        <span className="mt-0.5 block text-sm leading-snug text-foreground [overflow-wrap:anywhere]">{h.snippet}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <>
                <p className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Các lần gửi chuyên gia ({cases.length})
                </p>
                <CaseIndex cases={cases} role="FARMER" activeId={activeCase} onPick={goTo} />
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>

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
                            <p className="font-semibold text-foreground truncate">{resultTitle(h.disease_name, Boolean(h.is_uncertain), h.class_code)}</p>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {h.plant_name} · {formatDate(h.created_at, false)}
                              {h.requires_expert ? ' · Đã hỏi' : ''}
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
              {historyItems.find((h) => h.id === pickedId)?.requires_expert ? 'Xem ca này' : 'Gửi chuyên gia'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ConsultationsPage;
