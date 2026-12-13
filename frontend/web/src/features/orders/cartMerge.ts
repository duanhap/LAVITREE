/**
 * Gộp giỏ hàng của khách (chưa đăng nhập) vào giỏ của tài khoản ngay khi đăng nhập hoặc đăng ký xong (TASK-68 mục C).
 * Giỏ lưu ở localStorage theo khóa lavitree_cart_{userId} / lavitree_cart_guest, dạng [{ product, quantity }].
 * Trùng món thì cộng số lượng nhưng không vượt tồn kho; gộp xong xóa giỏ khách để tải lại trang không bị cộng đôi.
 */
export const GUEST_CART_KEY = 'lavitree_cart_guest';

export interface CartLine {
  product: { id: string; stock_quantity?: number | null; [k: string]: unknown };
  quantity: number;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function readCart(storage: StorageLike, key: string): CartLine[] {
  try {
    const raw = storage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((l) => l && l.product && l.product.id) : [];
  } catch {
    return [];
  }
}

/** Gộp hai giỏ: món trùng thì cộng số lượng, tối đa bằng tồn kho mới nhất có trong giỏ (nếu biết). */
export function mergeCartLines(userCart: CartLine[], guestCart: CartLine[]): CartLine[] {
  const result = userCart.map((l) => ({ ...l }));
  for (const line of guestCart) {
    const qty = Math.max(0, Number(line.quantity) || 0);
    if (qty <= 0) continue;
    const idx = result.findIndex((l) => l.product.id === line.product.id);
    if (idx >= 0) {
      const existing = result[idx];
      const stockRaw = line.product.stock_quantity ?? existing.product.stock_quantity;
      const stock = stockRaw == null ? Infinity : Number(stockRaw);
      const sum = (Number(existing.quantity) || 0) + qty;
      result[idx] = { ...existing, quantity: Math.max(Number(existing.quantity) || 0, Math.min(sum, stock)) };
    } else {
      const stockRaw = line.product.stock_quantity;
      const stock = stockRaw == null ? Infinity : Number(stockRaw);
      const capped = Math.min(qty, stock);
      if (capped > 0) result.push({ ...line, quantity: capped });
    }
  }
  return result;
}

/** Gộp giỏ khách vào giỏ của userId rồi xóa giỏ khách. Trả về số món đã chuyển sang (0 nếu giỏ khách trống). */
export function mergeGuestCartInto(userId: string | null | undefined, storage: StorageLike = localStorage): number {
  if (!userId) return 0;
  try {
    const guest = readCart(storage, GUEST_CART_KEY);
    if (guest.length === 0) return 0;
    const userKey = `lavitree_cart_${userId}`;
    const merged = mergeCartLines(readCart(storage, userKey), guest);
    storage.setItem(userKey, JSON.stringify(merged));
    storage.removeItem(GUEST_CART_KEY);
    return guest.length;
  } catch {
    return 0;
  }
}
