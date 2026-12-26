import { useEffect } from 'react';

/**
 * Đang nhập dở mà rời trang thì hỏi trước (UAT 26/12): đóng tab, tải lại, bấm menu hay link bất kỳ.
 * Nút tự gọi navigate() thì hỏi confirmLeave() trước. Nút Quay lại của trình duyệt không chặn được.
 */
export const DOSE_UNSAVED = 'Liều đang ghi chưa lưu. Rời trang và bỏ phần này?';

const guards = new Map<symbol, string>();

export function confirmLeave(): boolean {
  const message = [...guards.values()].pop();
  return !message || window.confirm(message);
}

function onUnload(e: BeforeUnloadEvent) {
  e.preventDefault();
}

function onClick(e: MouseEvent) {
  const link = (e.target as Element | null)?.closest?.('a[href]');
  if (!link || link.getAttribute('target') === '_blank' || link.hasAttribute('download') || link.getAttribute('href')?.startsWith('#')) return;
  if (e.ctrlKey || e.metaKey || e.shiftKey || confirmLeave()) return;
  e.preventDefault();
  e.stopPropagation();
}

export function useUnsavedGuard(dirty: boolean, message = 'Phần đang nhập chưa lưu. Rời trang và bỏ phần này?') {
  useEffect(() => {
    if (!dirty) return;
    const key = Symbol('unsaved');
    // Nhiều form cùng dở thì chỉ nghe một lần, để không hỏi hai lần
    if (guards.size === 0) {
      window.addEventListener('beforeunload', onUnload);
      document.addEventListener('click', onClick, true);
    }
    guards.set(key, message);
    return () => {
      guards.delete(key);
      if (guards.size > 0) return;
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty, message]);
}
