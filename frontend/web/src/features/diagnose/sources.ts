/** UAT2 P2: nhiều đoạn trích của cùng một tài liệu làm cùng một đường dẫn hiện 2-3 lần. Giữ lần đầu. */
export interface SourceLike {
  url?: string | null;
  title?: string | null;
}

function sourceKey(s: SourceLike): string {
  const url = (s.url || '').trim().toLowerCase().replace(/#.*$/, '').replace(/\/+$/, '');
  return url || `title:${(s.title || '').trim().toLowerCase()}`;
}

export function uniqueSources<T extends SourceLike>(sources: T[]): T[] {
  const seen = new Set<string>();
  return sources.filter((s) => {
    const key = sourceKey(s);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
