/**
 * Sau khi deploy, tab đang mở có thể gọi một tệp trang không còn trên máy chủ.
 * Tải lại trang là hết, nên tự tải lại MỘT lần cho mỗi lỗi; vẫn hỏng thì hiện nút để người dùng tự bấm.
 */
const STORAGE_KEY = 'lavitree_chunk_reloaded';

export function isChunkLoadError(error: Error | null | undefined): boolean {
  if (!error) return false;
  if (error.name === 'ChunkLoadError') return true;
  const msg = error.message?.toLowerCase() || '';
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('unable to preload css')
  );
}

interface Env {
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  online: boolean;
  pathname: string;
}

/**
 * true = được tự tải lại lần này (đã ghi nhớ trước khi trả lời nên không lặp).
 * Không tự tải lại khi mất mạng, hoặc khi không ghi nhớ được (sẽ không chặn được vòng lặp).
 */
export function claimAutoReload(error: Error, env: Env): boolean {
  if (!isChunkLoadError(error) || !env.online) return false;
  // Tên tệp có mã băm trong thông báo lỗi, nên lần deploy sau là lỗi khác và lại được tải lại một lần
  const key = `${env.pathname}|${error.message}`;
  try {
    const raw: unknown = JSON.parse(env.storage.getItem(STORAGE_KEY) || '[]');
    const seen = Array.isArray(raw) ? raw : [];
    if (seen.includes(key)) return false;
    const next = JSON.stringify([...seen, key].slice(-20));
    env.storage.setItem(STORAGE_KEY, next);
    return env.storage.getItem(STORAGE_KEY) === next;
  } catch {
    return false;
  }
}
