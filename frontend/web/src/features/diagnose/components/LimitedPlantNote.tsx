import React from 'react';
import { Info } from 'lucide-react';
import { limitedPlantText } from '../plants';

/** Cây mà máy chỉ học đúng một loại (cam, bí, đậu nành, mâm xôi, việt quất): nói thật là chưa phân biệt được. */
export const LimitedPlantNote: React.FC<{ classCode?: string | null }> = ({ classCode }) => {
  const text = limitedPlantText(classCode);
  if (!text) return null;
  return (
    <section className="space-y-1.5 rounded-xl border border-status-confusion/40 bg-status-confusion-bg/30 p-4 text-foreground">
      <h4 className="flex items-start gap-2 text-sm font-bold">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-status-confusion" /> {text.title}
      </h4>
      <p className="text-sm leading-relaxed">{text.body}</p>
    </section>
  );
};

export default LimitedPlantNote;
