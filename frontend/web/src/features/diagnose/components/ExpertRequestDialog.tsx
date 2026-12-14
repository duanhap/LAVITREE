import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Loader2, UserCheck } from 'lucide-react';
import { toast } from 'sonner';
import apiClient, { getErrorMessage } from '@/lib/api-client';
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
 * (POST /diagnose/{id}/request-expert, cùng API với trang Lịch sử khám). Ảnh, kết quả và ghi chú lúc khám
 * đã nằm trong hồ sơ khám; ở đây chỉ thêm mô tả nếu có.
 */
interface ExpertRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  diagnosisId: string | null | undefined;
  isAuthenticated: boolean;
  onSent: () => void;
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

  const send = async () => {
    if (!diagnosisId || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    try {
      await apiClient.post(`/diagnose/${encodeURIComponent(diagnosisId)}/request-expert`, {
        farmer_notes: notes.trim() || undefined,
      });
      toast.success('Đã gửi ca này cho chuyên gia. Bạn xem câu trả lời trong Lịch sử khám.');
      setNotes('');
      onSent();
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
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 text-primary" /> Nhờ chuyên gia thẩm định
          </DialogTitle>
          <DialogDescription>
            {canSend
              ? 'Chuyên gia sẽ xem ảnh lá, kết quả máy đoán và ghi chú của bạn rồi trả lời trong Lịch sử khám.'
              : 'Ảnh lần này chưa được lưu vì bạn chưa đăng nhập. Đăng nhập rồi khám lại ảnh, sau đó bấm gửi cho chuyên gia.'}
          </DialogDescription>
        </DialogHeader>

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
            <Button type="button" onClick={send} disabled={sending}>
              {sending ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <CheckCircle2 className="h-4 w-4 mr-1.5" />}
              {sending ? 'Đang gửi...' : 'Gửi cho chuyên gia'}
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
