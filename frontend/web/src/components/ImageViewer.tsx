import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { safeHref } from '@/lib/utils';

export interface ViewerImage {
  image_url: string;
  caption?: string | null;
  credit?: string | null;
  license_note?: string | null;
  source_url?: string | null;
}

interface ImageViewerProps {
  images: readonly ViewerImage[];
  /** null = đang đóng */
  index: number | null;
  onIndexChange: (index: number | null) => void;
  title: string;
  /** Ảnh người dùng chụp, đứng yên một bên để so khi lật ảnh mẫu */
  compareUrl?: string | null;
}

const SWIPE_PX = 45;
const PICTURE = 'h-[32vh] w-full rounded-lg bg-muted object-contain sm:h-[52vh]';

/** Xem ảnh to, lật sang ảnh trước / sau bằng nút, phím mũi tên hoặc vuốt, không phải đóng ra mở lại (góp ý 25/12). */
export const ImageViewer: React.FC<ImageViewerProps> = ({ images, index, onIndexChange, title, compareUrl }) => {
  const touchX = useRef<number | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const total = images.length;
  const image = index === null ? undefined : images[index];
  const many = total > 1;

  const move = (delta: number) => {
    if (index !== null && many) onIndexChange((index + delta + total) % total);
  };

  // Tải sẵn hai ảnh bên cạnh để lật không bị chờ
  useEffect(() => {
    if (index === null || total < 2) return;
    [index + 1, index - 1 + total].forEach((i) => {
      new Image().src = images[i % total].image_url;
    });
  }, [index, total, images]);

  const arrow =
    'absolute top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white hover:bg-black/75 focus:outline-none focus:ring-2 focus:ring-primary';

  return (
    <Dialog open={!!image} onOpenChange={(open) => !open && onIndexChange(null)}>
      <DialogContent
        className={`max-h-[94dvh] w-[calc(100%-1rem)] overflow-y-auto p-4 sm:p-6 ${compareUrl ? 'max-w-4xl' : 'max-w-2xl'}`}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') move(1);
          else if (e.key === 'ArrowLeft') move(-1);
        }}
      >
        {image && (
          <>
            <DialogTitle className="min-h-6 pr-10 text-base leading-snug">{title}</DialogTitle>
            <div className={compareUrl ? 'grid gap-3 sm:grid-cols-2' : ''}>
              {compareUrl && (
                <figure className="space-y-1">
                  <img src={compareUrl} alt="Ảnh bạn chụp" className={PICTURE} />
                  <figcaption className="text-center text-xs font-semibold text-foreground">Ảnh bạn chụp</figcaption>
                </figure>
              )}
              <figure className="space-y-1">
                <div
                  className="relative flex h-[32vh] items-center sm:h-[52vh] touch-pan-y"
                  onTouchStart={(e) => (touchX.current = e.touches.length === 1 ? e.touches[0].clientX : null)}
                  onTouchEnd={(e) => {
                    const start = touchX.current;
                    touchX.current = null;
                    const dx = start === null ? 0 : e.changedTouches[0].clientX - start;
                    if (Math.abs(dx) >= SWIPE_PX) move(dx < 0 ? 1 : -1);
                  }}
                >
                  {failed === image.image_url ? (
                    <p className="w-full py-16 text-center text-xs text-muted-foreground">Không tải được ảnh này.</p>
                  ) : (
                    <img
                      src={image.image_url}
                      alt={image.caption || 'Ảnh mẫu'}
                      draggable={false}
                      onError={() => setFailed(image.image_url)}
                      className={PICTURE}
                    />
                  )}
                  {many && (
                    <>
                      <button type="button" aria-label="Ảnh trước" onClick={() => move(-1)} className={`${arrow} left-2`}>
                        <ChevronLeft className="h-6 w-6" />
                      </button>
                      <button type="button" aria-label="Ảnh sau" onClick={() => move(1)} className={`${arrow} right-2`}>
                        <ChevronRight className="h-6 w-6" />
                      </button>
                    </>
                  )}
                </div>
                <figcaption aria-live="polite" className="text-center text-xs font-semibold tabular-nums text-foreground">
                  Ảnh mẫu{many && ` ${(index ?? 0) + 1}/${total}`}
                </figcaption>
              </figure>
            </div>
            <DialogDescription className="text-xs">
              {image.caption}
              <span className="mt-1 block text-muted-foreground">
                {image.credit && `Nguồn: ${image.credit}`}
                {image.license_note && ` (${image.license_note})`}
                {safeHref(image.source_url) && (
                  <a
                    href={safeHref(image.source_url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ml-2 inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                  >
                    Xem trang gốc <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </span>
            </DialogDescription>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ImageViewer;
