import React, { useEffect, useRef, useState } from 'react';
import { CheckCheck, ImagePlus, Loader2, MessagesSquare, Send, UserCheck, X } from 'lucide-react';
import { toast } from 'sonner';
import { getErrorMessage } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { canHandleCases, type UserRole } from '@/lib/roles';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { MessageBubble, QuoteStrip } from './MessageBubble';
import { plainText } from './plainText';
import { TakeoverDialog } from './TakeoverDialog';
import { ThreadStatusBadge } from './ThreadStatusBadge';
import {
  assignmentView,
  formatExpertSenderName,
  quoteText,
  type ThreadMessage,
  type ThreadPage,
  type ThreadStatus,
} from './thread';
import { assignedElsewhereName, claimThread, releaseThread, type ThreadCase } from './threadApi';
import { useExpertThread } from './useExpertThread';
import { THREADS_CHANGED_EVENT } from './useUnreadThreads';

const MAX_LENGTH = 2000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** TASK-74 (Mục 3): Lưu nháp đang gõ theo tài khoản và từng ca: đổi tài khoản trên cùng máy không thấy nháp của người trước. */
const threadDraftCache = new Map<string, string>();

function threadDraftKey(userId: string | undefined, target: ThreadCase): string {
  const caseKey = 'diagnosisId' in target ? `d:${target.diagnosisId}` : `a:${target.approvalId}`;
  return `${userId ?? ''}|${caseKey}`;
}

interface Props {
  target: ThreadCase;
  /** Mở từ danh sách: cuộn tới khung này khi tải xong */
  scrollOnLoad?: boolean;
  /** Phiếu chat đã có quyết định đầu tiên: chuyên gia được chốt lại ngay trong khung này */
  allowConclusion?: boolean;
  /** TASK-74 (Mục 7): Báo cho component cha biết chuyên gia đã nhắn trong ca hay chưa, và mình có được xử lý ca không */
  onStatusChange?: (info: { status: ThreadStatus; hasExpertReply: boolean; canAct: boolean }) => void;
  className?: string;
}

/** Nông dân luôn nhắn được; chuyên gia phải đang giữ ca; quản trị viên chỉ xem. */
const actsOn = (page: ThreadPage, user: { id?: string; role?: UserRole } | null) =>
  page.my_role !== 'EXPERT' ||
  (canHandleCases(user?.role) && assignmentView(page.assigned_expert_id, page.assigned_expert_name, user?.id).state === 'mine');

