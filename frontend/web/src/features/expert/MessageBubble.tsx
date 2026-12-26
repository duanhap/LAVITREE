import React from 'react';
import { CheckCheck, Reply } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { MedicineLinks } from './MedicineCards';
import { splitMedicines } from './medicineLinks';
import { linkParts } from './linkParts';
import { plainText } from './plainText';
import { formatExpertSenderName, quoteText, type ThreadMessage, type ThreadRole } from './thread';

export const messageDomId = (id: number) => `expert-msg-${id}`;
export const caseDomId = (id: string) => `expert-case-${id}`;

const FLASH = ['ring-2', 'ring-primary', 'rounded-2xl'];

/** Cuộn tới dòng được trích dẫn rồi sáng viền một nhịp. Trả về false nếu dòng đó chưa tải. */
export function jumpTo(domId: string): boolean {
  const el = document.getElementById(domId);
  if (!el) return false;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const box = el.querySelector<HTMLElement>('[data-flash]') ?? el;
  box.classList.add(...FLASH);
  window.setTimeout(() => box.classList.remove(...FLASH), 1600);
  return true;
}

/** Khung trích dẫn: ai nói, nói gì; bấm để về đúng chỗ. */
export const QuoteStrip: React.FC<{
  who: string;
  text: string;
  imageUrl?: string | null;
  onClick?: () => void;
  className?: string;
}> = ({ who, text, imageUrl, onClick, className }) => {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold text-primary">{who}</span>
        <span className="line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">{text}</span>
      </span>
      {imageUrl && <img src={imageUrl} alt="" className="h-9 w-9 shrink-0 rounded object-cover" />}
    </>
  );
  const style = cn('flex w-full min-w-0 items-center gap-2 rounded-lg bg-primary/10 px-2.5 py-1.5 text-left', className);
  return onClick ? (
    <button type="button" onClick={onClick} title="Xem lại chỗ này" className={cn(style, 'cursor-pointer hover:bg-primary/15')}>
      {body}
    </button>
  ) : (
    <div className={style}>{body}</div>
  );
};

interface Props {
  message: ThreadMessage;
  myRole: ThreadRole;
  /** Tin được trả lời */
  quoted?: ThreadMessage | null;
  /** Ca đang nói tới, chỉ truyền khi tin này khác ca với dòng ngay trên */
  about?: { title: string; imageUrl?: string | null; onClick: () => void } | null;
  /** Tên ca ghi trong thẻ kết luận */
  conclusionOf?: string | null;
  onReply?: () => void;
  onImageLoad?: () => void;
}

/** Một dòng trong đoạn chat: tin thường, thẻ kết luận, hoặc dòng "mở lại ca". Dùng chung cho hai bên. */
export const MessageBubble: React.FC<Props> = ({ message, myRole, quoted, about, conclusionOf, onReply, onImageLoad }) => {
  const { user } = useAuth();
  if (message.kind === 'REOPENED') {
    const lead = myRole === 'FARMER' ? 'Bạn hỏi lại ca' : 'Nông dân hỏi lại ca';
    // Kèm thẻ ca thu nhỏ để biết tin ngay sau thuộc ca nào (UAT 21/12: trước chỉ có dòng chữ, dễ nhầm sang ca phía trên)
    return (
      <li id={messageDomId(message.id)} className="flex justify-center py-1">
        {about ? (
          <QuoteStrip
            className="w-full max-w-md border border-amber-300/70 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30"
            who={`↻ ${lead} · ${formatDate(message.created_at)}`}
            text={about.title}
            imageUrl={about.imageUrl}
            onClick={about.onClick}
          />
        ) : (
          <span className="text-xs text-muted-foreground">
            {myRole === 'FARMER' ? 'Bạn hỏi lại, ca được mở lại.' : message.body} {formatDate(message.created_at)}
          </span>
        )}
      </li>
    );
  }
  const mine = message.sender_role === myRole;
  // Chỉ lời chuyên gia mới thành thẻ thuốc
  const { note, medicines } = message.sender_role === 'EXPERT' ? splitMedicines(message.body ?? '') : { note: message.body ?? '', medicines: [] };
  const conclusion = message.kind === 'CONCLUSION';
  const name = formatExpertSenderName(message.sender_role, message.sender_name, myRole, user?.fullName);
  const role = mine ? null : message.sender_role === 'EXPERT' ? 'Chuyên gia' : 'Nông dân';
  return (
    <li id={messageDomId(message.id)} className={cn('group flex min-w-0 items-end gap-1', mine ? 'justify-end' : 'justify-start')}>
      <div className={cn('min-w-0', conclusion ? 'w-full max-w-xl' : 'max-w-[86%] sm:max-w-[75%]')}>
        <p className={cn('mb-1 flex flex-wrap items-center gap-x-1.5 px-1 text-xs text-muted-foreground', mine && 'justify-end')}>
          <span className="font-semibold text-foreground">{name}</span>
          {role && !name.startsWith(role) && <span>({role})</span>}
          <time dateTime={message.created_at}>{formatDate(message.created_at)}</time>
        </p>
        <div
          data-flash
          className={cn(
            'min-w-0 overflow-hidden rounded-2xl border text-sm transition-shadow',
            conclusion
              ? 'border-status-ok/40 bg-card'
              : mine
                ? 'border-primary/25 bg-secondary text-foreground'
                : 'border-border bg-card text-foreground'
          )}
        >
          {conclusion && (
            <div className="bg-status-ok-bg px-3 py-2 text-status-ok">
              <p className="flex items-center gap-1.5 text-sm font-bold">
                <CheckCheck className="h-4 w-4 shrink-0" aria-hidden="true" /> Kết luận của chuyên gia
              </p>
              {conclusionOf && !about && <p className="line-clamp-2 text-xs [overflow-wrap:anywhere]">{conclusionOf}</p>}
            </div>
          )}
          <div className="space-y-2 px-3 py-2">
            {about && !quoted && <QuoteStrip who="Về ca" text={about.title} imageUrl={about.imageUrl} onClick={about.onClick} />}
            {quoted && (
              <QuoteStrip
                who={`Trả lời ${formatExpertSenderName(quoted.sender_role, quoted.sender_name, myRole, user?.fullName)}`}
                text={plainText(quoteText(quoted))}
                imageUrl={quoted.image_url}
                onClick={() => void jumpTo(messageDomId(quoted.id))}
              />
            )}
            {note && (
              <p className="whitespace-pre-wrap break-words leading-relaxed [overflow-wrap:anywhere]">
                {linkParts(conclusion ? plainText(note) : note).map((part, i) =>
                  part.href ? (
                    <a
                      key={i}
                      href={part.href}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="break-all font-medium text-primary underline underline-offset-2"
                    >
                      {part.text}
                    </a>
                  ) : (
                    part.text
                  )
                )}
              </p>
            )}
            <MedicineLinks medicines={medicines} />
            {message.image_url && (
              <a href={message.image_url} target="_blank" rel="noopener noreferrer" title="Mở ảnh lớn" className="block">
                <img
                  src={message.image_url}
                  alt={`Ảnh ${name} gửi`}
                  onLoad={onImageLoad}
                  className="max-h-56 max-w-full rounded-lg border border-border object-contain"
                />
              </a>
            )}
          </div>
        </div>
      </div>
      {onReply && (
        <button
          type="button"
          onClick={onReply}
          aria-label={`Trả lời tin của ${name}`}
          title="Trả lời tin này"
          className={cn(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-opacity hover:bg-muted hover:text-primary focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100',
            mine && 'order-first'
          )}
        >
          <Reply className="h-4 w-4" />
        </button>
      )}
    </li>
  );
};
