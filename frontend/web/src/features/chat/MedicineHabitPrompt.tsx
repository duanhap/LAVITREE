import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { MedicineHabit } from './planQuestions';

interface MedicineHabitPromptProps {
  offer: MedicineHabit;
  /** Lưu vào hồ sơ vườn, trả về false khi chưa lưu được */
  onSave: (bioFirst: boolean) => Promise<boolean>;
}

/** Dưới thẻ kế hoạch: hỏi có giữ lựa chọn thuốc cho lần sau không. Không bấm thì hồ sơ vườn giữ nguyên. */
export const MedicineHabitPrompt: React.FC<MedicineHabitPromptProps> = ({ offer: current, onSave }) => {
  // Giữ câu hỏi lúc đầu: lưu xong hồ sơ đổi thì vẫn hiện được dòng "đã nhớ"
  const [offer] = useState(current);
  const [state, setState] = useState<'ask' | 'saving' | 'saved' | 'once'>('ask');

  if (state === 'once') return null;
  if (state === 'saved') {
    return (
      <p role="status" className="mt-3 text-sm text-muted-foreground">
        Lavi nhớ rồi. Muốn đổi lại thì mở khung Vườn &amp; Kế hoạch.
      </p>
    );
  }

  const save = async () => {
    setState('saving');
    setState((await onSave(offer.bioFirst)) ? 'saved' : 'ask');
  };

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-border bg-muted/40 p-3">
      <p className="text-sm text-foreground">{offer.question}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={state === 'saving'} onClick={save}>
          Ừ, lần sau cũng vậy
        </Button>
        <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={state === 'saving'} onClick={() => setState('once')}>
          Chỉ lần này
        </Button>
      </div>
    </div>
  );
};
