import React from 'react';
import { Sprout } from 'lucide-react';
import { PLANTS, plantKeyOf, plantNameOf } from '../plants';

interface PlantRecheckProps {
  classCode: string;
  /** Cây người dùng đã chọn trước khi khám (null = máy tự nhận). */
  plantHint?: string | null;
  /** Cây máy tự nhận, chỉ có khi khác cây người dùng chọn. */
  autoPlantName?: string | null;
  disabled?: boolean;
  /** Gửi lại đúng ảnh này kèm cây được chọn. */
  onRecheck: (plantKey: string) => void;
}

/**
 * UAT 22/12: người dùng biết cây mình trồng, không biết bệnh. Nên sau kết quả chỉ cho chọn lại cây,
 * rồi Lavi khám lại cùng ảnh, chỉ xét bệnh của cây đó (PlantDoc val: đúng 75,2% → 85,3%).
 */
export const PlantRecheck: React.FC<PlantRecheckProps> = ({ classCode, plantHint, autoPlantName, disabled, onRecheck }) => {
  const current = plantKeyOf(classCode);
  const currentName = plantNameOf(current) ?? 'cây này';
  const options = PLANTS.filter((p) => p.key !== current);

  return (
    <div className="space-y-1.5 text-sm">
      {plantHint && (
        <p className="text-foreground">
          Lavi khám theo cây bạn chọn: <strong>{plantNameOf(plantHint) ?? plantHint}</strong>.
          {autoPlantName && (
            <> Nhìn ảnh, máy lại thấy giống lá <strong>{autoPlantName.toLowerCase()}</strong>. Nếu chọn nhầm cây, bạn chọn lại bên dưới.</>
          )}
        </p>
      )}
      <label className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">
          <Sprout className="mr-1.5 inline h-4 w-4 align-[-3px] text-primary" />
          Không phải {currentName.toLowerCase()}? Chọn đúng cây, Lavi khám lại:
        </span>
        <select
          value=""
          disabled={disabled}
          onChange={(e) => e.target.value && onRecheck(e.target.value)}
          className="h-8 max-w-full rounded-md border border-border bg-background px-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
        >
          <option value="">{disabled ? 'Đang khám lại…' : 'Chọn cây'}</option>
          {options.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
};

export default PlantRecheck;
