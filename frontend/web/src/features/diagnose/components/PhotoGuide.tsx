import React, { useId, useState } from 'react';
import { Camera, Check, X } from 'lucide-react';

/**
 * Người dùng thử 17/12: hướng dẫn chụp ảnh ngay cạnh chỗ chọn ảnh, bằng hình vẽ "đúng / sai".
 * Ẩn được và nhớ trong máy (localStorage); ẩn rồi vẫn còn một dòng nhỏ để mở lại. Không thêm bước nào vào lúc tải ảnh.
 */
export const PHOTO_GUIDE_KEY = 'lavitree_photo_guide_hidden';

function readHidden(): boolean {
  try {
    return localStorage.getItem(PHOTO_GUIDE_KEY) === '1';
  } catch {
    return false;
  }
}

const LEAF = 'M50 8 C78 22 86 52 66 80 C60 88 54 92 50 94 C46 92 40 88 34 80 C14 52 22 22 50 8 Z';
const VEINS = 'M50 14 L50 92 M50 40 L66 30 M50 40 L34 30 M50 58 L68 48 M50 58 L32 48 M50 74 L62 66 M50 74 L38 66';

/** Một lá có vài đốm bệnh, vẽ trong khung 100x100 */
const Leaf: React.FC<{ transform?: string; filter?: string; dim?: boolean }> = ({ transform, filter, dim }) => (
  <g transform={transform} filter={filter} opacity={dim ? 0.55 : 1}>
    <path d={LEAF} fill="#3f9b4f" stroke="#256b33" strokeWidth="2" />
    <path d={VEINS} stroke="#256b33" strokeWidth="1.6" fill="none" strokeLinecap="round" />
    <circle cx="62" cy="44" r="5" fill="#8a5a1f" />
    <circle cx="40" cy="62" r="4" fill="#8a5a1f" />
    <circle cx="58" cy="68" r="3" fill="#8a5a1f" />
  </g>
);

type Kind = 'good' | 'far' | 'blur' | 'dark';

const Picture: React.FC<{ kind: Kind }> = ({ kind }) => {
  const blurId = `blur-${useId().replace(/:/g, '')}`;
  const bg = kind === 'dark' ? '#1f2a22' : '#e8f3e4';
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
      <defs>
        <filter id={blurId}>
          <feGaussianBlur stdDeviation="3.2" />
        </filter>
      </defs>
      <rect width="100" height="100" fill={bg} />
      {kind === 'good' && <Leaf />}
      {kind === 'far' && (
        <>
          <rect x="0" y="70" width="100" height="30" fill="#c9b48a" />
          <Leaf transform="translate(14 38) scale(0.26)" />
          <Leaf transform="translate(46 30) scale(0.22)" />
          <Leaf transform="translate(70 42) scale(0.24)" />
        </>
      )}
      {kind === 'blur' && <Leaf filter={`url(#${blurId})`} />}
      {kind === 'dark' && <Leaf dim />}
    </svg>
  );
};

const EXAMPLES: { kind: Kind; ok: boolean; label: string }[] = [
  { kind: 'good', ok: true, label: 'Gần một lá, rõ nét' },
  { kind: 'far', ok: false, label: 'Đứng xa, lá nhỏ' },
  { kind: 'blur', ok: false, label: 'Ảnh bị mờ' },
  { kind: 'dark', ok: false, label: 'Tối quá' },
];

export const PhotoGuide: React.FC = () => {
  const [hidden, setHidden] = useState<boolean>(readHidden);

  const setAndRemember = (value: boolean) => {
    setHidden(value);
    try {
      if (value) localStorage.setItem(PHOTO_GUIDE_KEY, '1');
      else localStorage.removeItem(PHOTO_GUIDE_KEY);
    } catch {
      /* trình duyệt chặn lưu thì chỉ ẩn trong lần này */
    }
  };

  if (hidden) {
    return (
      <button
        type="button"
        onClick={() => setAndRemember(false)}
        className="mb-2 inline-flex items-center gap-1.5 self-center text-xs font-semibold text-primary hover:underline cursor-pointer"
      >
        <Camera className="h-3.5 w-3.5" /> Xem cách chụp ảnh cho đúng
      </button>
    );
  }

  return (
    <section aria-label="Cách chụp ảnh lá" className="mb-3 rounded-xl border border-border bg-secondary/40 p-3">
      <div className="mb-2 flex items-start justify-between gap-2">
        <p className="text-sm font-bold text-foreground">Chụp thế này để Lavi xem đúng</p>
        <button
          type="button"
          onClick={() => setAndRemember(true)}
          className="shrink-0 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-secondary cursor-pointer"
        >
          Đã hiểu, ẩn đi
        </button>
      </div>
      <ul className="grid grid-cols-4 gap-2">
        {EXAMPLES.map(ex => (
          <li key={ex.kind} className="flex flex-col items-center gap-1 text-center">
            <div
              className={`relative aspect-square w-full max-w-[5.5rem] overflow-hidden rounded-lg border-2 ${
                ex.ok ? 'border-emerald-600' : 'border-red-500'
              }`}
            >
              <Picture kind={ex.kind} />
              <span
                className={`absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full text-white ${
                  ex.ok ? 'bg-emerald-600' : 'bg-red-500'
                }`}
              >
                {ex.ok ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : <X className="h-3.5 w-3.5" strokeWidth={3} />}
              </span>
            </div>
            <span className={`text-[11px] font-semibold leading-tight ${ex.ok ? 'text-emerald-700' : 'text-red-600'}`}>
              {ex.ok ? 'Đúng' : 'Sai'}: {ex.label}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs leading-relaxed text-foreground">
        Chụp gần <b>một lá</b>, cách chừng một gang tay. Đứng chỗ <b>đủ sáng</b>, để lá chiếm gần hết khung, giữ máy{' '}
        <b>chắc tay</b> cho ảnh khỏi mờ.
      </p>
    </section>
  );
};

export default PhotoGuide;
