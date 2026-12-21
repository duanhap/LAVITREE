// Đuôi theo dõi không đổi nội dung bài. Giữ giống TrackingQueryKeys ở Core (KnowledgeTextRules.NormalizeUrl).
const TRACKING_KEYS = new Set([
  'srsltid', 'gclid', 'gbraid', 'wbraid', 'gad_source', 'gad_campaignid', 'dclid', '_gl', '_ga',
  'fbclid', 'msclkid', 'yclid', 'ttclid', 'twclid', 'igshid', 'zarsrc', 'mc_cid', 'mc_eid', 'ref', 'source',
]);

/** Khóa so sánh của một bài báo: bỏ "#...", "www.", "/" cuối, http/https và đuôi theo dõi. Link lỗi thì trả chuỗi gốc đã cắt khoảng trắng. */
export const articleUrlKey = (url?: string | null): string => {
  const raw = (url ?? '').trim();
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return raw.toLowerCase();
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return raw.toLowerCase();
  const kept = [...u.searchParams].filter(([k]) => k.trim() && !k.toLowerCase().startsWith('utm') && !TRACKING_KEYS.has(k.toLowerCase()));
  const query = new URLSearchParams(kept).toString();
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const port = u.port ? `:${u.port}` : '';
  return `https://${host}${port}${u.pathname.replace(/\/+$/, '')}${query ? `?${query}` : ''}`;
};

export const isSafeHttpUrl = (url?: string | null): boolean => {
  if (!url) return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

