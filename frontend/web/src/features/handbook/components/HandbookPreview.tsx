import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { formulaToText } from '@/lib/formulaText';
import { safeHref } from '@/lib/utils';
import type { FaqItem } from '../types';

const components: Components = {
  h2: ({ children }) => <h2 className="mb-2 mt-6 border-b border-border pb-1 text-base font-bold text-foreground">{children}</h2>,
  h3: ({ children }) => <h3 className="mb-1.5 mt-4 text-sm font-bold text-foreground">{children}</h3>,
  p: ({ children }) => <p className="my-2 text-sm leading-relaxed text-foreground/90">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5 text-sm text-foreground/90">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5 text-sm text-foreground/90">{children}</ol>,
  blockquote: ({ children }) => (
    <blockquote className="my-3 rounded-r-md border-l-4 border-primary bg-muted/40 py-1 pl-3 text-sm italic text-foreground/80">{children}</blockquote>
  ),
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-lg border border-border">
      <table className="w-full border-collapse text-left text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b border-border bg-muted px-3 py-2 font-semibold text-foreground">{children}</th>,
  td: ({ children }) => <td className="border-b border-border/50 px-3 py-2 text-foreground">{children}</td>,
  a: ({ href, children }) => (
    <a href={safeHref(href)} target="_blank" rel="noopener noreferrer" className="text-primary underline">
      {children}
    </a>
  ),
};

interface Props {
  title: string;
  author: string;
  plantName: string;
  summary: string;
  markdown: string;
  faq: FaqItem[];
}

/** Bài sổ tay như nông dân sẽ đọc, dựng lại ngay khi Admin gõ. */
export const HandbookPreview: React.FC<Props> = ({ title, author, plantName, summary, markdown, faq }) => {
  const questions = faq.filter((f) => f.question.trim());
  return (
    <article className="min-w-0 break-words">
      <h1 className="text-xl font-bold leading-snug text-foreground">{title || 'Chưa có tiêu đề'}</h1>
      <p className="mt-1 text-xs text-muted-foreground">
        Biên soạn: {author || 'Ban Chuyên môn BVTV Lavitree'} · Cây {plantName}
      </p>
      {summary && <p className="mt-3 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm leading-relaxed text-foreground">{summary}</p>}
      {markdown ? (
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
          {formulaToText(markdown)}
        </ReactMarkdown>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">Bài chưa có nội dung.</p>
      )}
      {questions.length > 0 && (
        <section className="mt-6 space-y-2 border-t border-border pt-4">
          <h2 className="text-base font-bold text-foreground">Câu hỏi thường gặp</h2>
          {questions.map((f, i) => (
            <div key={i} className="rounded-lg border border-border bg-card p-3">
              <p className="text-sm font-semibold text-foreground">{f.question}</p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{f.answer || 'Chưa có câu trả lời'}</p>
            </div>
          ))}
        </section>
      )}
    </article>
  );
};
