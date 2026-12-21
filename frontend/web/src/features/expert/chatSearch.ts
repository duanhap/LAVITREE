import { caseTitle, type ThreadMessage, type TimelineCase } from './thread.ts';

/** Tìm trong đoạn chat chuyên gia (UAT 21/12): gõ "mốc sương", "phun" ra lần gửi và tin nhắn có chữ đó. */
export interface ChatHit {
  kind: 'case' | 'message';
  id: string;
  title: string;
  snippet: string;
  at: string;
}

export const fold = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

function snippetAround(text: string, q: string, span = 40): string {
  const i = fold(text).indexOf(q);
  if (i < 0) return text.slice(0, span * 2);
  const start = Math.max(0, i - span);
  return (start > 0 ? '…' : '') + text.slice(start, i + q.length + span).trim() + (i + q.length + span < text.length ? '…' : '');
}

export function searchChat(cases: ReadonlyArray<TimelineCase>, messages: ReadonlyArray<ThreadMessage>, query: string, max = 30): ChatHit[] {
  const q = fold(query.trim());
  if (q.length < 2) return [];
  const hits: ChatHit[] = [];
  for (const c of cases) {
    const text = [caseTitle(c), c.notes, c.question].filter(Boolean).join(' · ');
    if (fold(text).includes(q)) hits.push({ kind: 'case', id: c.id, title: caseTitle(c), snippet: snippetAround(text, q), at: c.opened_at });
  }
  for (const m of messages) {
    if (m.kind === 'REOPENED' || !m.body || !fold(m.body).includes(q)) continue;
    hits.push({ kind: 'message', id: String(m.id), title: m.sender_name, snippet: snippetAround(m.body, q), at: m.created_at });
  }
  return hits.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, max);
}
