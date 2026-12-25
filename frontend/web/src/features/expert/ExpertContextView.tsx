import React, { useState } from 'react';
import { CalendarDays, ImageIcon, MessageSquareText, Sprout } from 'lucide-react';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { formatConfidence, isPlantDoubt } from '@/features/diagnose/confidence';
import { plainText } from './plainText';
import type { ExpertContext, ExpertContextImageCase, ExpertContextTurn } from './types';

const Section: React.FC<{ icon: React.ElementType; title: string; children: React.ReactNode }> = ({ icon: Icon, title, children }) => (
  <section className="min-w-0 space-y-1.5">
    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
      <Icon className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" /> {title}
    </h4>
    {children}
  </section>
);

/** Đoạn dài thì hiện vài dòng, bấm để xem hết. */
export const ClampedText: React.FC<{ text: string; className?: string }> = ({ text, className }) => {
  const [open, setOpen] = useState(false);
  const long = text.length > 220 || text.split('\n').length > 4;
  return (
    <div>
      <p className={cn('whitespace-pre-wrap break-words leading-relaxed', className, long && !open && 'line-clamp-4')}>{text}</p>
      {long && (
        <button type="button" onClick={() => setOpen((v) => !v)} className="mt-0.5 text-[11px] font-semibold text-primary hover:underline">
          {open ? 'Thu gọn' : 'Xem hết'}
        </button>
      )}
    </div>
  );
};

export const ImageCaseCard: React.FC<{ image: ExpertContextImageCase }> = ({ image }) => {
  const others = (image.top3 ?? []).filter((t) => t.class_code !== image.class_code);
  return (
    <div className="flex min-w-0 gap-3 rounded-lg border border-border bg-muted/30 p-2.5 text-xs">
      {image.image_url && (
        <a href={image.image_url} target="_blank" rel="noopener noreferrer" className="shrink-0" title="Mở ảnh lớn">
          <img src={image.image_url} alt={`Ảnh lá: ${image.disease_name}`} className="h-24 w-24 rounded-md border border-border object-cover sm:h-28 sm:w-28" />
        </a>
      )}
      <div className="min-w-0 space-y-1">
        <p className="break-words font-semibold text-foreground">
          {[image.plant_name, image.disease_name].filter(Boolean).join(' · ')}
        </p>
        <p className="text-muted-foreground">
          Độ tin cậy <strong className="text-foreground">{formatConfidence(image.confidence)}</strong>
          {image.diagnosed_at ? ` · khám ${formatDate(image.diagnosed_at)}` : ''}
        </p>
        {image.is_uncertain && (
          <p className="w-fit rounded-full border border-amber-300 bg-amber-50 px-2 py-px text-[11px] font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            {isPlantDoubt(image.confidence, true) ? 'Chưa chắc: ảnh giống lá cây khác với cây người dùng chọn' : 'Chưa chắc chắn'}
          </p>
        )}
        {others.length > 0 && (
          <p className="break-words text-muted-foreground">
            Khả năng khác: {others.map((t) => `${t.disease_name || t.class_code} (${formatConfidence(t.confidence)})`).join(', ')}
          </p>
        )}
        {image.notes && <p className="break-words text-muted-foreground">Ghi chú lúc khám: {image.notes}</p>}
      </div>
    </div>
  );
};

const TurnItem: React.FC<{ turn: ExpertContextTurn }> = ({ turn }) => (
  <li className="min-w-0 space-y-1 rounded-lg border border-border/70 bg-muted/30 p-2.5 text-xs">
    <p className="break-words font-medium text-foreground">{turn.question}</p>
    <ClampedText text={plainText(turn.answer)} className="text-muted-foreground" />
  </li>
);

const STEP_STATUS: Record<string, string> = { DONE: 'đã làm', SKIPPED: 'bỏ qua' };

/** Phần ngữ cảnh đi kèm câu hỏi. Dùng chung cho màn xem trước của nông dân và màn của chuyên gia. */
export const ExpertContextView: React.FC<{ context: ExpertContext; className?: string }> = ({ context, className }) => {
  const { image_case: image, care_plan: plan, previous_turns: turns } = context;
  return (
    <div className={cn('min-w-0 space-y-3.5', className)}>
      {image && (
        <Section icon={ImageIcon} title="Ca khám ảnh">
          <ImageCaseCard image={image} />
        </Section>
      )}
      {plan ? (
        <Section icon={CalendarDays} title="Kế hoạch chăm vườn">
          <div className="space-y-1 rounded-lg border border-border/70 bg-muted/30 p-2.5 text-xs">
            <p className="break-words font-medium text-foreground">{plan.title}</p>
            <p className="break-words text-muted-foreground">
              {[plan.plant_name, plan.location, plan.harvest_date ? `dự kiến hái ${formatDate(plan.harvest_date)}` : 'chưa có ngày hái']
                .filter(Boolean)
                .join(' · ')}
            </p>
            {plan.steps.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                {plan.steps.map((s, i) => (
                  <li key={i} className="break-words">
                    {s.scheduled_date ? `${formatDate(s.scheduled_date)}: ` : ''}
                    {s.title}
                    {s.product_name ? ` (${s.product_name})` : ''}
                    {STEP_STATUS[s.status] ? ` · ${STEP_STATUS[s.status]}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Section>
      ) : (
        context.plant_name &&
        !image && (
          <Section icon={Sprout} title="Cây trồng">
            <p className="text-xs text-muted-foreground">{context.plant_name}</p>
          </Section>
        )
      )}
      {turns.length > 0 && (
        <Section icon={MessageSquareText} title={`${turns.length} câu hỏi đáp ngay trước đó`}>
          <ol className="space-y-1.5">
            {turns.map((t, i) => (
              <TurnItem key={i} turn={t} />
            ))}
          </ol>
        </Section>
      )}
    </div>
  );
};

export default ExpertContextView;
