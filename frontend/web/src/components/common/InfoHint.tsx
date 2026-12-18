import React from 'react';
import { Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

interface InfoHintProps {
  /** Tên chữ được giải thích, đọc cho trình đọc màn hình: "Giải thích P95". */
  term: string;
  text: React.ReactNode;
  className?: string;
}

/**
 * Nút "i" nhỏ cạnh một chữ khó: rê chuột thì hiện giải thích, bấm (điện thoại) thì bật/tắt.
 * Dùng Tooltip của Radix nên phím Tab + Esc vẫn dùng được.
 */
export const InfoHint: React.FC<InfoHintProps> = ({ term, text, className }) => {
  const [open, setOpen] = React.useState(false);
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`Giải thích ${term}`}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setOpen((v) => !v);
            }}
            className={cn(
              'inline-flex shrink-0 rounded-full align-middle text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              className,
            )}
          >
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs whitespace-normal text-xs leading-relaxed">{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

export default InfoHint;
