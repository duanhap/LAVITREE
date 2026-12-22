import React from 'react';
import { Activity, CheckCircle2, Clock, Cpu, Gauge, HelpCircle, ImageOff, ShieldCheck, TriangleAlert, UserRound } from 'lucide-react';
import { KpiTile } from '@/features/admin/monitoring/MonitoringKpis';
import { formatMs } from '@/features/admin/monitoring/monitoringUtils';
import { cn } from '@/lib/utils';
import type { VisionHealth, VisionStats } from './types';
import { accuracyView, expertWindowLabel, formatConfidence, formatRate, healthView } from './visionUtils';

const STATE_STYLE = {
  ok: 'border-status-ok/30 bg-status-ok-bg text-status-ok',
  not_loaded: 'border-destructive/30 bg-status-uncertain-bg text-status-uncertain',
  down: 'border-destructive/30 bg-status-uncertain-bg text-status-uncertain',
  unknown: 'border-border bg-muted/50 text-muted-foreground',
} as const;

/** Thẻ trạng thái dịch vụ: model đã nạp (xanh/đỏ), phiên bản model, ngưỡng OOD ("Đang tắt" khi null). */
export const VisionServiceStatus: React.FC<{ health: VisionHealth | undefined; loading: boolean }> = ({ health, loading }) => {
  if (loading && !health) return <div className="h-9 animate-pulse rounded-lg bg-muted/70" aria-hidden="true" />;
  const v = healthView(health);
  const Icon = v.state === 'ok' ? CheckCircle2 : v.state === 'unknown' ? HelpCircle : TriangleAlert;
  return (
    <div
      role="status"
      aria-label="Trạng thái dịch vụ nhận diện ảnh"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-border bg-card px-3 py-1.5 text-xs"
    >
      <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-semibold', STATE_STYLE[v.state])}>
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        {v.label}
      </span>
      <span className="text-muted-foreground">
        Phiên bản model <span className="font-mono font-semibold text-foreground">{v.modelVersion}</span>
      </span>
      <span className="text-muted-foreground">
        Ngưỡng OOD{' '}
        <span className={cn('font-semibold tabular-nums', v.oodThreshold === 'Đang tắt' ? 'text-status-confusion' : 'text-foreground')}>
          {v.oodThreshold}
        </span>
      </span>
      <span className="hidden text-muted-foreground sm:inline">
        Số lớp <span className="font-semibold tabular-nums text-foreground">{v.numClasses}</span>
      </span>
      {health?.reachable && health.latency_ms !== null && (
        <span className="hidden text-muted-foreground md:inline">/health {formatMs(health.latency_ms)}</span>
      )}
    </div>
  );
};

