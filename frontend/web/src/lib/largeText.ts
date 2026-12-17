/**
 * Chế độ chữ to cho cả trang (người dùng thử 17/12: bác nông dân lớn tuổi thấy chữ nhỏ).
 * Bật thì thêm lớp "chu-to" vào thẻ <html>: cỡ chữ gốc tăng lên 120% (mọi cỡ rem to theo), các cỡ chữ ghi cứng
 * bằng px (text-[11px]...) được globals.css nhân thêm. Nhớ trong máy bằng localStorage.
 * File thuần để chạy được bằng node --test.
 */
export const LARGE_TEXT_KEY = 'lavitree_chu_to';
export const LARGE_TEXT_CLASS = 'chu-to';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStore(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readLargeText(store: Store | null = defaultStore()): boolean {
  try {
    return store?.getItem(LARGE_TEXT_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveLargeText(on: boolean, store: Store | null = defaultStore()): void {
  try {
    if (on) store?.setItem(LARGE_TEXT_KEY, '1');
    else store?.removeItem(LARGE_TEXT_KEY);
  } catch {
    /* trình duyệt chặn lưu thì chỉ áp dụng trong lần này */
  }
}

export function applyLargeText(on: boolean, root: { classList: DOMTokenList } | null =
  typeof document === 'undefined' ? null : document.documentElement): void {
  root?.classList.toggle(LARGE_TEXT_CLASS, on);
}
