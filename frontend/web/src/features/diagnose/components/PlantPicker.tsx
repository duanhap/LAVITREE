import { OTHER_PLANT, PLANTS, UNKNOWN_PLANT } from '../plants';
import { cn } from '@/lib/utils';

interface PlantPickerProps {
  id: string;
  /** '' = chưa chọn, mã cây, OTHER_PLANT hoặc UNKNOWN_PLANT */
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /** Bấm khám mà chưa chọn: viền đỏ và một dòng nhắc */
  missing?: boolean;
  className?: string;
}

/**
 * Phản biện 24/12: ảnh cà chua thân gỗ bị đoán thành cây khác vì máy buộc phải chọn một trong 14 cây.
 * Hỏi cây trước khi khám; cây ngoài danh sách thì không cho máy đoán.
 */
export function PlantPicker({ id, value, onChange, disabled, missing, className }: PlantPickerProps) {
  return (
    <div className={cn('min-w-0 space-y-1', className)}>
      <label htmlFor={id} className="block text-sm font-bold text-foreground">
        Đây là cây gì?
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        aria-invalid={missing || undefined}
        aria-describedby={missing ? `${id}-missing` : undefined}
        className={cn(
          'h-11 w-full rounded-lg border bg-background px-2.5 text-base font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60',
          missing ? 'border-destructive ring-1 ring-destructive' : 'border-border',
        )}
      >
        <option value="" disabled>
          Chọn cây
        </option>
        {PLANTS.map((p) => (
          <option key={p.key} value={p.key}>
            {p.name}
          </option>
        ))}
        <option value={OTHER_PLANT}>Cây khác</option>
        <option value={UNKNOWN_PLANT}>Không biết cây gì</option>
      </select>
      {value === UNKNOWN_PLANT && (
        <p className="text-sm text-muted-foreground">
          Lavi sẽ nhờ trợ lý của Google xem ảnh có phải cây trong danh sách không. Chỉ gửi ảnh, không kèm tên hay vị trí của bạn.
        </p>
      )}
      {missing && (
        <p id={`${id}-missing`} role="alert" className="text-sm font-medium text-destructive">
          Bạn chọn cây trước nhé. Không rõ thì chọn “Không biết cây gì”.
        </p>
      )}
    </div>
  );
}

export default PlantPicker;
