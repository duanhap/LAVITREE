import React, { useEffect, useRef } from 'react';

/** Gọi onSeen một lần khi nội dung thật sự hiện trên màn hình (không tính lúc còn nằm ngoài khung cuộn). */
export const SeenOnView: React.FC<{ onSeen?: () => void; children: React.ReactNode }> = ({ onSeen, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const callback = useRef(onSeen);
  callback.current = onSeen;
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        callback.current?.();
        observer.disconnect();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref}>{children}</div>;
};

export default SeenOnView;
