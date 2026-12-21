import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Sprout } from 'lucide-react';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import type { ClassGuide, ClassOption, Top3Item } from '../types';
import { formatConfidence } from '../confidence';

/** Cách chữa của một mã bệnh, kèm cùng bệnh trên cây khác (GET /diagnose/class-guide/{code}). */
export const fetchClassGuide = async (classCode: string, harvestDays?: number | null): Promise<ClassGuide> => {
  const params = harvestDays === null || harvestDays === undefined ? {} : { harvest_days_left: harvestDays };
  const res = await apiClient.get<ClassGuide>(`/diagnose/class-guide/${encodeURIComponent(classCode)}`, { params });
  return res.data;
};

interface PlantCorrectionProps {
  classCode: string;
  plantName: string;
  diseaseName: string;
  /** Kết quả máy đưa ra lúc đầu, khi người dùng đã đổi. */
  machinePick?: ClassOption | null;
  /** Các bệnh máy cũng nghĩ tới (top-3 của máy). */
  top3?: Top3Item[];
  /** Lá khỏe: đổi cây không đổi lời khuyên nên bỏ nhóm "cùng bệnh, cây khác". */
  healthy?: boolean;
  harvestDays?: number | null;
  onPick: (guide: ClassGuide) => void;
}

/** Lấy cách chữa của một mã rồi đổi trang; dùng chung cho ô chọn và danh sách top-3. */
export function useClassPick(harvestDays: number | null | undefined, onPick: (guide: ClassGuide) => void) {
  const [loadingCode, setLoadingCode] = useState<string | null>(null);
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
  return { loadingCode, pick };
}

/**
 * UAT 20/12 lỗi 5: đúng bệnh, sai cây (cà chua ra khoai tây). UAT 22/12: sai cả cây lẫn bệnh (lá nho thối đen ra
 * đốm vòng khoai tây, nho nằm thứ 2 trong top-3). Ô chọn có 2 nhóm: bệnh khác máy cũng nghĩ tới, và cùng bệnh trên cây khác.
 * Chọn mục nào thì trang đổi sang cách xử lý và thuốc của mục đó; lịch sử vẫn lưu kết quả gốc của máy.
 */
export const PlantCorrection: React.FC<PlantCorrectionProps> = ({
  classCode, plantName, diseaseName, machinePick, top3 = [], healthy = false, harvestDays, onPick,
}) => {
  const { loadingCode, pick } = useClassPick(harvestDays, onPick);
  const { data } = useQuery({
    queryKey: ['diagnose-class-guide', classCode],
    queryFn: () => fetchClassGuide(classCode),
    enabled: !!classCode && !healthy,
    staleTime: 10 * 60 * 1000,
  });

  const otherPlants = healthy ? [] : (data?.other_plants ?? []);
  const otherDiseases = top3.filter((t) => t.class_code !== classCode);
  const showBack = !!machinePick && machinePick.class_code !== classCode && !otherDiseases.some((t) => t.class_code === machinePick.class_code);
  if (otherPlants.length === 0 && otherDiseases.length === 0 && !machinePick) return null;

  return (
    <div className="text-sm space-y-1.5">
      {machinePick && (
        <p className="text-foreground">
          Bạn đã đổi sang <strong>{diseaseName}</strong>
          {diseaseName.toLowerCase().includes(plantName.toLowerCase()) ? '' : ` (${plantName.toLowerCase()})`}. Máy nhận ra là {machinePick.disease_name}. Lịch sử khám vẫn lưu kết quả của máy.
        </p>
      )}
      {(otherPlants.length > 0 || otherDiseases.length > 0 || showBack) && (
        <label className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">
            <Sprout className="mr-1.5 inline h-4 w-4 align-[-3px] text-primary" />
            Không đúng? Chọn lại:
          </span>
          <select
            value=""
            disabled={loadingCode !== null}
            onChange={(e) => e.target.value && void pick(e.target.value)}
            className="h-8 max-w-full rounded-md border border-border bg-background px-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
          >
            <option value="">{loadingCode ? 'Đang đổi…' : 'Chọn bệnh hoặc cây'}</option>
            {showBack && machinePick && (
              <option value={machinePick.class_code}>Kết quả máy: {machinePick.disease_name}</option>
            )}
            {otherDiseases.length > 0 && (
              <optgroup label="Bệnh khác máy cũng nghĩ tới">
                {otherDiseases.map((t) => (
                  <option key={t.class_code} value={t.class_code}>
                    {t.disease_name} ({formatConfidence(t.confidence)}){t.class_code === machinePick?.class_code ? ' – kết quả máy' : ''}
                  </option>
                ))}
              </optgroup>
            )}
            {otherPlants.length > 0 && (
              <optgroup label="Cùng bệnh này, trên cây khác">
                {otherPlants.map((o) => (
                  <option key={o.class_code} value={o.class_code}>
                    {o.plant_name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
      )}
    </div>
  );
};

export default PlantCorrection;
