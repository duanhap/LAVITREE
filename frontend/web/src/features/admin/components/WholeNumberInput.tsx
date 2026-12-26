import React, { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { parseWholeNumber, productNumberError, type ProductNumberField } from '../lib/productNumbers';

interface Props extends Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange' | 'type'> {
  field: ProductNumberField;
  value: number | '';
  /** NaN khi chữ đã gõ không phải số nguyên: form phải chặn lưu. */
  onChange: (value: number | '') => void;
}

export const WholeNumberInput: React.FC<Props> = ({ field, value, onChange, className = '', ...rest }) => {
  const [text, setText] = useState(String(value));
  // Giá trị đổi từ bên ngoài (hủy sửa, mở sản phẩm khác) thì chữ trong ô đổi theo
  useEffect(() => {
    setText((prev) => (Object.is(parseWholeNumber(prev), value) ? prev : String(value)));
  }, [value]);
  const error = productNumberError(field, value);
  return (
    <>
      <Input
        {...rest}
        type="text"
        inputMode="numeric"
        value={text}
        aria-invalid={!!error}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseWholeNumber(e.target.value));
        }}
        className={`${className} ${error ? 'border-destructive focus-visible:ring-destructive' : ''}`}
      />
      {error && <p className="mt-1 text-[11px] text-destructive">{error}</p>}
    </>
  );
};
