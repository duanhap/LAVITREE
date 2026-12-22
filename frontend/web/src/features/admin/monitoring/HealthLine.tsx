import React from 'react';
import { CheckCircle2, TriangleAlert } from 'lucide-react';
import type { ObservabilitySummary } from '@/features/admin/observability/types';
import type { MonitoringKpiFields } from './types';
import { healthFindings, qualityRows } from './monitoringUtils';

const windowLabel = (hours: number) => (hours > 48 ? `${Math.round(hours / 24)} ngày qua` : `${hours} giờ qua`);

/** Một câu kết luận ở đầu trang: hệ thống ổn hay hỏng ở đâu, bấm để tới đúng biểu đồ. */
export const HealthLine: React.FC<{ summary: ObservabilitySummary }> = ({ summary }) => {
  const kpis = summary.kpis as ObservabilitySummary['kpis'] & MonitoringKpiFields;
  if (kpis.total_requests === 0) return null;
  const findings = healthFindings({
    requests: kpis.total_requests,
    errorRatePct: kpis.error_rate_pct ?? null,
    ttftP50Ms: kpis.ttft_p50_ms ?? null,
    targetMs: summary.slo?.target_latency_ms ?? null,
    tools: summary.tool_latency ?? [],
    failedQuality: summary.quality ? qualityRows(summary.quality).filter((r) => r.ok === false).map((r) => r.label) : [],
  });

  if (findings.length === 0) {
    return (
      <p className="flex items-center gap-2 text-sm font-medium text-status-ok">
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> Lavi đang chạy ổn trong khoảng này.
      </p>
    );
  }
  return (
    <div className="rounded-xl border border-status-confusion/40 bg-status-confusion-bg px-4 py-3 text-sm text-status-confusion">
      <p className="flex items-center gap-2 font-semibold">
        <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" /> {windowLabel(summary.window_hours)} có {findings.length} chỗ cần xem
      </p>
      <ul className="mt-1.5 space-y-1">
        {findings.map((f) => (
          <li key={f.key}>
            <button
              type="button"
              className="rounded-sm text-left underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => document.getElementById(f.target)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
            >
              {f.text[0].toUpperCase() + f.text.slice(1)} <span className="whitespace-nowrap font-medium">→ xem biểu đồ</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default HealthLine;
