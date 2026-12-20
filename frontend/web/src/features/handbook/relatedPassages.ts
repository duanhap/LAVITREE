/** Tìm câu trong bài sổ tay có thể lấy từ một đoạn trích, để biết chỗ cần xem lại khi đoạn đó bị bỏ duyệt. */

const MIN_WORDS = 6;
const MIN_SCORE = 0.3;

const pairsOf = (text: string): string[] => {
  const words = text.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.slice(1).map((w, i) => `${words[i]} ${w}`);
};

export interface Passage {
  text: string;
  /** Vị trí bắt đầu trong bài, để nhảy tới đúng chỗ. */
  start: number;
}

/**
 * Chấm điểm bằng tỉ lệ cặp chữ liền nhau của câu cũng có trong đoạn bị bỏ duyệt.
 * Câu giống một đoạn vẫn còn duyệt hơn (hoặc bằng) thì bỏ qua, vì câu đó vẫn còn căn cứ.
 */
export function relatedPassages(article: string, withdrawn: string, approved: string[], limit = 4): Passage[] {
  const gone = new Set(pairsOf(withdrawn));
  const kept = approved.map((t) => new Set(pairsOf(t)));
  const found: (Passage & { score: number })[] = [];
  for (const m of article.matchAll(/[^\n]+?(?:[.!?;](?=\s)|(?=\n)|$)/g)) {
    const text = m[0].trim();
    const pairs = pairsOf(text);
    if (text.startsWith('#') || pairs.length < MIN_WORDS - 1) continue;
    const share = (set: Set<string>) => pairs.filter((p) => set.has(p)).length / pairs.length;
    const score = share(gone);
    if (score < MIN_SCORE || kept.some((set) => share(set) >= score)) continue;
    found.push({ text, start: m.index + m[0].indexOf(text), score });
  }
  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ text, start }) => ({ text, start }));
}
