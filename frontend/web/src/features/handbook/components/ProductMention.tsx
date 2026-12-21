import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ShoppingBag, Clock } from 'lucide-react';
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

/**
 * Tên thuốc trong bài Sổ tay đã gán sản phẩm: gạch chân chấm, rê chuột (hoặc chạm trên điện thoại) hiện thẻ sản phẩm.
 * Không khớp sản phẩm nào thì hiện như chữ thường.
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
  const [open, setOpen] = useState(false);
  const text = nodeText(children);
  const hits = text ? matchProducts(text, products) : [];
  if (!hits.length) return <Tag>{children}</Tag>;

  return (
    <span
      className="relative inline-block"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="cursor-help text-left text-primary underline decoration-dotted underline-offset-2"
      >
        <Tag>{children}</Tag>
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute left-0 top-full z-30 mt-1 block w-72 space-y-2 rounded-lg border border-border bg-popover p-3 text-xs not-italic font-normal text-popover-foreground shadow-lg"
        >
          {hits.map((p) => (
            <span key={p.id} className="block space-y-1">
              <span className="block font-semibold text-foreground">{p.name}</span>
              {p.activeIngredient && <span className="block text-muted-foreground">Hoạt chất: {p.activeIngredient}</span>}
              {phiText(p) && (
                <span className="flex items-center gap-1 text-status-confusion">
                  <Clock className="h-3 w-3 shrink-0" /> {phiText(p)}
                </span>
              )}
              <Link to={`/store/${p.id}`} className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
                <ShoppingBag className="h-3 w-3" /> Xem sản phẩm
              </Link>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
