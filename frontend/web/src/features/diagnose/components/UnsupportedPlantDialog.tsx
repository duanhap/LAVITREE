import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, Sprout, UserCheck } from 'lucide-react';
import { toast } from 'sonner';
import { getErrorMessage } from '@/lib/api-client';
import { openGeneralThread, sendThreadMessage } from '@/features/expert/threadApi';
import { PLANTS, unsupportedPlantMessage } from '../plants';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

interface UnsupportedPlantDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  image: File | null;
  previewUrl: string | null;
  isAuthenticated: boolean;
  /** Chữ người dùng đã gõ kèm ảnh (trong chat) */
  initialNotes?: string;
  onSent?: () => void;
}

/** Cây ngoài 14 cây: không gọi máy đoán, không nêu bệnh hay thuốc. Ảnh chỉ gửi đi khi người dùng bấm gửi chuyên gia. */
export function UnsupportedPlantDialog({ open, onOpenChange, image, previewUrl, isAuthenticated, initialNotes = '', onSent }: UnsupportedPlantDialogProps) {
  const navigate = useNavigate();
  const [plantName, setPlantName] = useState('');
  const [notes, setNotes] = useState('');
  const [sending, setSending] = useState(false);
  // Giữ một mã cho mỗi lần mở: mạng chập chờn bấm lại thì máy chủ không tạo hai tin
  const clientId = useRef('');

  useEffect(() => {
    if (!open) return;
    clientId.current = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setPlantName('');
    setNotes(initialNotes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const send = async () => {
    if (!image || sending) return;
    setSending(true);
    try {
      const thread = await openGeneralThread(null);
      await sendThreadMessage(thread.id, unsupportedPlantMessage(plantName, notes), clientId.current, image);
      toast.success('Đã gửi ảnh cho chuyên gia. Khi có trả lời, bạn sẽ thấy số đỏ ở góc trên.');
      onOpenChange(false);
      onSent?.();
      navigate('/consultations');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !sending && onOpenChange(v)}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] overflow-y-auto overflow-x-hidden rounded-2xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-left">
            <Sprout className="h-5 w-5 shrink-0 text-primary" /> Lavi chưa học cây này
          </DialogTitle>
          <DialogDescription className="text-left text-sm">
            Lavi mới biết {PLANTS.length} cây nên không đoán bệnh cho ảnh này, tránh chỉ sai thuốc.
            {isAuthenticated
              ? ' Bạn gửi ảnh để chuyên gia xem giúp nhé.'
              : ' Bạn đăng nhập, chọn lại ảnh rồi gửi cho chuyên gia xem giúp nhé.'}
          </DialogDescription>
        </DialogHeader>

        {previewUrl && <img src={previewUrl} alt="Ảnh lá bạn vừa chọn" className="mx-auto max-h-48 rounded-xl border border-border object-contain" />}

        {isAuthenticated && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="other-plant-name" className="text-sm font-semibold">Tên cây (nếu biết)</label>
              <Input id="other-plant-name" value={plantName} onChange={(e) => setPlantName(e.target.value)} maxLength={100} placeholder="Ví dụ: cà chua thân gỗ" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="other-plant-notes" className="text-sm font-semibold">Cây bị sao? (không bắt buộc)</label>
              <Textarea id="other-plant-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} rows={3} placeholder="Ví dụ: lá vàng từ 3 ngày trước" />
            </div>
            <p className="text-xs text-muted-foreground">Chuyên gia sẽ thấy ảnh, lời bạn viết, tên và số điện thoại trong tài khoản.</p>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={sending} onClick={() => onOpenChange(false)}>
            Chọn lại cây
          </Button>
          {isAuthenticated ? (
            <Button type="button" onClick={() => void send()} disabled={sending || !image}>
              {sending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <UserCheck className="mr-1.5 h-4 w-4" />}
              {sending ? 'Đang gửi' : 'Gửi cho chuyên gia'}
            </Button>
          ) : (
            <Button type="button" onClick={() => navigate(`/login?next=${encodeURIComponent(window.location.pathname)}`)}>
              Đăng nhập
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default UnsupportedPlantDialog;