/** 5 số cần nhìn mỗi ngày. Số chỉ dùng khi tìm nguyên nhân nằm ở `VisionTechnicalKpis`. */
export const VisionKpis: React.FC<{ data: VisionStats | undefined }> = ({ data }) => {
  const k = data?.kpis;
  const acc = accuracyView(data?.expert_accuracy);
  const slo = data?.slo_latency_ms ?? 5000;
  const versions = k?.model_versions ?? [];
  const outcomes = k?.outcomes;
  const sysErrors = outcomes ? outcomes.ai_unavailable + outcomes.storage_error + outcomes.internal_error : 0;
  return (
    <div role="group" aria-label="Chỉ số chính nhận diện ảnh" className="grid grid-cols-2 gap-3 lg:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1">
      <KpiTile
        label="Lượt chẩn đoán"
        icon={Activity}
        value={k ? k.requests.toLocaleString('vi-VN') : '—'}
        sub={
          versions.length > 1
            ? `${versions.length} phiên bản model`
            : versions.length === 1
              ? `model ${versions[0].model_version}`
              : `${data?.hours ?? '—'} giờ qua`
        }
        title={versions.map((v) => `${v.model_version}: ${v.requests} lượt`).join('\n') || undefined}
      />
      <KpiTile
        label="Chắc chắn"
        icon={ShieldCheck}
        value={formatRate(k?.confident_rate_pct)}
        sub={`Chưa chắc ${formatRate(k?.uncertain_rate_pct)} · không phải lá ${formatRate(k?.ood_rate_pct)}`}
        title={`Chắc chắn: model tự tin từ ${formatConfidence(data?.uncertainty_threshold ?? 0.9)} trở lên. Phần còn lại là chưa chắc, không phải lá, ảnh hỏng hoặc lỗi.`}
      />
      <KpiTile
        label="Nông dân chờ (P95)"
        icon={Clock}
        value={<span className={(k?.total_p95_ms ?? 0) > slo ? 'text-destructive' : undefined}>{formatMs(k?.total_p95_ms)}</span>}
        sub={`Một nửa chờ dưới ${formatMs(k?.total_p50_ms)} · mục tiêu ${formatMs(slo)}`}
        title={`Đo ở Core, từ lúc nhận ảnh đến lúc trả kết quả. SLO ${formatMs(slo)}.`}
      />
      <KpiTile
        label="Lỗi hệ thống"
        icon={TriangleAlert}
        value={formatRate(k?.error_rate_pct)}
        tone={(k?.error_rate_pct ?? 0) > 5 ? 'bad' : 'default'}
        sub={`${sysErrors} lượt · ảnh không hợp lệ ${formatRate(k?.invalid_image_rate_pct)}`}
        title="Lỗi hệ thống = ai-service không trả lời + lỗi lưu ảnh + lỗi nội bộ. Ảnh không hợp lệ (400/422) không tính là lỗi hệ thống."
      />
      <KpiTile
        label={`Đúng theo chuyên gia (${expertWindowLabel(data?.expert_accuracy)})`}
        icon={CheckCircle2}
        value={acc.empty ? <span className="text-sm font-medium text-muted-foreground">Chưa có ca</span> : acc.value}
        tone={acc.tone}
        sub={
          acc.lowSample ? (
            <span className="font-medium text-status-confusion">{acc.sub} · mẫu ít</span>
          ) : acc.empty ? (
            'cần chuyên gia đánh dấu Đúng/Sai'
          ) : (
            acc.sub
          )
        }
        title={acc.note ?? `Đúng / (đúng + sai), trên các ca chuyên gia kết luận trong ${expertWindowLabel(data?.expert_accuracy)} qua (tối thiểu 30 ngày vì số ca ít). Cùng số với biểu đồ Độ chính xác theo lớp.`}
      />
    </div>
  );
};

/** Số kỹ thuật, chỉ cần khi đang tìm nguyên nhân. */
export const VisionTechnicalKpis: React.FC<{ data: VisionStats | undefined }> = ({ data }) => {
  const k = data?.kpis;
  const outcomes = k?.outcomes;
  return (
    <div role="group" aria-label="Chỉ số kỹ thuật nhận diện ảnh" className="grid grid-cols-2 gap-3 lg:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1">
      <KpiTile
        label="Chưa chắc chắn"
        icon={HelpCircle}
        value={formatRate(k?.uncertain_rate_pct)}
        tone={(k?.uncertain_rate_pct ?? 0) > 30 ? 'bad' : 'default'}
        sub={`${outcomes?.uncertain ?? 0} lượt · ${formatRate(k?.uncertain_of_recognized_pct)} kết quả nhận diện`}
        title="Tỷ lệ trên mọi lượt chẩn đoán. Số sau là tỷ lệ trên các kết quả nhận diện được (chắc chắn + chưa chắc chắn), cũng là phần dưới ngưỡng của biểu đồ Model tự tin tới đâu."
      />
      <KpiTile
        label="Không phải lá (OOD)"
        icon={ImageOff}
        value={formatRate(k?.ood_rate_pct)}
        tone={(k?.ood_rate_pct ?? 0) > 30 ? 'bad' : 'default'}
        sub={`Ảnh ít lá ${formatRate(k?.low_vegetation_rate_pct)}`}
        title={`Ảnh ít lá: tỷ lệ thực vật < ${formatConfidence(data?.low_vegetation_threshold ?? 0.05)}, trên các ảnh ai-service có đo`}
      />
      <KpiTile
        label="Riêng model (P95)"
        icon={Cpu}
        value={formatMs(k?.inference_p95_ms)}
        sub={`P50 ${formatMs(k?.inference_p50_ms)} · do ai-service báo`}
      />
      <KpiTile
        label="Độ tự tin trung vị"
        icon={Gauge}
        value={formatConfidence(k?.median_confidence)}
        sub="trên kết quả nhận diện được"
      />
      <KpiTile label="Khách chưa đăng nhập" icon={UserRound} value={formatRate(k?.guest_share_pct)} sub="tỷ lệ lượt của khách" />
    </div>
  );
};
