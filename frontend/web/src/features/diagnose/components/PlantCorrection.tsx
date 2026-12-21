import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Sprout } from 'lucide-react';
import apiClient, { getErrorMessage } from '@/lib/api-client';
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
    <div className="text-sm space-y-1.5">
      {correctedFrom && (
        <p className="text-foreground">
          Bạn đã đổi sang <strong>{plantName}</strong>. Máy nhận ra là {correctedFrom}. Lịch sử khám vẫn lưu kết quả của máy.
        </p>
      )}
      {/* UAT 22/12: 13 nút cây làm trang dài; gom vào một ô chọn. Chọn cây khác thì trang đổi sang cách xử lý
          và thuốc của cùng bệnh đó trên cây được chọn (bệnh vẫn là bệnh máy đoán). */}
      {options.length > 0 && (
        <label className="flex flex-wrap items-center gap-2">
          <Sprout className="h-4 w-4 shrink-0 text-primary" />
          <span className="text-muted-foreground">Không phải {plantName.toLowerCase()}? Chọn đúng cây để xem cách xử lý cho cây đó:</span>
          <select
            value=""
            disabled={loadingCode !== null}
            onChange={(e) => e.target.value && void pick(e.target.value)}
            className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
          >
            <option value="">{loadingCode ? 'Đang đổi…' : 'Chọn cây'}</option>
            {options.map((o) => (
              <option key={o.class_code} value={o.class_code}>
                {o.plant_name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
};

export default PlantCorrection;
