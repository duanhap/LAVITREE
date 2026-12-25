import ResultStatusBadge from './ResultStatusBadge';
import { formatConfidence, isPlantDoubt } from '../confidence';
import { singleClassOf } from '../plants';

/** Một dòng gọn dưới tên bệnh: nhãn trạng thái + "Máy chắc 82,01%" (UAT 22/12). Dùng chung trang Khám lá và Lịch sử. */
export function ResultConfidence({
  isOod,
  isUncertain,
  confusionGroup,
  confidence,
  plantScope,
  classCode,
}: {
  isOod?: boolean;
  isUncertain?: boolean;
  confusionGroup?: string | null;
  confidence?: number | null;
  /** UAT 22/12: người dùng chọn cây thì % chỉ tính trong các bệnh của cây đó, nói rõ để khỏi tưởng máy chắc tuyệt đối. */
  plantScope?: string | null;
  /** Cây máy chỉ biết một loại thì không ghi %, vì luôn là 100% */
  classCode?: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 pt-0.5">
      <ResultStatusBadge isOod={isOod} isUncertain={isUncertain} confusionGroup={confusionGroup} size="sm" />
      {isPlantDoubt(confidence, isUncertain) ? (
        <span className="text-sm text-muted-foreground">Ảnh giống lá của cây khác hơn</span>
      ) : singleClassOf(classCode) ? null : confidence != null && (
        <span className="text-sm text-muted-foreground">
          {plantScope ? `Giống nhất trong các bệnh của ${plantScope.toLowerCase()}` : 'Độ tin cậy của mô hình'} <span className={`ml-0.5 text-lg font-bold leading-none tabular-nums ${isUncertain ? 'text-amber-700 dark:text-amber-300' : 'text-primary'}`}>{formatConfidence(confidence)}</span>
        </span>
      )}
    </div>
  );
}
