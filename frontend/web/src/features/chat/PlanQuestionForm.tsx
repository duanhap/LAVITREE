import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { harvestDateAnswer, nextStep, planReply, typedAnswer, type PlanAnswer, type PlanAnswers } from './planQuestions';
import type { PlanQuestion } from './types';

interface PlanQuestionFormProps {
  questions: PlanQuestion[];
  disabled: boolean;
  onSend: (reply: string) => void;
}

const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });

/** Hỏi từng câu một, chọn là sang câu kế, cuối cùng xem lại rồi mới gửi. */
export const PlanQuestionForm: React.FC<PlanQuestionFormProps> = ({ questions, disabled, onSend }) => {
  const [answers, setAnswers] = useState<PlanAnswers>({});
  const [step, setStep] = useState(0);
  const [other, setOther] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  // Sang câu khác thì đưa con trỏ đọc tới tiêu đề mới; lần đầu hiện ra thì không giành chỗ đang gõ
  useEffect(() => {
    if (moved.current) headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  const goTo = (index: number) => {
    moved.current = true;
    setOther('');
    setStep(index);
  };
  const choose = (question: PlanQuestion, answer: PlanAnswer) => {
    const next = { ...answers, [question.key]: answer };
    setAnswers(next);
    goTo(nextStep(questions, next));
  };

  const reviewing = step >= questions.length;
  const current = reviewing ? null : questions[step];
  const otherAnswer: PlanAnswer | null = !current?.other
    ? null
    : current.other === 'date'
      ? harvestDateAnswer(other, todayIso())
      : typedAnswer(current.key, other);

  return (
    <section aria-label="Lavi hỏi trước khi soạn kế hoạch" className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-3 dark:border-emerald-800 dark:bg-emerald-950/20">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">
          {current ? `Câu ${step + 1}/${questions.length} · ${current.header}` : 'Xem lại'}
        </span>
        {step > 0 && (
          <Button type="button" variant="ghost" size="sm" className="min-h-9 gap-1" disabled={disabled} onClick={() => goTo(step - 1)}>
            <ArrowLeft className="h-4 w-4" /> Quay lại
          </Button>
        )}
      </div>
      <div className="flex gap-1" aria-hidden="true">
        {questions.map((q, i) => (
          <span key={q.key} className={cn('h-1 flex-1 rounded-full', i < step || answers[q.key] ? 'bg-emerald-600' : i === step ? 'bg-emerald-300' : 'bg-border')} />
        ))}
      </div>
      <h4 ref={headingRef} tabIndex={-1} className="text-base font-semibold text-foreground outline-hidden">
        {current ? current.question : 'Lavi soạn kế hoạch theo các ý này nhé?'}
      </h4>

      {current ? (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            {current.options.map(option => {
              const selected = answers[current.key]?.value === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  disabled={disabled}
                  aria-pressed={selected}
                  onClick={() => choose(current, { label: option.label, value: option.value })}
                  className={cn(
                    'flex min-h-12 items-center gap-2 rounded-xl border bg-card px-3 py-2 text-left text-card-foreground transition-colors hover:border-emerald-400 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                    selected ? 'border-emerald-600' : 'border-border'
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{option.label}</span>
                    {option.note && <span className="block text-xs text-muted-foreground">{option.note}</span>}
                  </span>
                  {selected ? <Check className="h-4 w-4 shrink-0 text-emerald-600" /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
                </button>
              );
            })}
          </div>
          {current.other && (
            <form
              className="flex items-end gap-2"
              onSubmit={event => {
                event.preventDefault();
                if (otherAnswer && !disabled) choose(current, otherAnswer);
              }}
            >
              <label className="min-w-0 flex-1 space-y-1 text-sm text-muted-foreground">
                <span>{current.other === 'date' ? 'Hoặc chọn đúng ngày' : current.key === 'place' ? 'Hoặc nơi khác' : 'Hoặc cây khác'}</span>
                <Input
                  type={current.other}
                  value={other}
                  maxLength={current.other === 'text' ? 40 : undefined}
                  min={current.other === 'date' ? todayIso() : undefined}
                  placeholder={current.other !== 'text' ? undefined : current.key === 'place' ? 'Ví dụ: Bến Tre' : 'Ví dụ: dưa leo'}
                  onChange={event => setOther(event.target.value)}
                />
              </label>
              <Button type="submit" variant="outline" className="min-h-11" disabled={disabled || !otherAnswer}>
                Chọn
              </Button>
            </form>
          )}
        </>
      ) : (
        <>
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {questions.map((q, i) => (
              <li key={q.key}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => goTo(i)}
                  className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-muted-foreground">{q.header}</span>
                    <span className="block font-medium break-words">{answers[q.key]?.label}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400"><Pencil className="h-3.5 w-3.5" /> Sửa</span>
                </button>
              </li>
            ))}
          </ul>
          <Button type="button" className="min-h-12 w-full" disabled={disabled} onClick={() => onSend(planReply(questions, answers))}>
            Soạn kế hoạch
          </Button>
          <p className="text-xs text-muted-foreground">Soạn xong bạn xem lại. Bấm Áp dụng thì kế hoạch mới được lưu.</p>
        </>
      )}
    </section>
  );
};
