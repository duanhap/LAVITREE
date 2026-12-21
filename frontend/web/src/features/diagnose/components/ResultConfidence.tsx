import ResultStatusBadge from './ResultStatusBadge';
import { formatConfidence } from '../confidence';

/** Một dòng gọn dưới tên bệnh: nhãn trạng thái + "Máy chắc 82,01%" (UAT 22/12). Dùng chung trang Khám lá và Lịch sử. */
export function ResultConfidence({
  isOod,
  isUncertain,
  confusionGroup,
  confidence,
}: {
  isOod?: boolean;
  isUncertain?: boolean;
  confusionGroup?: string | null;
  confidence?: number | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 pt-0.5">
      <ResultStatusBadge isOod={isOod} isUncertain={isUncertain} confusionGroup={confusionGroup} size="sm" />
      {confidence != null && (
        <span className="text-xs text-muted-foreground">
          Độ tin cậy của mô hình <span className="font-bold tabular-nums text-primary">{formatConfidence(confidence)}</span>
        </span>
      )}
    </div>
  );
}
