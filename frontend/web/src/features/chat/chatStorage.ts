import type { ChatMessage, ChatSession } from './types';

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

const isInlineImage = (url?: string | null) => !!url && (url.startsWith('data:') || url.startsWith('blob:'));

/** TASK-25: bỏ ảnh dạng data: (base64) hoặc blob: trước khi lưu, vì chúng làm tràn bộ nhớ 5MB. */
export function dropInlineImages(message: ChatMessage): ChatMessage {
  let m = message;
  if (isInlineImage(m.image_url)) {
    const { image_url: _dropped, ...rest } = m;
    m = rest;
  }
  const diag = m.image_diagnosis;
  if (diag && (isInlineImage(diag.original_image_url) || isInlineImage(diag.gradcam_image_url))) {
    const { original_image_url: _original, gradcam_image_url: _gradcam, ...rest } = diag;
    m = { ...m, image_diagnosis: rest };
  }
  return m;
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
          messages: (s.messages || []).map(dropInlineImages),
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

/** Mã tạm của hội thoại mới, dùng khi máy chủ chưa trả conversation_id. */
export const TEMP_SESSION_ID = /^conv-\d{13}$/;

/**
 * Lỗi 12: hội thoại mới được lưu tạm với mã `conv-<thời gian>`; khi máy chủ trả mã thật thì phải đổi sang mã thật,
 * nếu không tải lại trang sẽ thấy hai mục (một mục tạm, một mục từ máy chủ).
 * Đổi mã của mục tạm thành `newId`; nếu đã có mục mang `newId` thì gộp vào mục tạm rồi bỏ mục trùng.
 */
export function adoptConversationId(sessions: ChatSession[], tempId: string, newId: string): ChatSession[] {
  if (!tempId || !newId || tempId === newId) return sessions;
  const tempIdx = sessions.findIndex(s => s.id === tempId);
  if (tempIdx < 0) return sessions;
  const existing = sessions.find(s => s.id === newId);
  const merged: ChatSession = { ...(existing || {}), ...sessions[tempIdx], id: newId };
  const result: ChatSession[] = [];
  sessions.forEach((s, i) => {
    if (i === tempIdx) result.push(merged);
    else if (s.id !== newId) result.push(s);
  });
  return result;
}

const DUP_WINDOW_MS = 10 * 60 * 1000;

function firstUserText(s: ChatSession): string {
  return (s.messages || []).find(m => m.role === 'user')?.content?.trim() || s.title?.trim() || '';
}

/**
 * Gộp danh sách từ máy chủ với bản trong trình duyệt. Máy chủ là chuẩn; mục tạm `conv-…` còn sót từ bản cũ
 * (cùng câu hỏi đầu, tạo cách nhau dưới 10 phút) bị bỏ để không hiện hai lần.
 */
export function mergeServerSessions(local: ChatSession[], server: ChatSession[]): ChatSession[] {
  const byId = new Map<string, ChatSession>();
  for (const srv of server) {
    const localMatch = local.find(p => p.id === srv.id);
    byId.set(srv.id, { ...srv, messages: localMatch?.messages?.length ? localMatch.messages : srv.messages });
  }
  for (const loc of local) {
    if (byId.has(loc.id)) continue;
    if (TEMP_SESSION_ID.test(loc.id)) {
      const text = firstUserText(loc);
      const t = new Date(loc.createdAt).getTime();
      const dup = server.some(srv => {
        const srvTitle = (srv.title || '').trim();
        const near = Math.abs(new Date(srv.createdAt).getTime() - t) <= DUP_WINDOW_MS;
        return near && srvTitle.length > 0 && text.length > 0 && (text.startsWith(srvTitle) || srvTitle.startsWith(text));
      });
      if (dup) continue;
    }
    byId.set(loc.id, loc);
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
  );
}
