import React, { useEffect, useState } from 'react';
import { Leaf } from 'lucide-react';

/**
 * UAT3-13 (loi-code/26): ảnh Sổ tay lấy từ trang khác có lúc không tải được, trình duyệt hiện chữ thay ảnh.
 * Ảnh lỗi thì hiện khung lá nhạt kèm lời ngắn. Không gửi Referer để trang gốc ít chặn ảnh hơn.
 */
type Props = React.ImgHTMLAttributes<HTMLImageElement> & { fallbackText?: string };

export const SafeImage: React.FC<Props> = ({ src, alt, className, fallbackText = 'Chưa tải được ảnh', ...rest }) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);

  if (!src || failed) {
    return (
      <div
        role="img"
        aria-label={alt || fallbackText}
        className={`${className ?? ''} flex flex-col items-center justify-center gap-1 bg-muted/60 text-muted-foreground`}
      >
        <Leaf className="h-8 w-8 opacity-40" aria-hidden="true" />
        <span className="text-xs">{fallbackText}</span>
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      referrerPolicy="no-referrer"
      {...rest}
      onError={e => {
        setFailed(true);
        rest.onError?.(e);
      }}
    />
  );
};

export default SafeImage;
