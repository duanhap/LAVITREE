import React, { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ImagePlus, Loader2, Send, UserCheck, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { canHandleCases } from '@/lib/roles';
import { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import CaseCard from './CaseCard';
import { caseDomId, jumpTo, MessageBubble, QuoteStrip } from './MessageBubble';
import { MedicinePicker } from './MedicinePicker';
import { plainText } from './plainText';
import { TakeoverDialog } from './TakeoverDialog';
import {
  assignmentView,
  buildTimeline,
  caseTitle,
  defaultCase,
  formatExpertSenderName,
  quoteText,
  type ThreadMessage,
  type TimelineCase,
} from './thread';
import { assignedElsewhereName, claimThread, openGeneralThread, releaseThread } from './threadApi';
import { THREADS_CHANGED_EVENT } from './useUnreadThreads';
import type { Timeline } from './useTimeline';

const MAX_LENGTH = 2000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/**
 * Nháp theo tài khoản và TỪNG CA: đổi ca là đổi nháp, nên chữ gõ cho ca này không bao giờ gửi nhầm sang ca khác;
 * đổi tài khoản trên cùng máy cũng không thấy nháp của người trước.
 */
interface Draft {
  text: string;
  image: File | null;
  quote: ThreadMessage | null;
  /** Giữ mã cho tới khi gửi được: bấm lại sau lỗi mạng không tạo tin thứ hai */
  clientId: string | null;
}
const EMPTY: Draft = { text: '', image: null, quote: null, clientId: null };
const drafts = new Map<string, Draft>();
/** Ca đang nói dở của từng đoạn chat, để quay lại trang vẫn đúng ca */
const lastCase = new Map<string, string>();
/** Khóa "đang nhắn chung": người dùng bấm X bỏ chọn ca, hoặc chưa có ca "Hỏi chung" nào */
const GENERAL = 'general';

interface Props {
  chat: Timeline;
  /** Khóa nháp: 'me' hoặc mã nông dân */
  draftKey: string;
  /** Nhảy tới một ca; đổi `key` để nhảy lại cùng ca */
  focus?: { id: string; key: string | number } | null;
  onActiveCase?: (id: string | null) => void;
  /** Chuyên gia bấm kết luận hoặc duyệt một ca */
  onConclude?: (item: TimelineCase) => void;
}

/** Một đoạn chat duy nhất giữa một nông dân và chuyên gia: thẻ ca, kết luận và tin nhắn của mọi ca. */
export const ExpertChat: React.FC<Props> = ({ chat, draftKey, focus, onActiveCase, onConclude }) => {
  const { user } = useAuth();
  const { data, error, loadingOlder, loadOlder } = chat;
  const list = useRef<HTMLOListElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const storeKey = `${user?.id ?? ''}|${draftKey}`;
  const [preview, setPreview] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [picked, setPicked] = useState<string | null>(() => lastCase.get(storeKey) ?? null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [takeover, setTakeover] = useState<{ name: string; item: TimelineCase; resend: boolean } | null>(null);
  const inFlight = useRef(false);

  const cases = useMemo(() => data?.cases ?? [], [data]);
  const byCase = useMemo(() => new Map(cases.map((c) => [c.id, c])), [cases]);
  const byMessage = useMemo(
    () => new Map([...(data?.quoted ?? []), ...(data?.messages ?? [])].map((m) => [m.id, m])),
    [data]
  );
  const rows = useMemo(() => (data ? buildTimeline(data.cases, data.messages, data.has_more) : []), [data]);
  const expert = data?.my_role === 'EXPERT';
  const viewOnly = expert && !canHandleCases(user?.role);
  // Ca "Hỏi chung" mới nhất, đóng hay mở: trả lời là xong, nhắn tiếp vẫn vào ca đó
  const openGeneral =
    [...cases].filter((c) => c.kind === 'general').sort((a, b) => Date.parse(b.last_activity_at) - Date.parse(a.last_activity_at))[0] ?? null;
  // null = nhắn chung, ca "Hỏi chung" chưa có thì tạo khi gửi tin đầu (UAT 21/12)
  // Nông dân nhắn chung; chỉ khi bấm "Hỏi tiếp" (ở nơi phát sinh hoặc trên thẻ ca) thì MỘT tin kế tiếp gắn ca đó,
  // gửi xong tự về nhắn chung để không mở lại ca mãi (UAT 21/12)
  const target: TimelineCase | null = !expert
    ? (picked && picked !== GENERAL && byCase.get(picked)) || openGeneral
    : picked === GENERAL
      ? openGeneral
      : (picked && byCase.get(picked)) || defaultCase(cases);
  const targetId = target?.id ?? null;
  const targetKey = targetId ?? GENERAL;
  const onCase = Boolean(target && target.kind !== 'general');

  useEffect(() => onActiveCase?.(targetId), [targetId, onActiveCase]);

  const draftKeyOf = (caseId: string) => `${storeKey}|${caseId}`;
  const { text, image, quote } = drafts.get(draftKeyOf(targetKey)) || EMPTY;
  const pick = (caseId: string) => {
    lastCase.set(storeKey, caseId);
    setPicked(caseId);
  };
  /** Sửa nháp của một ca và giữ luôn ca đó: có tin mới ở ca khác cũng không tự đổi người nhận. */
  const edit = (caseId: string, change: Partial<Draft>) => {
    const next = { ...(drafts.get(draftKeyOf(caseId)) ?? EMPTY), ...change, clientId: null };
    if (next.text || next.image || next.quote) drafts.set(draftKeyOf(caseId), next);
    else drafts.delete(draftKeyOf(caseId));
    pick(caseId);
    redraw();
  };

  // Mở đoạn chat là đã thấy mọi tin trong đó (đoạn chat gộp hiện tin của mọi ca).
  // Chuyên gia không xóa dấu "tin mới" của ca người khác đang giữ. UAT 21/12: trước chỉ đọc ca đang chọn nên chấm đỏ không tắt.
  const { markRead } = chat;
  useEffect(() => {
    if (!data) return;
    const mine = (c: TimelineCase) => assignmentView(c.assigned_expert_id, c.assigned_expert_name, user?.id).state !== 'other';
    void markRead(data.cases.filter((c) => c.unread > 0 && (!expert || mine(c))).map((c) => c.id));
  }, [data, expert, user?.id, markRead]);

  useEffect(() => {
    if (!image) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(image);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  // Có dòng mới ở cuối thì cuộn xuống; tải tin cũ hơn thì giữ nguyên chỗ đang đọc
  const lastKey = rows[rows.length - 1]?.key;
  const firstKey = rows[0]?.key;
  const seen = useRef<{ last?: string; first?: string; height: number }>({ height: 0 });
  const focusing = useRef(Boolean(focus));
  const toEnd = () => {
    if (list.current && !focusing.current) list.current.scrollTop = list.current.scrollHeight;
  };
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !lastKey) return;
    if (lastKey !== seen.current.last) toEnd();
    else if (firstKey !== seen.current.first) el.scrollTop += el.scrollHeight - seen.current.height;
    seen.current = { last: lastKey, first: firstKey, height: el.scrollHeight };
  }, [lastKey, firstKey]);

  // Nhảy tới ca được chọn; thẻ nằm ở phần cũ hơn thì tải thêm rồi nhảy
  const focusId = focus?.id ?? null;
  const focusKey = focus ? `${focus.id}|${focus.key}` : null;
  const focusDone = useRef<string | null>(null);
  const focusMissed = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId || !data || focusDone.current === focusKey || loadingOlder) return;
    focusing.current = true;
    if (byCase.get(focusId)?.kind === 'general') {
      // Ca "Hỏi chung" không có thẻ: chọn làm ca của ô nhập và xuống cuối đoạn chat
      focusDone.current = focusKey;
      lastCase.set(storeKey, GENERAL);
      setPicked(GENERAL);
      focusing.current = false;
      toEnd();
    } else if (document.getElementById(caseDomId(focusId))) {
      focusDone.current = focusKey;
      lastCase.set(storeKey, focusId);
      setPicked(focusId);
      jumpTo(caseDomId(focusId));
      window.setTimeout(() => (focusing.current = false), 800);
    } else if (byCase.has(focusId) && data.has_more) {
      loadOlder().catch((err) => {
        focusDone.current = focusKey;
        focusing.current = false;
        toast.error(getErrorMessage(err));
      });
    } else {
      // Ca đã bị xóa hoặc vừa gửi, chưa có trong lượt tải này: mở ở cuối đoạn chat
      focusing.current = false;
      if (focusMissed.current !== focusKey) toEnd();
      focusMissed.current = focusKey;
    }
  }, [focusId, focusKey, data, byCase, loadingOlder, loadOlder, storeKey]);

  const reply = (caseId: string, message: ThreadMessage | null) => {
    // Chữ đang gõ dở ở ô nhập đi theo sang ca vừa chọn, không phải gõ lại
    const typed = drafts.get(draftKeyOf(targetKey));
    if (typed && targetKey !== caseId && !drafts.get(draftKeyOf(caseId))?.text) {
      drafts.delete(draftKeyOf(targetKey));
      edit(caseId, { text: typed.text, image: typed.image, quote: message });
    } else {
      edit(caseId, { quote: message });
    }
    window.setTimeout(() => input.current?.focus(), 50);
  };

  /** Bấm X: bỏ ca đang chọn, quay về nhắn chung; chữ đang gõ đi theo. */
  const leaveCase = () => {
    const typed = drafts.get(draftKeyOf(targetKey));
    drafts.delete(draftKeyOf(targetKey));
    const key = openGeneral?.id ?? GENERAL;
    if (typed && (typed.text || typed.image)) drafts.set(draftKeyOf(key), { ...typed, quote: null, clientId: null });
    pick(GENERAL);
    redraw();
    window.setTimeout(() => input.current?.focus(), 50);
  };

  const pickImage = (file?: File) => {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > MAX_IMAGE_BYTES) {
      toast.error('Chọn ảnh JPG, PNG hoặc WEBP dưới 10MB.');
      return;
    }
    edit(targetKey, { image: file });
  };

  const submit = async (to: TimelineCase | null = target) => {
    const key = draftKeyOf(to?.id ?? GENERAL);
    const draft = drafts.get(key);
    const body = draft?.text.trim() ?? '';
    if (inFlight.current || !draft || (!body && !draft.image)) return;
    inFlight.current = true;
    setSending(true);
    pick(to && to.kind !== 'general' ? to.id : GENERAL);
    draft.clientId ??= crypto.randomUUID?.() ?? `m-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    try {
      focusing.current = false;
      const id = to?.id ?? (await openGeneralThread(draftKey === 'me' ? null : draftKey)).id;
      await chat.send(id, body, draft.clientId, draft.image, draft.quote?.id ?? null);
      // Gõ thêm hoặc chuyển sang ca khác trong lúc gửi thì giữ nguyên phần mới
      if (drafts.get(key) === draft) drafts.delete(key);
      if (!expert && to && to.kind !== 'general') pick(GENERAL);
    } catch (err) {
      const name = assignedElsewhereName(err);
      if (name) setTakeover({ name, item: to, resend: true });
      else toast.error(getErrorMessage(err));
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  const claim = async (item: TimelineCase, force: boolean) => {
    setClaiming(item.id);
    try {
      await claimThread(item.id, force);
      await chat.pull();
      window.dispatchEvent(new Event(THREADS_CHANGED_EVENT));
      pick(item.id);
      window.setTimeout(() => input.current?.focus(), 50);
      return true;
    } catch (err) {
      const name = assignedElsewhereName(err);
      if (name) setTakeover({ name, item, resend: false });
      else toast.error(getErrorMessage(err));
      return false;
    } finally {
      setClaiming(null);
    }
  };

  const release = async (item: TimelineCase) => {
    setClaiming(item.id);
    try {
      await releaseThread(item.id);
      await chat.pull();
      window.dispatchEvent(new Event(THREADS_CHANGED_EVENT));
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setClaiming(null);
    }
  };

  /** Câu hỏi chung đã trả lời xong: chốt để ca không nằm mãi ở "Cần xử lý". Nông dân nhắn tiếp thì mở ca chung mới. */


  const confirmTakeover = async () => {
    const pending = takeover;
    setTakeover(null);
    if (!pending || !(await claim(pending.item, true))) return;
    if (pending.resend) await submit(pending.item);
    else handle(pending.item);
  };

  /** Vừa nhận ca: mở ngay hộp xử lý với ca đã là của mình (ca "Hỏi chung" thì chỉ cần gõ trả lời). */
  const handle = (c: TimelineCase) => {
    if (c.kind !== 'general' && user) onConclude?.({ ...c, assigned_expert_id: user.id, assigned_expert_name: user.fullName ?? null });
  };

  /** "Nhận ca": khóa ca cho mình rồi mở ngay hộp xử lý. */
  const takeAndHandle = async (c: TimelineCase) => {
    if (await claim(c, false)) handle(c);
  };

  const expertActions = (c: TimelineCase) => {
    const who = assignmentView(c.assigned_expert_id, c.assigned_expert_name, user?.id);
    if (c.status === 'CLOSED') {
      return onConclude ? (
        <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => onConclude(c)}>
          Xem kết luận
        </Button>
      ) : null;
    }
    if (viewOnly) {
      return (
        <>
          <span className="text-xs text-muted-foreground">{who.label}</span>
          {onConclude && c.kind !== 'general' && (
            <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => onConclude(c)}>
              Xem ca
            </Button>
          )}
        </>
      );
    }
    if (who.state === 'other') {
      return (
        <>
          <span className="text-xs text-muted-foreground">{who.label}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9"
            disabled={claiming === c.id}
            onClick={() => setTakeover({ name: c.assigned_expert_name || 'Chuyên gia khác', item: c, resend: false })}
          >
            Nhận lại ca
          </Button>
        </>
      );
    }
    if (who.state === 'none') {
      return (
        <Button type="button" size="sm" className="h-9 gap-1.5" disabled={claiming === c.id} onClick={() => void takeAndHandle(c)}>
          {claiming === c.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
          Nhận ca
        </Button>
      );
    }
    return (
      <>
        <Button type="button" size="sm" variant="ghost" className="h-9" disabled={claiming === c.id} onClick={() => void release(c)}>
          Trả ca
        </Button>
        {onConclude && c.kind !== 'general' && (
          <Button type="button" size="sm" className="h-9" onClick={() => onConclude(c)}>
            {c.approval_status === 'PENDING' ? 'Duyệt câu trả lời' : 'Xử lý'}
          </Button>
        )}
      </>
    );
  };

  if (error && !data) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm">
        <p role="alert">{error}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void chat.reload()}>
          Thử lại
        </Button>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex flex-1 items-center justify-center text-muted-foreground" role="status" aria-label="Đang tải">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const holder = target && expert ? assignmentView(target.assigned_expert_id, target.assigned_expert_name, user?.id) : null;
  // Chỉ phải nhận lại khi chuyên gia khác đang giữ ca; ca chưa ai giữ thì gửi tin là tự nhận (một lần bấm)
  const mustClaim = !viewOnly && holder?.state === 'other';
  const canWrite = (c: TimelineCase) =>
    !expert || (!viewOnly && assignmentView(c.assigned_expert_id, c.assigned_expert_name, user?.id).state !== 'other');
  return (
    <section data-testid="expert-chat" aria-label="Đoạn chat với chuyên gia" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <TakeoverDialog
        holder={takeover?.name ?? null}
        busy={claiming !== null}
        confirmLabel={takeover?.resend ? 'Nhận lại ca và gửi' : 'Nhận lại ca'}
        onCancel={() => setTakeover(null)}
        onConfirm={() => void confirmTakeover()}
      />
      <ol ref={list} aria-live="polite" className="min-h-0 w-full flex-1 space-y-3 overflow-y-auto overflow-x-hidden p-3 sm:p-4">
        {data.has_more && (
          <li className="text-center">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={loadingOlder}
              onClick={() => loadOlder().catch((err) => toast.error(getErrorMessage(err)))}
            >
              {loadingOlder ? 'Đang tải' : 'Xem tin cũ hơn'}
            </Button>
          </li>
        )}
        {rows.map((row) => {
          if (row.type === 'case') {
            return (
              <CaseCard
                key={row.key}
                item={row.item}
                myRole={data.my_role}
                farmerName={data.farmer_name}
                active={cases.length > 1 && row.item.id === targetId}
                onReply={canWrite(row.item) && row.item.id !== targetId ? () => reply(row.item.id, null) : undefined}
                current={!viewOnly && row.item.id === targetId}
                actions={expert ? expertActions(row.item) : undefined}
              />
            );
          }
          const owner = row.item.thread_id ? byCase.get(row.item.thread_id) : undefined;
          return (
            <MessageBubble
              key={row.key}
              message={row.item}
              myRole={data.my_role}
              quoted={row.item.reply_to_id ? byMessage.get(row.item.reply_to_id) : null}
              about={
                // Kiểu Messenger: mọi tin gắn với một ca (của cả hai bên, kể cả dòng "hỏi lại") đều kèm trích ca đó
                owner && owner.kind !== 'general'
                  ? { title: caseTitle(owner), imageUrl: owner.image_url, onClick: () => void jumpTo(caseDomId(owner.id)) }
                  : null
              }
              conclusionOf={owner ? caseTitle(owner) : null}
              onReply={expert && owner && canWrite(owner) ? () => reply(owner.id, row.item) : undefined}
              onImageLoad={row.key === lastKey ? toEnd : undefined}
            />
          );
        })}
      </ol>

      {target && mustClaim && holder && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-t border-border bg-card p-3">
          <QuoteStrip
            className="flex-1 basis-60"
            who={holder?.state === 'other' ? holder.label : 'Chưa ai nhận ca này'}
            text={caseTitle(target)}
            imageUrl={target.image_url}
            onClick={() => void jumpTo(caseDomId(target.id))}
          />
          <Button
            type="button"
            className="h-11 gap-1.5"
            variant={holder?.state === 'other' ? 'outline' : 'default'}
            disabled={claiming === target.id}
            onClick={() =>
              holder?.state === 'other'
                ? setTakeover({ name: target.assigned_expert_name || 'Chuyên gia khác', item: target, resend: false })
                : void claim(target, false)
            }
          >
            {claiming === target.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
            {holder?.state === 'other' ? 'Nhận lại ca' : 'Nhận ca để trả lời'}
          </Button>
        </div>
      )}
      {viewOnly && (
        <p className="shrink-0 border-t border-border bg-card p-3 text-center text-sm text-muted-foreground">
          Bạn đang xem. Chuyên gia là người trả lời nông dân.
        </p>
      )}
      {!mustClaim && !viewOnly && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="w-full min-w-0 shrink-0 space-y-2 border-t border-border bg-card p-3"
        >
          {quote || onCase ? (
            <div className="flex items-center gap-1">
              <QuoteStrip
                className="flex-1"
                who={
                  quote
                    ? `Trả lời ${formatExpertSenderName(quote.sender_role, quote.sender_name, data.my_role, user?.fullName)}`
                    : expert
                      ? 'Đang nhắn về ca'
                      : 'Hỏi tiếp về ca này (gửi xong sẽ về nhắn chung)'
                }
                text={quote ? plainText(quoteText(quote)) : target ? caseTitle(target) : ''}
                imageUrl={quote ? quote.image_url : target?.image_url}
                onClick={quote || !target ? undefined : () => void jumpTo(caseDomId(target.id))}
              />
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-11 w-11 shrink-0"
                aria-label={quote ? 'Bỏ trích dẫn' : 'Bỏ chọn ca, nhắn chung'}
                title={quote ? 'Bỏ trích dẫn' : 'Bỏ chọn ca, nhắn chung'}
                onClick={() => (quote ? edit(targetKey, { quote: null }) : leaveCase())}
              >
                <X className="h-5 w-5" />
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                {expert
                  ? 'Đang nhắn chung cho nông dân. Muốn nói về một ca, bấm "Trả lời ca này" trên thẻ ca.'
                  : 'Cứ nhắn ở đây, chuyên gia trả lời ngay trong đoạn chat này.'}
              </p>
            </div>
          )}
          {preview && (
            <div className="relative w-fit">
              <img src={preview} alt="Ảnh sắp gửi" className="h-20 rounded-lg border border-border object-cover" />
              <button
                type="button"
                aria-label="Bỏ ảnh"
                onClick={() => edit(targetKey, { image: null })}
                className="absolute -right-2 -top-2 rounded-full border border-border bg-card p-1 text-foreground shadow-sm"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <div className="flex items-end gap-2">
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
            <Button
              type="button"
              size="icon"
              variant="outline"
              className="h-11 w-11 shrink-0"
              aria-label="Thêm ảnh"
              title="Thêm ảnh"
              disabled={sending}
              onClick={() => fileInput.current?.click()}
            >
              <ImagePlus className="h-5 w-5" />
            </Button>
            {expert && <MedicinePicker compact value={text} maxLength={MAX_LENGTH} onChange={(next) => edit(targetKey, { text: next })} />}
            <Textarea
              ref={input}
              rows={1}
              maxLength={MAX_LENGTH}
              value={text}
              onChange={(e) => edit(targetKey, { text: e.target.value })}
              aria-label="Nội dung tin nhắn"
              placeholder={expert ? 'Nhắn cho nông dân' : 'Nhắn cho chuyên gia'}
              className="max-h-40 min-h-11 w-full min-w-0 resize-none text-sm [field-sizing:content]"
            />
            <Button type="submit" className="h-11 shrink-0 gap-1.5" disabled={sending || (!text.trim() && !image)}>
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Gửi
            </Button>
          </div>
        </form>
      )}
    </section>
  );
};

export default ExpertChat;
