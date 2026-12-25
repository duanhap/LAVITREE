import React from 'react';
import { hideMedicineUrls } from '@/features/expert/medicineLinks';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  CalendarDays,
  Camera,
  CheckCircle2,
  Loader2,
  Stethoscope,
  UserCheck,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { formatDate } from '@/lib/format';
import { fetchCarePlanTimeline } from '../recoveryApi';

interface CarePlanTimelineDialogProps {
  open: boolean;
  planId: string | null;
  planTitle?: string;
  onClose: () => void;
}

/**
 * TASK-73 Phần 2: Dòng thời gian hành trình hồi phục trong từng kế hoạch ở /garden.
 * Chỉ dùng dữ liệu đã lưu (ảnh khám, việc đã xong, kết luận chuyên gia, dự kiến hái).
 */
export const CarePlanTimelineDialog: React.FC<CarePlanTimelineDialogProps> = ({
  open,
  planId,
  planTitle,
  onClose,
}) => {
  const timelineQuery = useQuery({
    queryKey: ['carePlans', 'timeline', planId],
    queryFn: () => fetchCarePlanTimeline(planId as string),
    enabled: open && Boolean(planId),
    staleTime: 0,
  });

  const data = timelineQuery.data;
  const firstScan = data && data.diagnoses.length >= 2 ? data.diagnoses[0] : null;
  const latestScan =
    data && data.diagnoses.length >= 2 ? data.diagnoses[data.diagnoses.length - 1] : null;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[88vh] flex flex-col bg-card border-border">
        <DialogHeader className="pr-8">
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-foreground">
            <Activity className="h-4 w-4 text-primary shrink-0" />
            <span>Theo dõi bệnh của cây — {data?.plan_title || planTitle || 'Kế hoạch'}</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Xếp theo ngày các lần chụp ảnh lá, việc đã hoàn thành, kết luận chuyên gia và dự kiến thu hoạch.
          </DialogDescription>
        </DialogHeader>

        {planId && (
          <div className="space-y-2 border-b border-border/70 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {data ? `${data.diagnoses.length} lần khám · ${data.completed_steps.length} việc đã xong` : ''}
              </span>
              <Button asChild size="sm" className="h-8 gap-1.5 text-xs">
                <Link to={`/?recheck_plan=${encodeURIComponent(planId)}`} onClick={onClose}>
                  <Camera className="h-3.5 w-3.5" />
                  <span>Chụp lại để so sánh</span>
                </Link>
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Lá đã bệnh không lành lại. Hãy chụp lá mới hoặc lá gần chỗ bệnh để xem bệnh còn lan không.
            </p>
          </div>
        )}

        <div className="flex-1 overflow-y-auto space-y-4 pr-1 py-1">
          {timelineQuery.isLoading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <span>Đang tải lịch sử theo dõi...</span>
            </div>
          ) : timelineQuery.isError ? (
            <p className="py-8 text-center text-xs text-destructive">
              Không tải được dòng thời gian của kế hoạch này.
            </p>
          ) : !data || data.events.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center space-y-2">
              <p className="text-xs text-muted-foreground">
                Kế hoạch này chưa có lần khám lá hay việc hoàn thành nào. Bấm "Chụp lại để so sánh" để bắt đầu ghi nhận hành trình.
              </p>
            </div>
          ) : (
            <>
              {/* So sánh ảnh lần đầu & mới nhất nếu có >= 2 lần khám */}
              {firstScan && latestScan && (
                <div className="rounded-xl border border-border bg-muted/25 p-3 space-y-2">
                  <h3 className="text-xs font-bold text-foreground">
                    So sánh ảnh lần đầu và mới nhất
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-lg border border-border bg-card p-2 space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold">Lần đầu</span>
                        <span className="text-muted-foreground">{formatDate(firstScan.created_at, false)}</span>
                      </div>
                      <img
                        src={firstScan.original_image_url}
                        alt={`Lần đầu: ${firstScan.disease_name}`}
                        className="aspect-4/3 w-full rounded object-cover border border-border"
                      />
                      <p className="text-[11px] font-medium text-foreground truncate">{firstScan.disease_name}</p>
                    </div>
                    <div className="rounded-lg border border-primary/40 bg-primary/5 p-2 space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-primary">Mới nhất</span>
                        <span className="text-muted-foreground">{formatDate(latestScan.created_at, false)}</span>
                      </div>
                      <img
                        src={latestScan.original_image_url}
                        alt={`Mới nhất: ${latestScan.disease_name}`}
                        className="aspect-4/3 w-full rounded object-cover border border-border"
                      />
                      <p className="text-[11px] font-medium text-foreground truncate">{latestScan.disease_name}</p>
                    </div>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Hai ảnh có thể là hai lá khác nhau, chỉ để tham khảo.
                  </p>
                </div>
              )}

              {/* Dòng thời gian chi tiết */}
              <ol className="space-y-2.5">
                {data.events.map((ev, idx) => (
                  <li
                    key={`${ev.kind}-${ev.occurred_at}-${idx}`}
                    className="flex gap-3 rounded-xl border border-border bg-background/70 p-3 text-xs"
                  >
                    <div className="mt-0.5 shrink-0">
                      {ev.kind === 'DIAGNOSIS' ? (
                        <Stethoscope className="h-4 w-4 text-primary" />
                      ) : ev.kind === 'STEP_DONE' ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      ) : ev.kind === 'EXPERT_CONCLUSION' ? (
                        <UserCheck className="h-4 w-4 text-sky-600" />
                      ) : (
                        <CalendarDays className="h-4 w-4 text-amber-600" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">{ev.title}</span>
                        <span className="text-[11px] text-muted-foreground">
                          {ev.kind === 'HARVEST_MILESTONE' ? ev.subtitle : formatDate(ev.occurred_at)}
                        </span>
                      </div>

                      {ev.kind !== 'HARVEST_MILESTONE' &&
                        ev.subtitle &&
                        !(
                          ev.kind === 'DIAGNOSIS' &&
                          ev.recovery_status &&
                          ev.subtitle.trim() === ev.recovery_status.trim()
                        ) && (
                        <p className="text-[11px] text-muted-foreground leading-relaxed">
                          {hideMedicineUrls(ev.subtitle)}
                        </p>
                      )}

                      {ev.kind === 'DIAGNOSIS' && ev.image_url && (
                        <div className="flex items-center gap-2.5 pt-1">
                          <img
                            src={ev.image_url}
                            alt={ev.title}
                            className="h-14 w-14 rounded-lg object-cover border border-border shrink-0"
                          />
                          <div className="flex flex-wrap items-center gap-1.5">
                            {ev.recovery_status && (
                              <Badge variant="outline" className="text-[10px]">
                                {ev.recovery_status}
                              </Badge>
                            )}
                            {ev.diagnosis_id && (
                              <Link
                                to={`/history/${encodeURIComponent(ev.diagnosis_id)}`}
                                onClick={onClose}
                                className="text-[11px] font-medium text-primary hover:underline"
                              >
                                Xem hồ sơ khám
                              </Link>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
