import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ShoppingBag, Clock, Package } from 'lucide-react';
import { safeHref } from '@/lib/utils';
import { matchProducts } from '../productMention';
import type { DiseaseDetailResponse } from '../types';

type Product = NonNullable<DiseaseDetailResponse['products']>[number];

/** Chữ trong node markdown (chỉ lấy khi là chữ thuần). */
export function nodeText(children: React.ReactNode): string | null {
  const parts = React.Children.toArray(children);
  return parts.every((c) => typeof c === 'string' || typeof c === 'number') ? parts.join('') : null;
}

const phiText = (p: Product) => {
  if (p.medicineType === 'Vật tư canh tác') return null;
  if (p.phiDays == null) return 'Thời gian cách ly: xem nhãn';
  return p.phiDays === 0 ? 'Không phải chờ trước khi hái' : `Phun xong chờ ${p.phiDays} ngày mới hái`;
};

const CARD_WIDTH = 288;
const EDGE = 12;
// Thanh điều hướng dưới đáy trên điện thoại
const BOTTOM_NAV = 72;

function ProductThumb({ product }: { product: Product }) {
  const [failed, setFailed] = useState(false);
  const src = safeHref(product.imageUrl);
  if (!src || failed) {
    return (
      <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Package className="h-6 w-6" />
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-16 w-16 shrink-0 rounded-md border border-border bg-white object-contain"
    />
  );
}

/**
 * Tên thuốc trong bài Sổ tay đã gán sản phẩm: gạch chân chấm, rê chuột (hoặc chạm trên điện thoại) hiện thẻ có ảnh,
 * bấm vào thẻ là mở trang sản phẩm. Không khớp sản phẩm nào thì hiện như chữ thường.
 */
export function ProductMention({
  as: Tag,
  children,
  products,
}: {
  as: 'em' | 'strong';
  children: React.ReactNode;
  products: readonly Product[];
}) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const rootRef = useRef<HTMLSpanElement>(null);
  const cardRef = useRef<HTMLSpanElement>(null);
  const open = hovered || pinned;

  // Khung bài và bảng trong bài đều cắt phần tràn ra ngoài, nên thẻ vẽ ở body và tự tính chỗ đứng
  useLayoutEffect(() => {
    const anchor = rootRef.current?.getBoundingClientRect();
    const card = cardRef.current?.getBoundingClientRect();
    if (!open || !anchor || !card) return;
    const maxLeft = document.documentElement.clientWidth - EDGE - CARD_WIDTH;
    const fitsBelow = anchor.bottom + card.height <= window.innerHeight - BOTTOM_NAV;
    setPos({
      left: Math.max(EDGE, Math.min(anchor.left, maxLeft)),
      top: fitsBelow ? anchor.bottom : Math.max(0, anchor.top - card.height),
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setHovered(false);
      setPinned(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !cardRef.current?.contains(target)) close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    // Chỉ khi khung chứa tên thuốc cuộn, không phải thanh mục lục hay phần khác tự cuộn
    const onScroll = (e: Event) => {
      if ((e.target as Node).contains(rootRef.current)) close();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  const text = nodeText(children);
  const hits = text ? matchProducts(text, products) : [];
  if (!hits.length) return <Tag>{children}</Tag>;

  return (
    <span
      ref={rootRef}
      className="relative inline-block"
      // Chạm trên điện thoại cũng sinh "mouseenter" giả, nên chỉ nhận rê chuột thật
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHovered(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setHovered(false)}
    >
      <button
        type="button"
        onClick={() => setPinned((v) => !v)}
        aria-expanded={open}
        className="cursor-pointer text-left text-primary underline decoration-dotted underline-offset-2"
      >
        <Tag>{children}</Tag>
      </button>
      {open && createPortal(
        // py-1 là khe hở nhưng vẫn thuộc thẻ: đưa chuột từ chữ sang thẻ không bị tắt (UAT 23/12)
        <span
          ref={cardRef}
          className="fixed z-50 block py-1"
          style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, width: CARD_WIDTH, visibility: pos ? 'visible' : 'hidden' }}
        >
          <span className="block rounded-lg border border-border bg-popover p-1.5 text-xs not-italic font-normal text-popover-foreground shadow-lg">
            {hits.map((p) => (
              <Link
                key={p.id}
                to={`/store/${p.id}`}
                className="flex gap-3 rounded-md p-2 no-underline transition-colors hover:bg-secondary focus-visible:bg-secondary"
              >
                <ProductThumb product={p} />
                <span className="block min-w-0 flex-1 space-y-1">
                  <span className="block font-semibold text-foreground">{p.name}</span>
                  {p.activeIngredient && (
                    <span className="block text-muted-foreground">Hoạt chất: {p.activeIngredient}</span>
                  )}
                  {phiText(p) && (
                    <span className="flex items-center gap-1 text-status-confusion">
                      <Clock className="h-3 w-3 shrink-0" /> {phiText(p)}
                    </span>
                  )}
                  <span className="flex items-center gap-1 font-semibold text-primary">
                    <ShoppingBag className="h-3 w-3 shrink-0" /> Bấm để xem sản phẩm
                  </span>
                </span>
              </Link>
            ))}
          </span>
        </span>,
        document.body
      )}
    </span>
  );
}