/** TASK-71: khung nhắn tin giữa nông dân và chuyên gia trên một ca. Dùng chung cho cả hai bên. */
export const ExpertThreadPanel: React.FC<Props> = ({
  target,
  scrollOnLoad,
  allowConclusion,
  onStatusChange,
  className,
}) => {
  const root = useRef<HTMLElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [visible, setVisible] = useState(false);
  const { user } = useAuth();
  const draftKey = threadDraftKey(user?.id, target);
  const { page, error, loadingOlder, reload, loadOlder, send } = useExpertThread(target, visible);
  const [text, setText] = useState(() => threadDraftCache.get(draftKey) ?? '');
  const [image, setImage] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [sending, setSending] = useState<'message' | 'conclusion' | null>(null);
  const [replyTo, setReplyTo] = useState<ThreadMessage | null>(null);
  const inFlight = useRef(false);
  // Giữ mã cho tới khi gửi được: bấm lại sau lỗi mạng không tạo tin thứ hai
  const clientId = useRef<string | null>(null);

  useEffect(() => {
    setText(threadDraftCache.get(draftKey) ?? '');
    setReplyTo(null);
  }, [draftKey]);

  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => setVisible(entries[entries.length - 1].isIntersecting), {
      threshold: 0.25,
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const loaded = Boolean(page);
  useEffect(() => {
    if (loaded && scrollOnLoad) root.current?.scrollIntoView({ block: 'center' });
  }, [loaded, scrollOnLoad]);

  useEffect(() => {
    if (!page || !onStatusChange) return;
    const hasExpertReply =
      page.status === 'DISCUSSING' ||
      page.messages.some((m) => m.sender_role === 'EXPERT' && m.kind !== 'REOPENED');
    onStatusChange({ status: page.status, hasExpertReply, canAct: actsOn(page, user) });
  }, [page, onStatusChange, user]);

  // Tin mới ở cuối thì cuộn xuống; tải tin cũ thì giữ nguyên chỗ đang đọc
  const lastId = page?.messages[page.messages.length - 1]?.id;
  const scrollToEnd = () => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  };
  useEffect(scrollToEnd, [lastId]);

  useEffect(() => {
    if (!image) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(image);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  const pickImage = (file?: File) => {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > MAX_IMAGE_BYTES) {
      toast.error('Chọn ảnh JPG, PNG hoặc WEBP dưới 10MB.');
      return;
    }
    clientId.current = null;
    setImage(file);
  };

  // "Nhận ca": ai đang xử lý, và hộp hỏi lại khi muốn nhận ca người khác đang giữ
  const [claiming, setClaiming] = useState(false);
  const [takeover, setTakeover] = useState<{ name: string; retry: boolean | null } | null>(null);

  const claim = async (force: boolean) => {
    if (!page) return false;
    setClaiming(true);
    try {
      await claimThread(page.id, force);
      await reload();
      window.dispatchEvent(new Event(THREADS_CHANGED_EVENT));
      return true;
    } catch (err) {
      const other = assignedElsewhereName(err);
      if (other) setTakeover({ name: other, retry: null });
      else toast.error(getErrorMessage(err));
      return false;
    } finally {
      setClaiming(false);
    }
  };

  const release = async () => {
    if (!page) return;
    setClaiming(true);
    try {
      await releaseThread(page.id);
      await reload();
      window.dispatchEvent(new Event(THREADS_CHANGED_EVENT));
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setClaiming(false);
    }
  };

  const submit = async (conclude: boolean) => {
    // "Kết thúc ca" không bắt gõ thêm: ô trống thì gửi câu chốt ngắn (UAT 21/12)
    const body = text.trim() || (conclude ? 'Chuyên gia đã kết thúc ca này. Bác cần hỏi thêm cứ nhắn nhé.' : '');
    if (inFlight.current || (!body && !image)) return;
    inFlight.current = true;
    setSending(conclude ? 'conclusion' : 'message');
    clientId.current ??= crypto.randomUUID?.() ?? `m-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    try {
      await send(body, clientId.current, image, conclude, replyTo?.id ?? null);
      clientId.current = null;
      threadDraftCache.delete(draftKey);
      setText('');
      setImage(null);
      setReplyTo(null);
    } catch (err) {
      const other = assignedElsewhereName(err);
      // Người khác đang giữ ca: hỏi có nhận lại không, rồi gửi tiếp tin đang soạn
      if (other) setTakeover({ name: other, retry: conclude });
      else toast.error(getErrorMessage(err));
    } finally {
      inFlight.current = false;
      setSending(null);
    }
  };

  const confirmTakeover = async () => {
    const retry = takeover?.retry ?? null;
    setTakeover(null);
    if ((await claim(true)) && retry !== null) await submit(retry);
  };

  const expert = page?.my_role === 'EXPERT';
  const holder = page && expert ? assignmentView(page.assigned_expert_id, page.assigned_expert_name, user?.id) : null;
  const canAct = page ? actsOn(page, user) : false;
  return (
    <section
      ref={root}
      data-testid="expert-thread"
      aria-label="Chat với chuyên gia"
      className={cn(
        'min-w-0 rounded-xl border border-border bg-muted/30',
        className
      )}
    >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <MessagesSquare className="h-4 w-4 text-primary" aria-hidden="true" />
          {expert ? 'Trao đổi với nông dân' : 'Chat với chuyên gia'}
        </h4>
        <span className="flex flex-wrap items-center gap-1.5">
          {expert && page && page.status !== 'CLOSED' && (() => {
            const a = assignmentView(page.assigned_expert_id, page.assigned_expert_name, user?.id);
            return (
              <>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    a.state === 'none' && 'bg-status-confusion-bg text-status-confusion',
                    a.state === 'mine' && 'bg-primary/10 text-primary',
                    a.state === 'other' && 'bg-muted text-muted-foreground'
                  )}
                >
                  {a.label}
                </span>
                {a.state === 'mine' && canHandleCases(user?.role) && (
                  <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-[11px]" disabled={claiming} onClick={() => void release()}>
                    Trả ca
                  </Button>
                )}
              </>
            );
          })()}
          {page && <ThreadStatusBadge status={page.status} role={page.my_role} />}
        </span>
      </header>

      <TakeoverDialog
        holder={takeover?.name ?? null}
        busy={claiming}
        confirmLabel={takeover?.retry != null ? 'Nhận lại ca và gửi' : 'Nhận lại ca'}
        onCancel={() => setTakeover(null)}
        onConfirm={() => void confirmTakeover()}
      />

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs text-foreground">
          <span role="alert">{error}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void reload()}>
            Thử lại
          </Button>
        </div>
      ) : !page ? (
        <div className="flex justify-center p-5 text-muted-foreground" role="status" aria-label="Đang tải">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : (
        <>
          <ol
            ref={list}
            aria-live="polite"
            className="max-h-80 w-full min-w-0 space-y-2 overflow-y-auto overflow-x-hidden p-3"
          >
            {page.has_more && (
              <li className="text-center">
                <button
                  type="button"
                  disabled={loadingOlder}
                  onClick={() => loadOlder().catch((err) => toast.error(getErrorMessage(err)))}
                  className="text-[11px] font-semibold text-primary hover:underline"
                >
                  {loadingOlder ? 'Đang tải' : 'Xem tin cũ hơn'}
                </button>
              </li>
            )}
            {page.messages.length === 0 && (
              <li className="py-2 text-center text-xs text-muted-foreground">
                {expert
                  ? 'Chưa có tin nhắn. Cần hỏi thêm gì thì nhắn cho nông dân ở đây.'
                  : 'Chuyên gia chưa trả lời. Có gì cần nói thêm thì bạn nhắn ở đây.'}
              </li>
            )}
            {page.messages.map((m) => (
              <MessageBubble
                key={m.id}
                message={m}
                myRole={page.my_role}
                quoted={m.reply_to_id ? [...page.messages, ...(page.quoted ?? [])].find((q) => q.id === m.reply_to_id) : null}
                onReply={
                  canAct
                    ? () => {
                        clientId.current = null;
                        setReplyTo(m);
                      }
                    : undefined
                }
                onImageLoad={m.id === lastId ? scrollToEnd : undefined}
              />
            ))}
          </ol>

          {!canAct && !canHandleCases(user?.role) && (
            <p className="border-t border-border p-3 text-xs text-muted-foreground">Bạn đang xem. Chuyên gia là người trả lời nông dân.</p>
          )}
          {!canAct && canHandleCases(user?.role) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border p-3 text-xs text-muted-foreground">
              <span>{holder?.state === 'other' ? holder.label : 'Nhận ca để nhắn và kết luận.'}</span>
              <Button
                type="button"
                size="sm"
                className="h-9 gap-1.5"
                variant={holder?.state === 'other' ? 'outline' : 'default'}
                disabled={claiming}
                onClick={() =>
                  holder?.state === 'other'
                    ? setTakeover({ name: page.assigned_expert_name || 'Chuyên gia khác', retry: null })
                    : void claim(false)
                }
              >
                {claiming ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <UserCheck className="h-4 w-4" aria-hidden="true" />}
                {holder?.state === 'other' ? 'Nhận lại ca' : 'Nhận ca'}
              </Button>
            </div>
          )}
          {canAct && <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit(false);
            }}
            className="w-full min-w-0 space-y-2 border-t border-border p-3"
          >
            {!expert && page.status === 'CLOSED' && (
              <p className="text-[11px] text-muted-foreground">Ca này đã chốt. Nhắn thêm thì ca được mở lại.</p>
            )}
            {replyTo && (
              <div className="flex items-center gap-1">
                <QuoteStrip
                  className="flex-1"
                  who={`Trả lời ${formatExpertSenderName(replyTo.sender_role, replyTo.sender_name, page.my_role)}`}
                  text={plainText(quoteText(replyTo))}
                  imageUrl={replyTo.image_url}
                />
                <Button type="button" size="icon" variant="ghost" aria-label="Bỏ trích dẫn" onClick={() => setReplyTo(null)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            )}
            {preview && (
              <div className="relative w-fit">
                <img src={preview} alt="Ảnh sắp gửi" className="h-20 rounded-lg border border-border object-cover" />
                <button
                  type="button"
                  aria-label="Bỏ ảnh"
                  onClick={() => setImage(null)}
                  className="absolute -right-2 -top-2 rounded-full border border-border bg-card p-1 text-foreground shadow-sm"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            <Textarea
              rows={2}
              maxLength={MAX_LENGTH}
              value={text}
              onChange={(e) => {
                clientId.current = null;
                const val = e.target.value;
                if (val) {
                  threadDraftCache.set(draftKey, val);
                } else {
                  threadDraftCache.delete(draftKey);
                }
                setText(val);
              }}
              aria-label="Nội dung tin nhắn"
              placeholder={expert ? 'Nhắn cho nông dân' : 'Nhắn cho chuyên gia'}
              className="min-h-[3.25rem] min-w-0 w-full text-sm"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                ref={fileInput}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                aria-label="Chọn ảnh gửi kèm"
                onChange={(e) => {
                  pickImage(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <Button type="button" size="sm" variant="outline" disabled={sending !== null} onClick={() => fileInput.current?.click()}>
                <ImagePlus className="mr-1.5 h-4 w-4" /> Thêm ảnh
              </Button>
              <div className="flex flex-wrap items-center gap-2">
                {expert && allowConclusion && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={sending !== null || Boolean(image)}
                    onClick={() => void submit(true)}
                    title="Chốt ca. Có gõ chữ thì chữ đó thành kết luận; để trống thì gửi câu chốt ngắn."
                  >
                    <CheckCheck className="mr-1.5 h-4 w-4" /> {sending === 'conclusion' ? 'Đang chốt' : 'Kết thúc ca'}
                  </Button>
                )}
                <Button type="submit" size="sm" disabled={sending !== null || (!text.trim() && !image)}>
                  {sending === 'message' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
                  {sending === 'message' ? 'Đang gửi' : 'Gửi'}
                </Button>
              </div>
            </div>
          </form>}
        </>
      )}
    </section>
  );
};

export default ExpertThreadPanel;
