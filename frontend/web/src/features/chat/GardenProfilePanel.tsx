import React, { useState } from 'react';
import { Calendar, MapPin, RotateCcw, Sprout, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LocationSelect } from '@/components/common/LocationSelect';
import type { CarePlanPlantOption } from '@/features/carePlans/types';
import { plantEmoji } from '@/features/carePlans/plantEmoji';
import { cn } from '@/lib/utils';
import type { ChatContextParams, FarmerProfile } from './types';
import { daysUntil, isoDateAfter, HARVEST_QUICK_PICKS, vnDateAfter } from './harvestDate';

interface GardenProfilePanelProps {
  isAuthenticated: boolean;
  contextParams: ChatContextParams;
  onChangeContext: (patch: Partial<ChatContextParams>) => void;
  profile: FarmerProfile;
  onChangeProfile: (patch: Partial<FarmerProfile>) => void;
  plants: CarePlanPlantOption[];
  saving: boolean;
  onSave: () => void;
  /** Trả true khi đã đặt lại xong */
  onReset: () => Promise<boolean>;
}

const MAX_CROPS = 20;

const PREFERENCES: Array<{ key: 'is_vietgap' | 'is_organic'; label: string; hint: string }> = [
  {
    key: 'is_vietgap',
    label: 'Vườn làm theo chuẩn VietGAP',
    hint: 'VietGAP là quy trình trồng sạch có ghi sổ. Lavi sẽ nhắc bạn ghi nhật ký và giữ đúng thời gian cách ly.',
  },
  {
    key: 'is_organic',
    label: 'Xem thuốc sinh học trước thuốc hóa học',
    hint: 'Thuốc sinh học thường làm từ nấm, vi khuẩn có lợi, hợp khi bệnh mới chớm. Bệnh lan nhiều thì có thể không đủ.',
  },
];

