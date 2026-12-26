import React, { useState } from 'react';
import { clampQuantity } from '../quantity';

interface Props {
  value: number;
  max: number;
  label: string;
  onChange: (value: number) => void;
}

/** Ô gõ số lượng trong giỏ: gõ tới đâu tính tiền tới đó. Xóa trống để gõ lại thì tạm giữ số cũ, rời ô thì hiện lại số cũ. */
export const CartQuantityInput: React.FC<Props> = ({ value, max, label, onChange }) => {
  const [blank, setBlank] = useState(false);
  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={label}
      value={blank ? '' : String(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const typed = Number(e.target.value.replace(/\D/g, '').slice(0, 5));
        setBlank(typed < 1);
        if (typed >= 1) onChange(clampQuantity(typed, max));
      }}
      onBlur={() => setBlank(false)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      className="h-9 w-10 rounded bg-transparent text-center text-sm font-bold tabular-nums focus:bg-card focus:outline-none focus:ring-2 focus:ring-primary"
    />
  );
};

export default CartQuantityInput;
