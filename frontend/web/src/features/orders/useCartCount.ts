import { useEffect, useState } from 'react';

/** Khóa giỏ trong localStorage, cùng quy ước với StorePage và ProductDetailPage. */
export function cartKeyFor(userId?: string | null): string {
  // cùng giá trị GUEST_CART_KEY trong cartMerge.ts (không import để chạy được test bằng node)
  return userId ? `lavitree_cart_${userId}` : 'lavitree_cart_guest';
}

/** Tổng số món (cộng số lượng) trong giỏ; giỏ hỏng hoặc trống thì 0. */
export function countCartItems(raw: string | null): number {
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return 0;
    return parsed.reduce((sum, line) => {
      const qty = Number(line?.quantity);
      return line?.product?.id && Number.isFinite(qty) && qty > 0 ? sum + qty : sum;
    }, 0);
  } catch {
    return 0;
  }
}

/**
 * UAT2-20: số món trong giỏ để hiện trên menu "Cửa hàng".
 * Đọc lại khi có sự kiện 'storage' (trang sản phẩm phát ra), khi đổi trang và định kỳ nhẹ,
 * vì StorePage ghi giỏ mà không phát sự kiện.
 */
export function useCartCount(userId?: string | null, refreshKey?: unknown): number {
  const key = cartKeyFor(userId);
  const read = () => {
    try {
      return countCartItems(localStorage.getItem(key));
    } catch {
      return 0;
    }
  };
  const [count, setCount] = useState<number>(read);

  useEffect(() => {
    const update = () => setCount(read());
    update();
    window.addEventListener('storage', update);
    const timer = window.setInterval(update, 1500);
    return () => {
      window.removeEventListener('storage', update);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refreshKey]);

  return count;
}
