import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormattedSnippet } from '@/components/common/FormattedSnippet';
import { relatedPassages, type Passage } from '../relatedPassages';
import type { ApprovedKnowledgeSnippet, WithdrawnSnippet } from '../types';

interface Props {
  withdrawn: WithdrawnSnippet[];
  approved: ApprovedKnowledgeSnippet[];
  article: string;
  dirty: boolean;
  acking: boolean;
  onJump: (passage: Passage) => void;
  onAck: () => void;
}

/** Vì sao bài cần rà soát: từng đoạn nguồn đã mất, câu nào trong bài có thể dựa vào nó, và cách xử lý. */
export const ReviewNotice: React.FC<Props> = ({ withdrawn, approved, article, dirty, acking, onJump, onAck }) => {
  const items = useMemo(() => {
    const kept = approved.map((a) => a.evidenceText);
    return withdrawn.map((w) => ({ ...w, passages: relatedPassages(article, w.evidenceText, kept) }));
  }, [withdrawn, approved, article]);

  return (
    <section aria-label="Việc cần rà soát" className="space-y-4 rounded-2xl border border-status-confusion/40 bg-status-confusion-bg p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-status-confusion" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <h2 className="text-base font-bold text-foreground">
            {items.length > 0 ? `${items.length} đoạn trích nguồn không còn được duyệt` : 'Không còn đoạn trích nào bị bỏ duyệt'}
          </h2>
          <p className="text-sm leading-relaxed text-foreground/80">
            {items.length > 0
              ? 'Xem từng đoạn dưới đây. Nếu bài có ý lấy từ đoạn đó thì sửa hoặc xóa ý đó rồi bấm "Đăng bài". Nếu bài không dùng ý nào thì bấm "Bài vẫn đúng".'
              : 'Đoạn từng bị bỏ duyệt đã được duyệt lại, hoặc đã chuyển sang bệnh khác. Đọc lại bài một lượt, thấy vẫn đúng thì bấm "Bài vẫn đúng".'}
          </p>
        </div>
      </div>

      {items.map((w) => (
        <div key={w.id} className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">{w.sourceTitle}</p>
              <p className="text-xs text-muted-foreground">
                {w.isDeleted ? 'Đã xóa' : 'Đang chờ duyệt lại'}, cập nhật{' '}
                {new Date(w.updatedAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}
              </p>
            </div>
            {!w.isDeleted && w.sourceUrl && (
              <Button asChild variant="outline" size="sm" className="h-9 shrink-0">
                <Link to={`/admin/ingest?edit=${encodeURIComponent(w.sourceUrl)}`}>Xem và duyệt lại</Link>
              </Button>
            )}
          </div>
          <FormattedSnippet text={w.evidenceText} />
          <div className="border-t border-border pt-3">
            {w.passages.length > 0 ? (
              <>
                <p className="text-sm font-semibold text-foreground">Câu trong bài có thể lấy từ đoạn này (bấm để tới chỗ sửa)</p>
                <ul className="mt-1.5 space-y-1.5">
                  {w.passages.map((p) => (
                    <li key={p.start}>
                      <button
                        type="button"
                        onClick={() => onJump(p)}
                        className="flex w-full items-start gap-2 rounded-lg border border-border px-3 py-2 text-left text-sm text-foreground transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Pencil className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                        <span className="min-w-0">{p.text.replace(/^[-*+]\s+/, '').replace(/\*/g, '')}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                Máy không thấy câu nào trong bài giống đoạn này. Bạn vẫn nên đọc lại vì bài có thể đã viết bằng lời khác.
              </p>
            )}
          </div>
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" disabled={dirty || acking} onClick={onAck} className="h-10 gap-1.5 bg-card">
          <Check className="h-4 w-4" />
          {acking ? 'Đang lưu...' : 'Bài vẫn đúng'}
        </Button>
        {dirty && <span className="text-sm text-foreground/80">Bài đang sửa dở, bấm "Đăng bài" để lưu và xong việc rà soát.</span>}
      </div>
    </section>
  );
};
