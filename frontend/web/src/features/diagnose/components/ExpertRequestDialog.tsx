import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Loader2, UserCheck } from 'lucide-react';
import { toast } from 'sonner';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { ImageCaseCard } from '@/features/expert/ExpertContextView';
import type { DiagnoseResponse } from '../types';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

/**
 * loi-code/05: nút "Nhờ chuyên gia thẩm định" trên trang kết quả gửi ca thật vào hàng chờ của chuyên gia
 * (POST /diagnose/{id}/request-expert). Dùng chung cho trang kết quả và trang Lịch sử khám.
 * TASK-71: hiện đúng ảnh, kết quả và ghi chú đã lưu để nông dân xem trước rồi mới gửi.
 */
interface ExpertRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  diagnosisId: string | null | undefined;
  isAuthenticated: boolean;
  /** savedNotes: ghi chú máy chủ đã lưu (ghi chú lúc khám + mô tả thêm) */
  onSent: (savedNotes: string | null) => void;
}

export const ExpertRequestDialog: React.FC<ExpertRequestDialogProps> = ({
  open,
  onOpenChange,
  diagnosisId,
  isAuthenticated,
  onSent,
}) => {
  const navigate = useNavigate();
  const [notes, setNotes] = useState('');
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const [record, setRecord] = useState<DiagnoseResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    setRecord(null);
    setLoadError(null);
    if (!open || !isAuthenticated || !diagnosisId) return;
    let cancelled = false;
    apiClient
      .get<DiagnoseResponse>(`/diagnose/history/${encodeURIComponent(diagnosisId)}`)
      .then(res => {
        if (!cancelled) setRecord(res.data);
      })
      .catch(err => {
        if (!cancelled) setLoadError(getErrorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [open, isAuthenticated, diagnosisId]);

  const send = async () => {
    if (!diagnosisId || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    try {
      const res = await apiClient.post<{ farmer_notes?: string | null }>(`/diagnose/${encodeURIComponent(diagnosisId)}/request-expert`, {
        farmer_notes: notes.trim() || undefined,
      });
      toast.success('Đã gửi ca này cho chuyên gia. Khi có trả lời, bạn sẽ thấy số đỏ ở góc trên.');
      setNotes('');
      onSent(res.data?.farmer_notes ?? null);
      onOpenChange(false);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  const canSend = isAuthenticated && !!diagnosisId;

  return (
    <Dialog open={open} onOpenChange={v => !sending && onOpenChange(v)}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] overflow-y-auto overflow-x-hidden rounded-2xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 text-primary" /> Nhờ chuyên gia thẩm định
          </DialogTitle>
          <DialogDescription>
            {canSend
              ? 'Đây là những gì chuyên gia sẽ thấy, kèm tên và số điện thoại trong tài khoản của bạn. Chưa gửi gì cho tới khi bạn bấm Gửi.'
              : 'Ảnh lần này chưa được lưu vì bạn chưa đăng nhập. Đăng nhập rồi khám lại ảnh, sau đó bấm gửi cho chuyên gia.'}
          </DialogDescription>
        </DialogHeader>

        {canSend &&
          (loadError ? (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
              {loadError}
            </p>
          ) : !record ? (
            <div className="flex h-28 items-center justify-center text-muted-foreground" role="status" aria-label="Đang tải">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : (
            <ImageCaseCard
              image={{
                diagnosis_id: diagnosisId ?? '',
                image_url: record.visual_evidence?.original_image_url ?? '',
                plant_name: record.result?.plant_name,
                disease_name: record.result?.disease_name ?? 'Chưa rõ bệnh',
                class_code: record.result?.class_code ?? '',
                confidence: record.result?.confidence ?? 0,
                is_uncertain: Boolean(record.is_uncertain),
                top3: record.result?.top3,
                notes: record.notes,
              }}
            />
          ))}

        {canSend && (
          <div className="space-y-1.5">
            <label htmlFor="expert-notes" className="text-xs font-semibold text-foreground">
              Mô tả thêm cho chuyên gia (không bắt buộc)
            </label>
            <Textarea
              id="expert-notes"
              value={notes}
              onChange={e => setNotes(e.target.value)}
              maxLength={2000}
              rows={4}
              placeholder="Ví dụ: bệnh lan nhanh sau 3 ngày mưa, đã phun thuốc gì, cây mấy tuần tuổi..."
            />
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
            Để sau
          </Button>
          {canSend ? (
            <Button type="button" onClick={send} disabled={sending || !record}>
              {sending ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <CheckCircle2 className="h-4 w-4 mr-1.5" />}
              {sending ? 'Đang gửi' : 'Gửi cho chuyên gia'}
            </Button>
          ) : (
            <Button type="button" onClick={() => navigate(`/login?next=${encodeURIComponent('/')}`)}>
              Đăng nhập
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ExpertRequestDialog;
