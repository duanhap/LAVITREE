import React from 'react';
import { VN_LOCATIONS, VN_PROVINCES, formatLocation, parseLocation } from '@/lib/vnLocations';
import { cn } from '@/lib/utils';

interface LocationSelectProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

const selectClass =
  'w-full min-w-0 h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground focus:outline-hidden focus:ring-2 focus:ring-ring disabled:opacity-50';

/** Chọn tỉnh / thành rồi khu vực (không gõ tay) để dự báo thời tiết luôn tìm đúng nơi. */
export const LocationSelect: React.FC<LocationSelectProps> = ({ id, value, onChange, disabled }) => {
  const { province, area, legacy } = parseLocation(value);
  const areas = province ? VN_LOCATIONS[province] : [];
  // Khu vực trùng tên tỉnh được lưu gọn thành tên tỉnh
  const areaValue = area || (areas.includes(province) ? province : '');

  return (
    <div className={cn('grid gap-2', areas.length > 0 ? 'grid-cols-2' : 'grid-cols-1')}>
      <select
        id={id}
        value={legacy !== null ? '__legacy' : province}
        disabled={disabled}
        onChange={(e) => {
          if (e.target.value !== '__legacy') onChange(formatLocation(e.target.value, ''));
        }}
        className={selectClass}
      >
        <option value="">Chọn tỉnh / thành</option>
        {legacy !== null && <option value="__legacy">{legacy}</option>}
        {VN_PROVINCES.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </select>
      {areas.length > 0 && (
        <select
          aria-label="Khu vực trong tỉnh"
          value={areaValue}
          disabled={disabled}
          onChange={(e) => onChange(formatLocation(province, e.target.value))}
          className={selectClass}
        >
          {!areas.includes(province) && <option value="">Khu vực</option>}
          {areas.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      )}
    </div>
  );
};
