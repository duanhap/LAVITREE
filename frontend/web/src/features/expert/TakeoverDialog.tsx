import React from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

interface Props {
  /** Tên chuyên gia đang giữ ca; null = đóng hộp. */
  holder: string | null;
  /** Chữ trên nút xác nhận, ví dụ "Nhận lại ca và gửi". */
  confirmLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Hỏi lại trước khi nhận ca người khác đang xử lý, để nông dân không nhận hai câu trả lời khác nhau. */
export const TakeoverDialog: React.FC<Props> = ({ holder, confirmLabel = 'Nhận lại ca', busy, onConfirm, onCancel }) => (
  <Dialog open={holder !== null} onOpenChange={(open) => !open && onCancel()}>
    <DialogContent className="max-w-sm">
      <DialogHeader>
        <DialogTitle>Nhận lại ca này?</DialogTitle>
        <DialogDescription>
          {holder} đang xử lý ca này. Nếu nhận lại, ca chuyển sang bạn. Nên hỏi {holder} trước để nông dân không nhận hai câu
          trả lời khác nhau.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onCancel}>
          Để người kia làm
        </Button>
        <Button type="button" onClick={onConfirm} disabled={busy}>
          {confirmLabel}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);

export default TakeoverDialog;
