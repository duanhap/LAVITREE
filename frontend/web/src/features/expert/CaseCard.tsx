import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronsDownUp, ChevronsUpDown, ExternalLink, ImageIcon, MessageSquareText, Reply } from 'lucide-react';
import { formatDate } from '@/lib/format';
import { formatConfidence, isPlantDoubt } from '@/features/diagnose/confidence';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ClampedText, ExpertContextView } from './ExpertContextView';
import { caseDomId } from './MessageBubble';
import { plainText } from './plainText';
import { caseFacts, caseHref, caseTitle, type ThreadRole, type TimelineCase } from './thread';
import { ThreadStatusBadge } from './ThreadStatusBadge';

interface Props {
  item: TimelineCase;
  myRole: ThreadRole;
  farmerName?: string | null;
  /** Đang là ca sẽ nhận tin ở ô nhập */
  active?: boolean;
  /** Bỏ trống khi không nhắn được, hoặc ca này đang là ca của ô nhập */
  onReply?: () => void;
  /** Ô nhập đang nhắn về ca này */
  current?: boolean;
  /** Nút riêng của chuyên gia: nhận ca, kết luận */
  actions?: React.ReactNode;
}

/** Thẻ một lần hỏi chuyên gia: hỏi gì, ảnh lá, Lavi đã nói gì, hoàn cảnh vườn. Đọc xong thẻ là đủ để trả lời. */
export const CaseCard: React.FC<Props> = ({ item, myRole, farmerName, active, onReply, current, actions }) => {
  const [open, setOpen] = useState(false);
  // Ca đã chốt thu gọn còn một dòng, để đoạn chat dài vẫn dễ đọc; bấm là mở lại
  const [folded, setFolded] = useState(item.status === 'CLOSED');
  const farmer = myRole === 'FARMER';
  const isPhoto = item.kind === 'diagnosis';
  const facts = caseFacts(item);
  const context = item.context;
  const why = [context?.farmer_reason?.text, ...(context?.lavi_reasons ?? []).map((r) => r.text)].filter(Boolean) as string[];
  const hasMore = Boolean(context && (context.image_case || context.care_plan || (context.previous_turns?.length ?? 0) > 0));
  const href = farmer ? caseHref(item) : null;
  const image = item.image_url ?? context?.image_case?.image_url;
  const Icon = isPhoto ? ImageIcon : MessageSquareText;

  return (
    <li id={caseDomId(item.id)} className={cn('flex min-w-0', farmer ? 'justify-end' : 'justify-start')}>
      <article
        data-flash
        aria-label={`Ca: ${caseTitle(item)}`}
        className={cn(
          'w-full min-w-0 max-w-2xl overflow-hidden rounded-2xl border bg-card shadow-xs transition-shadow',
          active ? 'border-primary' : 'border-border'
        )}
      >
        <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-border bg-secondary/50 px-3 py-2">
          <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="font-semibold text-foreground">{farmer ? 'Bạn' : farmerName || 'Nông dân'} hỏi chuyên gia</span>
            <time dateTime={item.opened_at}>{formatDate(item.opened_at)}</time>
          </p>
          <span className="flex items-center gap-1">
            <ThreadStatusBadge status={item.status} role={myRole} />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              aria-expanded={!folded}
              aria-label={folded ? 'Mở thẻ ca' : 'Thu gọn thẻ ca'}
              title={folded ? 'Mở thẻ ca' : 'Thu gọn thẻ ca'}
              onClick={() => setFolded((v) => !v)}
            >
              {folded ? <ChevronsUpDown className="h-4 w-4" /> : <ChevronsDownUp className="h-4 w-4" />}
            </Button>
          </span>
        </header>

        {folded ? (
          <button
            type="button"
            onClick={() => setFolded(false)}
            className="flex w-full min-w-0 items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-muted/40"
          >
            {image && <img src={image} alt="" className="h-9 w-9 shrink-0 rounded-lg border border-border object-cover" />}
            <span className="min-w-0 flex-1 truncate font-semibold text-foreground">{caseTitle(item)}</span>
          </button>
        ) : (
        <div className="space-y-2.5 p-3 text-sm">
          <div className="flex min-w-0 gap-3">
            {image && (
              <a href={image} target="_blank" rel="noopener noreferrer" title="Mở ảnh lớn" className="shrink-0">
                <img
                  src={image}
                  alt={`Ảnh lá: ${caseTitle(item)}`}
                  className="h-24 w-24 rounded-xl border border-border object-cover"
                />
              </a>
            )}
            <div className="min-w-0 flex-1 space-y-1">
              {isPhoto ? (
                <>
                  <h3 className="break-words font-bold text-foreground">{caseTitle(item)}</h3>
                  {item.confidence != null && (
                    <p className="text-xs text-muted-foreground">
                      {item.first_guess && item.first_guess !== item.disease_name
                        ? `Lavi đoán lúc đầu: ${item.first_guess}, độ tin cậy `
                        : 'Lavi đoán từ ảnh, độ tin cậy '}
                      <strong className="text-foreground">{formatConfidence(item.confidence)}</strong>
                      {isPlantDoubt(item.confidence, item.is_uncertain)
                        ? ' (chỉ so trong cây người dùng chọn, ảnh giống cây khác hơn)'
                        : item.is_uncertain ? ' (chưa chắc)' : ''}
                    </p>
                  )}
                </>
              ) : (
                <ClampedText text={caseTitle(item)} className="font-bold text-foreground [overflow-wrap:anywhere]" />
              )}
              {facts.length > 0 && (
                <ul className="flex flex-wrap gap-1 pt-0.5">
                  {facts.map((f) => (
                    <li key={f} className="max-w-full truncate rounded-full bg-muted px-2 py-0.5 text-xs text-foreground/80">
                      {f}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {item.notes && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground">{farmer ? 'Bạn nói thêm' : 'Nông dân nói thêm'}</p>
              <ClampedText text={item.notes} className="text-foreground [overflow-wrap:anywhere]" />
            </div>
          )}
          {item.lavi_answer && (
            <div className="rounded-xl bg-muted/50 p-2.5">
              <p className="text-xs font-semibold text-muted-foreground">Lavi đã trả lời</p>
              <ClampedText text={plainText(item.lavi_answer)} className="text-foreground/90 [overflow-wrap:anywhere]" />
            </div>
          )}
          {why.length > 0 && (
            <p className="text-xs text-muted-foreground">
              <span className="font-semibold">Vì sao hỏi: </span>
              {why.join(' ')}
            </p>
          )}
          {open && context && <ExpertContextView context={context} className="border-t border-border pt-2.5" />}
        </div>
        )}

        <footer className="flex flex-wrap items-center gap-x-1 gap-y-1.5 border-t border-border px-2 py-1.5">
          {onReply && (
            <Button type="button" size="sm" variant="ghost" onClick={onReply} className="h-9 gap-1.5 text-primary">
              <Reply className="h-4 w-4" />{' '}
              {farmer ? (item.status === 'CLOSED' ? 'Hỏi tiếp ca này' : 'Nhắn về ca này') : 'Trả lời ca này'}
            </Button>
          )}
          {current && (
            <span className="inline-flex h-9 items-center gap-1.5 px-3 text-sm font-medium text-primary">
              <Reply className="h-4 w-4" /> Đang nhắn về ca này
            </span>
          )}
          {hasMore && !folded && (
            <Button type="button" size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="h-9 gap-1">
              {open ? 'Thu gọn' : 'Xem bối cảnh'}
              <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} />
            </Button>
          )}
          {href && (
            <Button asChild size="sm" variant="ghost" className="h-9 gap-1">
              <Link to={href}>
                {isPhoto ? 'Hồ sơ ca' : 'Mở trong chat Lavi'} <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </Button>
          )}
          {actions && <span className="ml-auto flex flex-wrap items-center gap-1.5">{actions}</span>}
        </footer>
      </article>
    </li>
  );
};

export default CaseCard;
