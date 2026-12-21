import React, { useState, useRef, useCallback } from 'react';
import { Sparkles, SlidersHorizontal, Image as ImageIcon } from 'lucide-react';

interface ImageCompareProps {
  originalUrl: string;
  gradcamUrl?: string | null;
  altText?: string;
  showDescription?: boolean;
  /** Máy kết luận lá khỏe: vùng màu không phải "chỗ nghi bệnh" mà là chỗ máy xem xét (UAT 22/12). */
  healthy?: boolean;
}

export const ImageCompare: React.FC<ImageCompareProps> = ({
  originalUrl,
  gradcamUrl,
  altText = 'Ảnh lá cây chẩn đoán',
  showDescription = true,
  healthy = false,
}) => {
  const [sliderPosition, setSliderPosition] = useState<number>(50); // 0 to 100%
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleMove = useCallback((clientX: number) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = clientX - rect.left;
    const percentage = Math.max(0, Math.min(100, (x / rect.width) * 100));
    setSliderPosition(percentage);
  }, []);

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isDragging && e.touches[0]) {
      handleMove(e.touches[0].clientX);
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isDragging) {
      handleMove(e.clientX);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      setSliderPosition((prev) => Math.max(0, prev - 5));
    } else if (e.key === 'ArrowRight') {
      setSliderPosition((prev) => Math.min(100, prev + 5));
    }
  };

  // Nếu không có ảnh Grad-CAM (ví dụ ca healthy hoặc không bật heatmap), chỉ hiển thị ảnh gốc
  if (!gradcamUrl) {
    return (
      <div className="space-y-2">
        <div className="relative aspect-4/3 w-full overflow-hidden rounded-xl border border-border bg-muted">
          <img
            src={originalUrl}
            alt={altText}
            className="h-full w-full object-contain"
          />
        </div>
        <p className="text-xs text-muted-foreground text-center">
          Ảnh lá gốc được gửi lên hệ thống
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Container so sánh ảnh */}
      <div
        ref={containerRef}
        role="slider"
        aria-label="Thanh trượt so sánh ảnh gốc và ảnh tô màu chỗ nghi bệnh"
        aria-valuenow={Math.round(sliderPosition)}
        aria-valuemin={0}
        aria-valuemax={100}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onMouseDown={(e) => {
          setIsDragging(true);
          handleMove(e.clientX);
        }}
        onMouseUp={() => setIsDragging(false)}
        onMouseLeave={() => setIsDragging(false)}
        onMouseMove={handleMouseMove}
        onTouchStart={(e) => {
          setIsDragging(true);
          if (e.touches[0]) handleMove(e.touches[0].clientX);
        }}
        onTouchEnd={() => setIsDragging(false)}
        onTouchMove={handleTouchMove}
        className="relative aspect-4/3 w-full select-none overflow-hidden rounded-xl border border-border bg-muted cursor-ew-resize touch-none focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2"
      >
        {/* Layer 1: Ảnh Grad-CAM Heatmap (Dưới cùng) */}
        <img
          src={gradcamUrl}
          alt={`${healthy ? 'Ảnh tô màu chỗ máy xem xét' : 'Ảnh tô màu chỗ máy nghi bị bệnh'}: ${altText}`}
          className="absolute inset-0 h-full w-full object-contain"
        />

        {/* Nhãn chú thích Grad-CAM góc phải */}
        <div className="absolute right-3 top-3 z-10 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm">
          <Sparkles className="h-3 w-3 text-brand-glow" />
          <span>{healthy ? 'Chỗ máy xem xét' : 'Chỗ nghi bệnh'}</span>
        </div>

        {/* Layer 2: Ảnh gốc (Được cắt bằng clip-path hoàn hảo 1:1, không lệch ở lần render đầu) */}
        <img
          src={originalUrl}
          alt={`Ảnh gốc: ${altText}`}
          className="absolute inset-0 h-full w-full object-contain pointer-events-none"
          style={{
            clipPath: `inset(0 calc(100% - ${sliderPosition}%) 0 0)`,
          }}
        />

        {/* Nhãn chú thích Ảnh gốc góc trái */}
        <div className="absolute left-3 top-3 z-10 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm">
          <ImageIcon className="h-3 w-3 text-white" />
          <span>Ảnh gốc</span>
        </div>

        {/* Đường chia slider & Tay nắm */}
        <div
          className="absolute top-0 bottom-0 z-20 w-0.5 bg-white shadow-[0_0_10px_rgba(0,0,0,0.5)]"
          style={{ left: `${sliderPosition}%` }}
        >
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full bg-white text-primary shadow-lg border border-border">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
        </div>
      </div>

      {/* Chú giải bắt buộc theo SSOT screens.md mục 4 */}
      {showDescription && (
        <div className="rounded-lg bg-secondary/60 p-2.5 text-center text-xs text-muted-foreground border border-border/50">
          <span className="font-semibold text-foreground">💡 Chú thích: </span>
          {healthy
            ? 'Màu đỏ là chỗ máy xem kỹ nhất trước khi kết luận lá khỏe. Kéo thanh trượt để so với ảnh thật.'
            : 'Màu đỏ là chỗ máy dựa vào nhiều nhất để đoán bệnh. Máy chỉ tô chỗ nổi bật nhất, nên đốm bệnh ở chỗ khác có thể vẫn màu xanh. Kéo thanh trượt để so với ảnh thật.'}
        </div>
      )}
    </div>
  );
};

export default ImageCompare;
