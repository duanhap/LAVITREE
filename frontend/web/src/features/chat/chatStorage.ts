import type { ChatSession } from './types';

/** Khóa của khách; tài khoản đã đăng nhập dùng khóa riêng để máy dùng chung không lộ lịch sử của nhau. */
const GUEST_SESSIONS_KEY = 'lavitree_chat_sessions_v2';
const USER_SESSIONS_PREFIX = `${GUEST_SESSIONS_KEY}:user:`;
export const LOCATION_STORAGE_KEY = 'lavitree_garden_location';

const VN_OFFSET_MS = 7 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

export function sessionsStorageKey(userId: string | null): string {
  return userId ? `${USER_SESSIONS_PREFIX}${userId}` : GUEST_SESSIONS_KEY;
}

function vnDayNumber(ms: number): number {
  return Math.floor((ms + VN_OFFSET_MS) / DAY_MS);
}

/** "Còn N ngày thu hoạch" chỉ đúng vào ngày ghi: trừ số ngày đã trôi qua rồi dời mốc về hôm nay. */
export function ageHarvestDays(session: ChatSession, nowMs: number = Date.now()): ChatSession {
  const days = session.contextParams?.harvest_days_left;
  if (days == null) return session;
  const recordedMs = new Date(session.harvestAsOf || session.updatedAt || session.createdAt).getTime();
  const elapsed = Number.isFinite(recordedMs) ? Math.max(0, vnDayNumber(nowMs) - vnDayNumber(recordedMs)) : 0;
  return {
    ...session,
    harvestAsOf: new Date(nowMs).toISOString(),
    contextParams: { ...session.contextParams, harvest_days_left: Math.max(0, days - elapsed) },
  };
}

export function readStoredSessions(userId: string | null): ChatSession[] {
  try {
    const saved = localStorage.getItem(sessionsStorageKey(userId));
    if (!saved) return [];
    const parsed: ChatSession[] = JSON.parse(saved);
    return (
      parsed
        // Bản cũ lưu chung một khóa: phiên lấy từ máy chủ là của tài khoản nào đó, khách không được thấy
        .filter(s => userId || !s.fromServer)
        .map(s => ({
          ...s,
          // TASK-25: Dọn dẹp triệt để các URL dạng data: (base64) hoặc blob: cũ làm tràn bộ nhớ 5MB
          messages: (s.messages || []).map(m => {
            if (m.image_url?.startsWith('data:') || m.image_url?.startsWith('blob:')) {
              const { image_url: _dropped, ...rest } = m;
              return rest;
            }
            return m;
          }),
        }))
        .map(s => ageHarvestDays(s))
    );
  } catch {
    return [];
  }
}

/** Bản cũ lưu phiên của tài khoản vào khóa của khách: gỡ các phiên đã biết là của tài khoản. */
export function removeFromGuestStorage(sessionIds: string[]): void {
  try {
    const saved = localStorage.getItem(GUEST_SESSIONS_KEY);
    if (!saved) return;
    const owned = new Set(sessionIds);
    const kept = (JSON.parse(saved) as ChatSession[]).filter(s => !s.fromServer && !owned.has(s.id));
    localStorage.setItem(GUEST_SESSIONS_KEY, JSON.stringify(kept));
  } catch {
    // ignore
  }
}

/** Đăng xuất: xóa lịch sử chat của tài khoản và địa phương vườn khỏi trình duyệt (bản trên máy chủ vẫn còn). */
export function clearAccountChatStorage(): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(USER_SESSIONS_PREFIX)) localStorage.removeItem(key);
    }
    localStorage.removeItem(LOCATION_STORAGE_KEY);
  } catch {
    // ignore
  }
}
