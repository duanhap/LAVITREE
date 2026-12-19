import { useState } from 'react';
import { ScanSearch } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ImageCompare } from '@/features/diagnose/components/ImageCompare';

interface HeatmapDialogButtonProps {
  originalUrl: string;
  gradcamUrl: string;
  diseaseName: string;
}

/** Nút nhỏ trong thẻ kết quả ảnh: mở thanh trượt so sánh ảnh gốc với ảnh tô màu, giống trang chẩn đoán. */
export function HeatmapDialogButton({ originalUrl, gradcamUrl, diseaseName }: HeatmapDialogButtonProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-primary/30 bg-card px-3 text-xs font-medium text-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <ScanSearch className="h-4 w-4" />
        Xem vùng Lavi chú ý
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Vùng Lavi chú ý trên lá</DialogTitle>
            <DialogDescription>
              Màu đỏ, vàng cam là chỗ máy dựa vào nhiều nhất để đoán bệnh. Máy không tô hết mọi đốm bệnh, bạn vẫn nên nhìn kỹ lá thật.
            </DialogDescription>
          </DialogHeader>
          <ImageCompare originalUrl={originalUrl} gradcamUrl={gradcamUrl} altText={diseaseName} showDescription={false} />
        </DialogContent>
      </Dialog>
    </>
  );
}
