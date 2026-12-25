import React, { useId, useMemo, useState } from 'react';
import { CheckCircle2, CircleHelp, PencilLine, Search, XCircle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useDiseaseOptions } from '@/features/admin/hooks/useDiseaseOptions';
import { catalogMatch, searchDiseases } from '@/features/admin/vision/visionUtils';

export type ExpertVerdict = 'CORRECT' | 'INCORRECT' | 'INCONCLUSIVE';

const OPTIONS: Array<{ value: ExpertVerdict; label: string; hint: string; icon: React.ElementType; active: string }> = [
  {
    value: 'CORRECT',
    label: 'Model đúng',
    hint: 'Bệnh model đoán là đúng',
    icon: CheckCircle2,
    active: 'border-status-ok bg-status-ok-bg text-status-ok',
  },
  {
    value: 'INCORRECT',
    label: 'Model sai',
    hint: 'Chọn bệnh đúng bên dưới',
    icon: XCircle,
    active: 'border-destructive bg-status-uncertain-bg text-status-uncertain',
  },
  {
    value: 'INCONCLUSIVE',
    label: 'Chưa kết luận được',
    hint: 'Ảnh chưa đủ để kết luận',
    icon: CircleHelp,
    active: 'border-status-confusion bg-status-confusion-bg text-status-confusion',
  },
];

/** Bệnh tự nhập khi danh mục chưa có. */
export interface OtherDisease {
  plant: string;
  disease: string;
}

interface ExpertVerdictPickerProps {
  /** Mã lớp model đã đoán (bị loại khỏi danh sách "bệnh đúng"). */
  predictedClassCode: string;
  predictedLabel: string;
  verdict: ExpertVerdict | null;
  diseaseId: number | null;
  onVerdictChange: (v: ExpertVerdict | null) => void;
  onDiseaseChange: (id: number | null) => void;
  /** Khác null: đang tự nhập bệnh ngoài danh mục. */
  other: OtherDisease | null;
  onOtherChange: (other: OtherDisease | null) => void;
  /** Lỗi hiển thị dưới ô chọn bệnh (ví dụ chưa chọn bệnh khi Model sai). */
  diseaseError?: string | null;
}

/**
 * Kết luận của chuyên gia về kết quả model (TASK-44): 3 lựa chọn dạng radio, chọn "Model sai" thì hiện
 * ô tìm bệnh đúng theo tên tiếng Việt (gõ không dấu cũng được). Không bắt buộc: bấm lại lựa chọn đang chọn để bỏ.
 */
