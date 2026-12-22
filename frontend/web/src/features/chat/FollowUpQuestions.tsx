import React, { useId, useState } from 'react';
import { ChevronDown, ChevronUp, HelpCircle } from 'lucide-react';
import type { ChatMessage } from './types';
import { cleanFollowUps, followUpLabel, followUpMode, sendFollowUp } from './followUps';

interface FollowUpQuestionsProps {
  message: ChatMessage;
  /** Câu trả lời mới nhất: hiện sẵn 4 câu. Câu cũ: chỉ hiện nút mở để cuộc trò chuyện không bị dài. */
  isLatest: boolean;
  disabled: boolean;
  onAsk: (question: string) => void;
}

export const FollowUpQuestions: React.FC<FollowUpQuestionsProps> = ({ message, isLatest, disabled, onAsk }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const listId = useId();
  const mode = followUpMode(message, isLatest);
  if (mode === 'hidden') return null;

  const isOpen = mode === 'open' || isExpanded;
  const title = followUpLabel(message.content);
  const label = (
    <>
      <HelpCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
      <span>{title}</span>
    </>
  );

  return (
    <div className="pt-2.5 border-t border-border/60 space-y-2">
      {mode === 'open' ? (
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">{label}</div>
      ) : (
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={listId}
          onClick={() => setIsExpanded(prev => !prev)}
          className="inline-flex items-center gap-1.5 rounded-md py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          {label}
          {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
      )}
      {isOpen && (
        <div id={listId} role="group" aria-label={title} className="flex flex-wrap gap-2">
          {cleanFollowUps(message.follow_up_questions).map(question => (
            <button
              key={question}
              type="button"
              disabled={disabled}
              onClick={() => sendFollowUp(question, disabled, onAsk)}
              className="max-w-full min-h-9 rounded-2xl border border-border bg-card px-3 py-1.5 text-left text-xs leading-relaxed text-card-foreground break-words transition-colors hover:bg-emerald-50/70 hover:border-emerald-300 dark:hover:bg-emerald-950/30 dark:hover:border-emerald-700 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:pointer-events-none"
            >
              {question}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
