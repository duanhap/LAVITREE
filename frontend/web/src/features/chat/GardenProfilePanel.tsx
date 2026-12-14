import React, { useState } from 'react';
import { Calendar, MapPin, Sprout, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LocationSelect } from '@/components/common/LocationSelect';
import type { CarePlan, CarePlanPlantOption } from '@/features/carePlans/types';
import { formatDateDdMm } from '@/features/carePlans/scheduleText';
import { plantEmoji } from '@/features/carePlans/plantEmoji';
import { cn } from '@/lib/utils';
import type { ChatContextParams, FarmerProfile } from './types';
import { daysUntil, isoDateAfter, HARVEST_QUICK_PICKS, vnDateAfter } from './harvestDate';

interface GardenProfilePanelProps {
  isAuthenticated: boolean;
  activePlan: CarePlan | null;
  contextParams: ChatContextParams;
  onChangeContext: (patch: Partial<ChatContextParams>) => void;
  profile: FarmerProfile;
  onChangeProfile: (patch: Partial<FarmerProfile>) => void;
  plants: CarePlanPlantOption[];
  saving: boolean;
  onSave: () => void;
  onFillPlanLocation: (plan: CarePlan, location: string) => Promise<void>;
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
    label: 'Ưu tiên cách sinh học, hạn chế thuốc hóa học',
    hint: 'Lavi sẽ gợi ý chế phẩm sinh học và biện pháp canh tác trước.',
  },
];

export const GardenProfilePanel: React.FC<GardenProfilePanelProps> = ({
  isAuthenticated,
  activePlan,
  contextParams,
  onChangeContext,
  profile,
  onChangeProfile,
  plants,
  saving,
  onSave,
  onFillPlanLocation,
}) => {
  const [filling, setFilling] = useState(false);
  const locked = Boolean(activePlan);
  const crops = profile.primary_crops || [];
  // Cây đã lưu từ trước nhưng không còn trong danh mục vẫn hiện để người dùng bỏ chọn được
  const cropOptions = [...plants.map((p) => p.name), ...crops.filter((c) => !plants.some((p) => p.name === c))];

  const toggleCrop = (name: string) =>
    onChangeProfile({
      primary_crops: crops.includes(name) ? crops.filter((c) => c !== name) : [...crops, name].slice(0, MAX_CROPS),
    });

  return (
    <div className="p-4 text-xs space-y-4">
      <div className="space-y-1">
        <h2 className="text-sm font-semibold text-foreground">Thông tin chung của vườn</h2>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Điền một lần để Lavi khỏi hỏi lại mỗi khi bạn chat. Bỏ trống cũng được.
        </p>
      </div>

      {activePlan && (
        <div className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-2.5">
          <p className="text-[11px] leading-relaxed text-foreground">
            Bạn đang hỏi về kế hoạch <strong>{activePlan.title}</strong>, nên Lavi dùng thông tin của kế hoạch này, không dùng
            địa điểm và ngày thu hoạch ở dưới:
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]">
            <dt className="text-muted-foreground">Cây</dt>
            <dd>{activePlan.plant_name || 'Chưa có'}</dd>
            <dt className="text-muted-foreground">Địa điểm</dt>
            <dd>{activePlan.location || 'Chưa có'}</dd>
            <dt className="text-muted-foreground">Thu hoạch</dt>
            <dd>{activePlan.harvest_date ? formatDateDdMm(activePlan.harvest_date) : 'Chưa có'}</dd>
          </dl>
          {!activePlan.location && contextParams.location && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={filling}
              onClick={async () => {
                setFilling(true);
                try {
                  await onFillPlanLocation(activePlan, contextParams.location);
                } finally {
                  setFilling(false);
                }
              }}
              className="h-auto min-h-8 w-full whitespace-normal py-1 text-[11px]"
            >
              Dùng địa điểm vườn cho kế hoạch này ({contextParams.location})
            </Button>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="garden-location" className="text-xs font-medium flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-primary" />
          Vườn ở đâu?
        </Label>
        <LocationSelect
          id="garden-location"
          value={contextParams.location}
          disabled={locked}
          onChange={(location) => onChangeContext({ location })}
        />
        <p className="text-[11px] text-muted-foreground">Để xem dự báo mưa trước khi phun.</p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="garden-harvest" className="text-xs font-medium flex items-center gap-1.5">
          <Calendar className="w-3.5 h-3.5 text-primary" />
          Dự kiến thu hoạch ngày nào?
        </Label>
        <div className="flex gap-2">
          <Input
            id="garden-harvest"
            type="date"
            min={isoDateAfter(0)}
            max={isoDateAfter(3650)}
            value={contextParams.harvest_days_left === null ? '' : isoDateAfter(contextParams.harvest_days_left)}
            disabled={locked}
            onChange={(e) => onChangeContext({ harvest_days_left: daysUntil(e.target.value) })}
            className="h-8 text-xs bg-background"
          />
          {contextParams.harvest_days_left !== null && !locked && (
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
        {!locked && (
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
        )}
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
    </div>
  );
};
