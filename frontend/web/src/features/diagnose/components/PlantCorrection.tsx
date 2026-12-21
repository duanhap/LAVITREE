import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Sprout } from 'lucide-react';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import type { ClassGuide } from '../types';

/** Cách chữa của một mã bệnh, kèm cùng bệnh trên cây khác (GET /diagnose/class-guide/{code}). */
export const fetchClassGuide = async (classCode: string, harvestDays?: number | null): Promise<ClassGuide> => {
  const params = harvestDays === null || harvestDays === undefined ? {} : { harvest_days_left: harvestDays };
  const res = await apiClient.get<ClassGuide>(`/diagnose/class-guide/${encodeURIComponent(classCode)}`, { params });
  return res.data;
};

interface PlantCorrectionProps {
  classCode: string;
  plantName: string;
  /** Cây máy nhận ra lúc đầu, khi người dùng đã đổi cây. */
  correctedFrom?: string | null;
  harvestDays?: number | null;
  onPick: (guide: ClassGuide) => void;
}

/**
 * UAT 20/12 lỗi 5: ảnh lá cà chua đốm vòng ra "đốm vòng khoai tây" với 99,71%. Đúng bệnh, sai cây.
 * Cho người dùng chọn lại cây ngay ở trang kết quả, chỉ trong số cây có cùng bệnh này.
 */
export const PlantCorrection: React.FC<PlantCorrectionProps> = ({ classCode, plantName, correctedFrom, harvestDays, onPick }) => {
  const [loadingCode, setLoadingCode] = useState<string | null>(null);
  const { data } = useQuery({
    queryKey: ['diagnose-class-guide', classCode],
    queryFn: () => fetchClassGuide(classCode),
    enabled: !!classCode,
    staleTime: 10 * 60 * 1000,
  });

  const options = data?.other_plants ?? [];
  if (options.length === 0 && !correctedFrom) return null;

  const pick = async (code: string) => {
    setLoadingCode(code);
    try {
      onPick(await fetchClassGuide(code, harvestDays));
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoadingCode(null);
    }
  };

  return (
    <div className="rounded-xl border border-border bg-secondary/40 p-3 text-sm space-y-2">
      {correctedFrom && (
        <p className="text-foreground">
          Bạn đã đổi sang <strong>{plantName}</strong>. Máy nhận ra là {correctedFrom}. Lịch sử khám vẫn lưu kết quả của máy.
        </p>
      )}
      {options.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Sprout className="h-4 w-4 text-primary shrink-0" />
          <span className="text-muted-foreground">Không phải {plantName.toLowerCase()}? Lá này là:</span>
          {options.map((o) => (
            <Button
              key={o.class_code}
              type="button"
              size="sm"
              variant="outline"
              className="h-8"
              disabled={loadingCode !== null}
              onClick={() => pick(o.class_code)}
            >
              {loadingCode === o.class_code ? 'Đang đổi…' : o.plant_name}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
};

export default PlantCorrection;