export const GardenProfilePanel: React.FC<GardenProfilePanelProps> = ({
  isAuthenticated,
  contextParams,
  onChangeContext,
  profile,
  onChangeProfile,
  plants,
  saving,
  onSave,
  onReset,
}) => {
  const [confirmingReset, setConfirmingReset] = useState(false);
  const crops = profile.primary_crops || [];
  // Cây đã lưu từ trước nhưng không còn trong danh mục vẫn hiện để người dùng bỏ chọn được
  const cropOptions = [...plants.map((p) => p.name), ...crops.filter((c) => !plants.some((p) => p.name === c))];

  const hasSettings =
    Boolean(contextParams.location.trim()) ||
    contextParams.harvest_days_left !== null ||
    (isAuthenticated && (crops.length > 0 || profile.is_vietgap || profile.is_organic));

  const toggleCrop = (name: string) =>
    onChangeProfile({
      primary_crops: crops.includes(name) ? crops.filter((c) => c !== name) : [...crops, name].slice(0, MAX_CROPS),
    });

  return (
    <div className="space-y-4 text-xs">
      <p className="text-[11px] leading-relaxed text-muted-foreground rounded-xl border border-border/70 bg-muted/35 px-3 py-2">
        Thông tin mặc định của nhà vườn (tỉnh/huyện, cây đang trồng, VietGAP/sinh học). Khi bạn gắn <strong className="text-foreground">@Kế hoạch</strong> trong câu chat, Lavi sẽ ưu tiên ngày thu hoạch và địa điểm riêng của kế hoạch đó.
      </p>

      <div className="space-y-1.5">
        <Label htmlFor="garden-location" className="text-xs font-medium flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-primary" />
          Địa điểm mặc định của vườn
        </Label>
        <LocationSelect
          id="garden-location"
          value={contextParams.location}
          onChange={(location) => onChangeContext({ location })}
        />
        <p className="text-[11px] text-muted-foreground">Để xem dự báo mưa trước khi phun.</p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="garden-harvest" className="text-xs font-medium flex items-center gap-1.5">
          <Calendar className="w-3.5 h-3.5 text-primary" />
          Ngày thu hoạch dự kiến mặc định
        </Label>
        <div className="flex gap-2">
          <Input
            id="garden-harvest"
            type="date"
            min={isoDateAfter(0)}
            max={isoDateAfter(3650)}
            value={contextParams.harvest_days_left === null ? '' : isoDateAfter(contextParams.harvest_days_left)}
            onChange={(e) => onChangeContext({ harvest_days_left: daysUntil(e.target.value) })}
            className="h-8 text-xs bg-background"
          />
          {contextParams.harvest_days_left !== null && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Xóa ngày thu hoạch"
              onClick={() => onChangeContext({ harvest_days_left: null })}
              className="h-8 w-8 shrink-0 text-muted-foreground"
            >
              <X className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Chọn nhanh ngày thu hoạch">
          {HARVEST_QUICK_PICKS.map((p) => (
            <Button
              key={p.days}
              type="button"
              size="sm"
              variant={contextParams.harvest_days_left === p.days ? 'default' : 'outline'}
              aria-pressed={contextParams.harvest_days_left === p.days}
              onClick={() => onChangeContext({ harvest_days_left: p.days })}
              className="h-7 px-2 text-[11px]"
            >
              {p.label} nữa
            </Button>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">
          {contextParams.harvest_days_left === null
            ? 'Chưa chọn thì Lavi coi như sắp thu hoạch và không gợi ý thuốc hóa học.'
            : `Hái ngày ${vnDateAfter(contextParams.harvest_days_left)} (còn ${contextParams.harvest_days_left} ngày). Lavi bỏ các thuốc không kịp hết thời gian cách ly.`}
        </p>
      </div>

      {isAuthenticated && (
        <div className="pt-4 border-t border-border/70 space-y-4">
          <div className="space-y-2">
            <div className="text-xs font-medium flex items-center gap-1.5">
              <Sprout className="w-3.5 h-3.5 text-primary" />
              Bạn đang trồng cây gì?
            </div>
            <div className="flex flex-wrap gap-1.5">
              {cropOptions.map((name) => {
                const selected = crops.includes(name);
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleCrop(name)}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-[11px] transition-colors focus:outline-hidden focus:ring-2 focus:ring-ring',
                      selected
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-foreground hover:border-primary/50'
                    )}
                  >
                    <span aria-hidden="true">{plantEmoji(name)}</span> {name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            {PREFERENCES.map(({ key, label, hint }) => (
              <label key={key} className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={profile[key]}
                  onChange={(e) => onChangeProfile({ [key]: e.target.checked })}
                  className="mt-0.5 rounded border-border accent-primary"
                />
                <span>
                  <span className="block font-medium text-foreground">{label}</span>
                  <span className="block text-[11px] leading-relaxed text-muted-foreground">{hint}</span>
                </span>
              </label>
            ))}
          </div>

          <Button size="sm" onClick={onSave} disabled={saving} className="h-8 w-full text-xs">
            {saving ? 'Đang lưu...' : 'Lưu thông tin vườn'}
          </Button>
        </div>
      )}

      {hasSettings && !confirmingReset && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => setConfirmingReset(true)}
          disabled={saving}
          className="min-h-11 w-full gap-1.5 text-xs text-muted-foreground"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Đặt lại từ đầu
        </Button>
      )}
      {hasSettings && confirmingReset && (
        <div role="group" aria-label="Xác nhận đặt lại hồ sơ vườn" className="space-y-2 rounded-xl border border-border bg-muted/35 p-3">
          <p className="text-sm font-medium text-foreground">Xóa hết các mục đã chọn ở đây?</p>
          <p className="leading-relaxed text-muted-foreground">
            {isAuthenticated ? 'Địa điểm, ngày thu hoạch, cây đang trồng, VietGAP và thuốc sinh học' : 'Địa điểm và ngày thu hoạch'} sẽ về trống.
            Kế hoạch và các cuộc trò chuyện vẫn còn nguyên.
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" autoFocus disabled={saving} onClick={() => setConfirmingReset(false)} className="min-h-11 flex-1">
              Giữ lại
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving}
              onClick={async () => {
                if (await onReset()) setConfirmingReset(false);
              }}
              className="min-h-11 flex-1"
            >
              {saving ? 'Đang đặt lại...' : 'Đặt lại'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
