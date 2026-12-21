import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Activity, Check, Link2, Loader2, Sprout, X } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/format';
import { getErrorMessage } from '@/lib/api-client';
import { fetchCarePlans } from '@/features/carePlans/carePlanApi';
import type { CarePlanMismatch } from '../types';
import {
  fetchCarePlanTimeline,
  updateDiagnosisRecovery,
} from '../recoveryApi';
import { filterRecoveryStatusOptions, isViralDisease } from '../recoveryHelpers';

interface RecoveryLinkCardProps {
  diagnosisId: string;
  plantName: string;
  classCode: string;
  carePlanId?: string | null;
  carePlanTitle?: string | null;
  carePlanWarning?: string | null;
  carePlanMismatch?: CarePlanMismatch | null;
  recoveryStatus?: string | null;
  onDismissMismatch?: () => void;
  onUpdated?: (next: {
    care_plan_id: string | null;
    care_plan_title: string | null;
    recovery_status: string | null;
  }) => void;
}

/**
 * TASK-73 Phần 2: Cho phép người dùng tự gắn ca khám vào kế hoạch (gợi ý cùng loài cây)
 * và tự chọn tình trạng hồi phục. Không tự kết luận "Đã khỏi" từ 1 ảnh lá khỏe.
 */
export const RecoveryLinkCard: React.FC<RecoveryLinkCardProps> = ({
  diagnosisId,
  plantName,
  classCode,
  carePlanId,
  carePlanTitle,
  carePlanWarning,
  carePlanMismatch,
  recoveryStatus,
  onDismissMismatch,
  onUpdated,
}) => {
  const queryClient = useQueryClient();
  // UAT 22/12: chưa gắn vườn thì chỉ hiện một dòng, bấm mới mở (đỡ rối cho người chỉ muốn xem bệnh)
  const [expanded, setExpanded] = useState(Boolean(carePlanId));
  const [saving, setSaving] = useState(false);
  const isHealthy = classCode.endsWith('___healthy');
  const isViral = isViralDisease(classCode);
  const statusOptions = filterRecoveryStatusOptions(Boolean(carePlanId), isViral);

  const plansQuery = useQuery({
    queryKey: ['carePlans', 'ACTIVE'],
    queryFn: () => fetchCarePlans('ACTIVE'),
    staleTime: 60_000,
  });

  const timelineQuery = useQuery({
    queryKey: ['carePlans', 'timeline', carePlanId],
    queryFn: () => fetchCarePlanTimeline(carePlanId as string),
    enabled: Boolean(carePlanId),
    staleTime: 30_000,
  });

  const sortedPlans = useMemo(() => {
    const all = plansQuery.data ?? [];
    const target = plantName.trim().toLowerCase();
    return [...all].sort((a, b) => {
      const aMatch = (a.plant_name || '').trim().toLowerCase() === target ? 0 : 1;
      const bMatch = (b.plant_name || '').trim().toLowerCase() === target ? 0 : 1;
      return aMatch - bMatch;
    });
  }, [plansQuery.data, plantName]);

  const firstDiagnosis = timelineQuery.data?.diagnoses?.[0] ?? null;
  const currentDiagnosis =
    timelineQuery.data?.diagnoses?.find((d) => d.id === diagnosisId) ?? null;
  const showBeforeAfter =
    Boolean(carePlanId) &&
    Boolean(firstDiagnosis) &&
    Boolean(currentDiagnosis) &&
    firstDiagnosis!.id !== currentDiagnosis!.id;
  // UAT2-18: lần khám đầu chưa chữa gì nên chưa hỏi "đã đỡ chưa"; chỉ hỏi khi đây là lần chụp lại trong kế hoạch
  // (hoặc người dùng đã từng chọn nhãn, để còn bỏ nhãn được)
  const canRateRecovery = showBeforeAfter || Boolean(recoveryStatus);

  const handleSelectPlan = async (nextPlanId: string | null) => {
    setSaving(true);
    try {
      const res = await updateDiagnosisRecovery(diagnosisId, {
        ...(nextPlanId ? { care_plan_id: nextPlanId } : { clear_care_plan_id: true }),
      });
      onUpdated?.(res);
      void queryClient.invalidateQueries({ queryKey: ['carePlans'] });
      toast.success(nextPlanId ? 'Đã gắn ca khám vào kế hoạch.' : 'Đã gỡ ca khám khỏi kế hoạch.');
    } catch (err) {
      toast.error(getErrorMessage(err) || 'Chưa cập nhật được liên kết kế hoạch. Vui lòng thử lại.');
    } finally {
      setSaving(false);
    }
  };

  const handleSelectStatus = async (nextStatus: string | null) => {
    setSaving(true);
    try {
      const res = await updateDiagnosisRecovery(diagnosisId, {
        ...(nextStatus ? { recovery_status: nextStatus } : { clear_recovery_status: true }),
      });
      onUpdated?.(res);
      void queryClient.invalidateQueries({ queryKey: ['carePlans'] });
      toast.success('Đã cập nhật tình trạng cây.');
    } catch (err) {
      toast.error(getErrorMessage(err) || 'Chưa lưu được tình trạng theo dõi. Vui lòng thử lại.');
    } finally {
      setSaving(false);
    }
  };

  if (!expanded && !carePlanId) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="flex w-full items-center gap-2 rounded-xl border border-dashed border-border bg-card px-4 py-3 text-left text-xs text-muted-foreground hover:border-primary/40 hover:text-foreground"
      >
        <Sprout className="h-4 w-4 shrink-0 text-primary" />
        <span className="flex-1">Muốn Lavi nhắc hỏi cây đã đỡ chưa? Gắn ca này vào vườn của bạn.</span>
        <span className="font-semibold text-primary">Gắn vào vườn</span>
      </button>
    );
  }

  return (
    <Card className="border-border bg-card shadow-2xs">
      <CardHeader className="pb-2 pt-4 px-4 sm:px-5">
        <CardTitle className="flex items-center justify-between gap-2 text-sm font-bold text-foreground">
          <span className="flex items-center gap-2">
            <Sprout className="h-4 w-4 text-primary shrink-0" />
            <span>Theo dõi bệnh của cây</span>
          </span>
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />}
        </CardTitle>
      </CardHeader>

      <CardContent className="px-4 pb-4 sm:px-5 space-y-4 text-xs">
        {/* 1. Chọn kế hoạch */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-muted-foreground">
              Đây là cây trong kế hoạch nào?
            </span>
            {carePlanId && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSelectPlan(null)}
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-destructive cursor-pointer"
              >
                <X className="h-3 w-3" /> Gỡ khỏi kế hoạch
              </button>
            )}
          </div>

          {plansQuery.isLoading ? (
            <div className="h-8 rounded-lg bg-muted/50 animate-pulse" />
          ) : sortedPlans.length === 0 ? (
            <p className="text-muted-foreground">
              Bạn chưa có kế hoạch chăm vườn nào đang chạy. Tạo kế hoạch ở mục <strong>Vườn của tôi</strong> để theo dõi lâu dài.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {sortedPlans.map((p) => {
                const selected = p.id === carePlanId;
                const samePlant =
                  (p.plant_name || '').trim().toLowerCase() === plantName.trim().toLowerCase();
                return (
                  <Button
                    key={p.id}
                    type="button"
                    size="sm"
                    variant={selected ? 'default' : 'outline'}
                    disabled={saving}
                    onClick={() => handleSelectPlan(selected ? null : p.id)}
                    className="h-8 text-xs gap-1.5"
                  >
                    {selected ? <Check className="h-3 w-3" /> : <Link2 className="h-3 w-3" />}
                    <span>{p.title}</span>
                    {samePlant && !selected && (
                      <Badge variant="secondary" className="text-[10px] px-1 py-0">
                        Cùng loại cây
                      </Badge>
                    )}
                  </Button>
                );
              })}
            </div>
          )}

          {carePlanId && carePlanTitle && (
            <p className="text-[11px] text-primary font-medium">
              Đang gắn với kế hoạch: {carePlanTitle}
            </p>
          )}
          {carePlanWarning && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300/70 bg-amber-50/70 dark:bg-amber-950/20 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600" />
              <span>{carePlanWarning}</span>
            </div>
          )}
          {carePlanMismatch && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/80 dark:bg-amber-950/25 p-3 space-y-2">
              <p className="text-xs font-medium text-amber-950 dark:text-amber-100">
                Ảnh có vẻ là <strong>{carePlanMismatch.detected_plant_name}</strong>, vẫn gắn vào kế hoạch{' '}
                <strong>{carePlanMismatch.plan_title}</strong> ({carePlanMismatch.plan_plant_name})?
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="default"
                  disabled={saving}
                  onClick={async () => {
                    await handleSelectPlan(carePlanMismatch.plan_id);
                    onDismissMismatch?.();
                  }}
                  className="h-7 px-3 text-xs cursor-pointer"
                >
                  Vẫn gắn
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => onDismissMismatch?.()}
                  className="h-7 px-3 text-xs cursor-pointer"
                >
                  Không gắn
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* 2. Tình trạng do người dùng chọn */}
        {!isHealthy && !canRateRecovery ? (
          <p className="border-t border-border/60 pt-3 text-sm text-muted-foreground leading-relaxed">
            Chữa được vài ngày thì bạn chụp lại lá{carePlanId ? '' : ' và gắn vào cùng một kế hoạch'}. Lúc đó Lavi sẽ hỏi cây đã đỡ chưa.
          </p>
        ) : !isHealthy ? (
          <div className="space-y-2 border-t border-border/60 pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-muted-foreground">
                Tình trạng hiện tại (bạn tự đánh giá):
              </span>
              {recoveryStatus && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSelectStatus(null)}
                  className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Bỏ nhãn
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {statusOptions.map((opt) => {
                const active = recoveryStatus === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={saving}
                    onClick={() => handleSelectStatus(active ? null : opt)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer',
                      active
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-foreground hover:bg-muted'
                    )}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
            {!carePlanId && (
              <p className="text-[11px] text-muted-foreground">
                Gắn vào một kế hoạch để theo dõi.
              </p>
            )}
            {isViral && (
              <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                Bệnh này không có thuốc chữa, theo dõi để tránh lây.
              </p>
            )}
            <p className="text-xs text-muted-foreground leading-relaxed">
              Đã đỡ: vết cũ khô, không lan thêm.{' '}
              {!isViral && 'Đã khỏi: lá mới sạch, cả vườn không có vết mới. '}
              Bị lại: lá mới lại có vết.
            </p>
          </div>
        ) : (
          <p className="border-t border-border/60 pt-3 text-[11px] text-muted-foreground">
            Ảnh lá khỏe — hệ thống không tự đánh dấu cây khỏi bệnh từ một lần chụp.
          </p>
        )}

        {/* 3. So sánh ảnh lần đầu & lần này nếu kế hoạch đã có >= 2 lần khám */}
        {showBeforeAfter && firstDiagnosis && currentDiagnosis && (
          <div className="space-y-2 border-t border-border/60 pt-3">
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
              <Activity className="h-3.5 w-3.5 text-primary" />
              <span>So sánh ảnh lần đầu và lần này</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-border p-2 space-y-1.5 bg-muted/20">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-foreground">Lần đầu</span>
                  <span className="text-muted-foreground">{formatDate(firstDiagnosis.created_at, false)}</span>
                </div>
                <img
                  src={firstDiagnosis.original_image_url}
                  alt={`Lần đầu: ${firstDiagnosis.disease_name}`}
                  className="aspect-4/3 w-full rounded-lg object-cover border border-border"
                />
                <p className="text-[11px] font-medium text-foreground truncate">
                  {firstDiagnosis.disease_name}
                </p>
              </div>

              <div className="rounded-xl border border-primary/40 p-2 space-y-1.5 bg-primary/5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-primary">Lần này</span>
                  <span className="text-muted-foreground">{formatDate(currentDiagnosis.created_at, false)}</span>
                </div>
                <img
                  src={currentDiagnosis.original_image_url}
                  alt={`Lần này: ${currentDiagnosis.disease_name}`}
                  className="aspect-4/3 w-full rounded-lg object-cover border border-border"
                />
                <p className="text-[11px] font-medium text-foreground truncate">
                  {currentDiagnosis.disease_name}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Hai ảnh có thể là hai lá khác nhau, chỉ để tham khảo.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
