import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { Link } from 'react-router-dom';
import type { TreatmentStep } from '../types';
import { ShieldCheck, Clock, Ban, BookOpen } from 'lucide-react';
import { formulaToText } from '@/lib/formulaText';
import { isIncurableDisease } from '../recoveryHelpers';
import { markBannedSubstances } from '@/features/admin/lib/guardrails';
import { classifyStep, isFollowLabel, parseIsolationDays, phiHeadline, splitByHarvest } from '../harvestRule';

interface TreatmentStepsProps {
  steps: TreatmentStep[];
  /** B3: số ngày tới lúc hái; null = chưa biết, undefined = chưa trả lời */
  harvestDays?: number | null;
  /** Mã bệnh: có thì hiện link "Xem đầy đủ trong Sổ tay" (các bước lấy từ mục 4 của bài Sổ tay) */
  classCode?: string | null;
}

/** Chữ hướng dẫn trong Sổ tay là markdown (gạch đầu dòng, chữ đậm): hiện đúng định dạng, không hiện ký hiệu. */
const Md: React.FC<{ text: string; className?: string }> = ({ text, className }) => (
  <div className={className ?? 'text-sm text-muted-foreground leading-relaxed break-words [&_p]:my-1 [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1 [&_strong]:font-semibold [&_strong]:text-foreground'}>
    <ReactMarkdown components={{ a: ({ children }) => <>{children}</>, img: () => null }}>{markBannedSubstances(formulaToText(text))}</ReactMarkdown>
  </div>
);

/** Tên bước trong dữ liệu có sẵn số ("3. Bón phân…"); bỏ đi để tự đánh số theo thứ tự đang hiện (UAT 21/12: hiện 1, 3 rồi 2). */
const stripNumber = (title: string) => title.replace(/^\s*\d+\s*[.)]\s*/, '');

export const TreatmentSteps: React.FC<TreatmentStepsProps> = ({ steps, harvestDays, classCode }) => {
  const [showPending, setShowPending] = useState(false);
  if (!steps || steps.length === 0) {
    return null;
  }
  // Canh tác / sinh học trước, bước dùng thuốc hóa học theo số ngày tới lúc hái (cùng luật với Lavi)
  const split = splitByHarvest(steps, st => classifyStep(st.isolation_days, harvestDays));
  const shown = [...split.always, ...split.usable];
  const pendingPhis = split.needsDate.map(st => parseIsolationDays(st.isolation_days));

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 border-b border-border pb-2">
        <ShieldCheck className="h-5 w-5 text-primary" />
        <h3 className="text-lg font-semibold text-foreground">
          Cách xử lý bệnh, làm từ trên xuống
        </h3>
        {classCode ? (
          <Link
            to={`/handbook/${encodeURIComponent(classCode)}`}
            className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-primary underline-offset-2 hover:underline"
          >
            <BookOpen className="h-3.5 w-3.5" /> Xem đầy đủ trong Sổ tay
          </Link>
        ) : (
          <span className="ml-auto text-xs text-muted-foreground font-medium">{steps.length} bước</span>
        )}
      </div>

      {isIncurableDisease(classCode) && (
        <p className="rounded-xl border border-status-confusion/40 bg-status-confusion-bg/30 p-3.5 text-sm font-semibold leading-relaxed text-foreground">
          Bệnh này chưa có thuốc nào chữa khỏi cây đã nhiễm. Việc cần làm là trừ côn trùng lây bệnh và giữ cho cây còn lại không bị lây.
        </p>
      )}

      <div className="space-y-3">
        {shown.map((step, index) => {
          const hasIsolation = !!step.isolation_days && step.isolation_days.trim() !== '' && !step.isolation_days.toLowerCase().includes('không');
          return (
            <div
              key={index}
              className="relative rounded-xl border border-border bg-card p-4 transition-all hover:border-primary/40 shadow-xs"
            >
              <div className="flex items-start gap-3">
                {/* Số thứ tự bước */}
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-white text-xs font-bold shadow-xs">
                  {index + 1}
                </div>

                <div className="flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-semibold text-sm text-foreground">
                      {stripNumber(step.action_title)}
                    </h4>

                    {/* Nhãn Cách ly nếu có */}
                    {hasIsolation && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-status-confusion-bg px-2.5 py-0.5 text-xs font-medium text-status-confusion border border-status-confusion/30">
                        <Clock className="h-3 w-3" />
                        Thời gian cách ly: {step.isolation_days}
                      </span>
                    )}
                  </div>

                  <Md text={step.instructions} />
                  {isFollowLabel(step.isolation_days) && harvestDays != null && (
                    <p className="rounded-lg border border-status-confusion/30 bg-status-confusion-bg/40 px-3 py-2 text-xs font-medium text-foreground">
                      Còn {harvestDays} ngày nữa hái: chỉ chọn thuốc có số ngày cách ly ghi trên nhãn <strong>ít hơn {harvestDays} ngày</strong>.
                    </p>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {split.needsDate.length > 0 && (
        <div className="rounded-xl border border-status-confusion/30 bg-status-confusion-bg/40 p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Clock className="h-4 w-4 text-status-confusion shrink-0" />
              {phiHeadline(pendingPhis, 'Bước dùng thuốc hóa học', 'làm')}
            </p>
            <button
              type="button"
              onClick={() => setShowPending(v => !v)}
              aria-expanded={showPending}
              className="text-xs font-semibold text-primary underline underline-offset-2"
            >
              {showPending ? 'Thu gọn' : `Xem ${split.needsDate.length} bước`}
            </button>
          </div>
          {showPending && (
            <ul className="space-y-2">
              {split.needsDate.map((st, i) => (
                <li key={i} className="rounded-lg border border-border bg-card p-3 text-xs space-y-1">
                  <p className="font-semibold text-sm text-foreground">
                    Bước thêm: {stripNumber(st.action_title)}
                    {st.isolation_days && (
                      <span className="ml-1.5 font-medium text-status-confusion">(thời gian cách ly: {st.isolation_days})</span>
                    )}
                  </p>
                  <Md text={st.instructions} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {split.blocked.length > 0 && (
        <div className="rounded-xl border border-border bg-muted/40 p-3.5 space-y-1.5">
          <p className="text-sm font-semibold text-muted-foreground flex items-center gap-1.5">
            <Ban className="h-4 w-4 shrink-0" /> Không làm được vì sắp hái
          </p>
          <ul className="space-y-1">
            {split.blocked.map((st, i) => (
              <li key={i} className="text-xs text-muted-foreground">
                <span className="font-medium line-through decoration-muted-foreground/60">{stripNumber(st.action_title)}</span>
                {st.isolation_days ? ` (cần thời gian cách ly ${st.isolation_days})` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default TreatmentSteps;