export const ExpertVerdictPicker: React.FC<ExpertVerdictPickerProps> = ({
  predictedClassCode,
  predictedLabel,
  verdict,
  diseaseId,
  onVerdictChange,
  onDiseaseChange,
  other,
  onOtherChange,
  diseaseError,
}) => {
  const { diseases, loading } = useDiseaseOptions();
  const [query, setQuery] = useState('');
  const groupId = useId();
  const listId = useId();
  const matches = useMemo(() => searchDiseases(diseases, query, predictedClassCode, 40), [diseases, query, predictedClassCode]);
  const selected = diseases.find((d) => d.id === diseaseId) ?? null;
  const inCatalog = useMemo(() => (other ? catalogMatch(diseases, other, predictedClassCode) : null), [diseases, other, predictedClassCode]);

  return (
    <fieldset className="space-y-2">
      <legend id={groupId} className="mb-1 font-semibold">
        Kết quả của model có đúng không?{' '}
        <span className="font-normal text-muted-foreground">(model đoán: {predictedLabel})</span>
      </legend>
      <div role="radiogroup" aria-labelledby={groupId} className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
        {OPTIONS.map((o) => {
          const Icon = o.icon;
          const checked = verdict === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => onVerdictChange(checked ? null : o.value)}
              className={cn(
                'flex items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                checked ? o.active : 'border-border bg-card text-foreground hover:bg-muted/60',
              )}
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-xs font-semibold">{o.label}</span>
                <span className={cn('block text-[11px]', checked ? 'opacity-90' : 'text-muted-foreground')}>{o.hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      {verdict === 'INCORRECT' && (
        <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-2.5">
          <label htmlFor={other ? `${listId}-plant` : `${listId}-search`} className="block font-semibold">
            Bệnh đúng theo chuyên gia *
          </label>
          {other && (
            <div className="space-y-2">
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  id={`${listId}-plant`}
                  value={other.plant}
                  maxLength={80}
                  onChange={(e) => onOtherChange({ ...other, plant: e.target.value })}
                  placeholder="Tên cây, ví dụ: Bưởi"
                  aria-label="Tên cây"
                  className="h-9 text-xs"
                  autoComplete="off"
                />
                <Input
                  value={other.disease}
                  maxLength={150}
                  onChange={(e) => onOtherChange({ ...other, disease: e.target.value })}
                  placeholder="Tên bệnh, ví dụ: Bệnh ghẻ sẹo"
                  aria-label="Tên bệnh"
                  className="h-9 text-xs"
                  autoComplete="off"
                />
              </div>
              {inCatalog && (
                <p className="text-[11px] text-foreground">
                  Danh mục đã có bệnh này.{' '}
                  <button
                    type="button"
                    className="font-semibold text-primary hover:underline"
                    onClick={() => {
                      onOtherChange(null);
                      onDiseaseChange(inCatalog.id);
                    }}
                  >
                    Chọn {inCatalog.commonNameVi} · {inCatalog.plantName}
                  </button>
                </p>
              )}
              <p className="text-[11px] text-muted-foreground">
                Nông dân sẽ thấy tên bệnh này và lời dặn của bạn. Hệ thống chưa có thuốc hay cách chữa cho bệnh này, nên hãy ghi rõ cách xử lý bên dưới.
              </p>
              <button type="button" className="text-[11px] font-semibold text-primary hover:underline" onClick={() => onOtherChange(null)}>
                Quay lại danh sách bệnh
              </button>
            </div>
          )}
          {selected && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-primary/40 bg-card px-2 py-1.5">
              <span className="min-w-0 truncate">
                <strong>{selected.commonNameVi}</strong> <span className="text-muted-foreground">· {selected.plantName}</span>
              </span>
              <button type="button" className="shrink-0 text-[11px] font-semibold text-primary hover:underline" onClick={() => onDiseaseChange(null)}>
                Đổi
              </button>
            </div>
          )}
          {!selected && !other && (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  id={`${listId}-search`}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Gõ tên bệnh hoặc tên cây, ví dụ: moc suong ca chua"
                  className="h-8 pl-7 text-xs"
                  aria-controls={listId}
                  autoComplete="off"
                />
              </div>
              <ul id={listId} role="listbox" aria-label="Danh sách bệnh" className="max-h-40 overflow-y-auto rounded-md border border-border bg-card">
                {loading && <li className="px-2 py-1.5 text-muted-foreground">Đang tải danh mục bệnh…</li>}
                {!loading && matches.length === 0 && <li className="px-2 py-1.5 text-muted-foreground">Không tìm thấy bệnh phù hợp</li>}
                {matches.map((d) => (
                  <li key={d.id} role="option" aria-selected={false}>
                    <button
                      type="button"
                      onClick={() => {
                        onDiseaseChange(d.id);
                        setQuery('');
                      }}
                      className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
                    >
                      <span className="min-w-0 truncate font-medium">{d.commonNameVi}</span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">{d.plantName}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="flex min-h-9 w-full items-center gap-1.5 rounded-md border border-dashed border-border bg-card px-2 py-1.5 text-left font-semibold text-primary hover:bg-muted/60"
                onClick={() => {
                  onOtherChange({ plant: '', disease: query.trim() });
                  setQuery('');
                }}
              >
                <PencilLine className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Bệnh khác, không có trong danh sách
              </button>
            </>
          )}
          {diseaseError && (
            <p role="alert" className="text-[11px] font-medium text-destructive">
              {diseaseError}
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
};

export default ExpertVerdictPicker;
