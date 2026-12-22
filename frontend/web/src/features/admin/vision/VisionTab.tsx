import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Inbox } from 'lucide-react';
import { getErrorMessage } from '@/lib/api-client';
import AlertBanner from '@/features/admin/monitoring/AlertBanner';
import { useVisionAlerts, useVisionStats } from './hooks';
import { VisionKpis, VisionTechnicalKpis, VisionServiceStatus } from './VisionKpis';
import {
  ClassAccuracyChart,
  ClassDistributionChart,
  ConfidenceHistogram,
  ConfusionTable,
  MedianConfidenceChart,
  OutcomeChart,
  VisionLatencyChart,
  toVisionRows,
} from './VisionCharts';

/**
 * Tab "Nhận diện ảnh" của trang Quan sát AI (TASK-44): dải cảnh báo → trạng thái dịch vụ → KPI →
 * kết quả, thời gian chờ, độ tự tin, phân bố lớp → độ chính xác & bảng nhầm lẫn → chỉ số kỹ thuật (đóng sẵn).
 */
export const VisionTab: React.FC<{ hours: number }> = ({ hours }) => {
  const stats = useVisionStats(hours);
  const alerts = useVisionAlerts();
  const rows = useMemo(() => toVisionRows(stats.data), [stats.data]);
  const data = stats.data;
  const error = stats.isError ? `Không tải được số liệu nhận diện ảnh: ${getErrorMessage(stats.error)}` : null;
  const base = { data, loading: stats.isLoading, error, onRetry: () => void stats.refetch() };
  const empty = !stats.isLoading && !stats.isError && data?.kpis.requests === 0;
  const health = alerts.data?.health ?? data?.health;

  return (
    <div className="space-y-3">
      <AlertBanner
        alerts={alerts.data?.alerts}
        loading={alerts.isLoading}
        error={alerts.isError}
        updatedAt={alerts.dataUpdatedAt}
        storageKey="lavi.monitor.vision.alerts"
        tracesLabel="Xem biểu đồ"
      />

      <VisionServiceStatus health={health} loading={stats.isLoading && alerts.isLoading} />

      {empty && (
        <div className="flex items-start gap-3 rounded-xl border border-dashed border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          <Inbox className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <p className="font-medium text-foreground">Chưa có lượt chẩn đoán ảnh nào trong khoảng này</p>
            <p className="text-xs">
              Mỗi lần nông dân (kể cả khách) gửi ảnh lá, Core ghi một dòng log metadata (không lưu ảnh). Biểu đồ và cảnh báo tự
              cập nhật mỗi 60 giây. Thử chọn khoảng thời gian dài hơn.
            </p>
          </div>
        </div>
      )}

      <VisionKpis data={data} />

      <div className="grid gap-4 lg:grid-cols-2">
        <OutcomeChart {...base} rows={rows} />
        <VisionLatencyChart {...base} rows={rows} />
        <ConfidenceHistogram {...base} />
        <ClassDistributionChart {...base} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ClassAccuracyChart {...base} />
        <ConfusionTable {...base} />
      </div>

      <details className="group rounded-xl border border-border bg-card">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
          <span>
            Chỉ số kỹ thuật
            <span className="ml-2 text-xs font-normal text-muted-foreground">tốc độ model, độ tự tin theo thời gian, tỷ lệ khách</span>
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="space-y-4 border-t border-border p-4">
          <VisionTechnicalKpis data={data} />
          <MedianConfidenceChart {...base} rows={rows} />
        </div>
      </details>

      <p className="text-[11px] text-muted-foreground">
        Độ chính xác dựa trên kết luận Đúng/Sai của chuyên gia trong mục{' '}
        <Link to="/admin/escalations" className="font-medium text-primary underline-offset-2 hover:underline">
          Ca chuyên gia
        </Link>
        . Log giữ 90 ngày, chỉ có metadata (kết quả, độ tin cậy, thời gian), không có ảnh hay thông tin cá nhân.
      </p>
    </div>
  );
};

export default VisionTab;
