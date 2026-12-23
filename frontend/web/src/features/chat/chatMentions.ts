import type { ChatContextAttachment } from './types';

export function foldMentionText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function attachmentFromDisease(
  classCode: string,
  diseaseNameVi: string,
  plantName?: string | null,
  sourceNote = 'Từ Sổ tay / Chẩn đoán'
): ChatContextAttachment {
  const parts = [plantName, sourceNote].filter(Boolean);
  return {
    id: `disease:${classCode}`,
    kind: 'disease',
    label: diseaseNameVi,
    note: parts.join(' · ') || null,
    plant: plantName ?? null,
    disease_code: classCode,
  };
}

/** "Ớt / Ớt chuông" và "Ớt chuông", "Bí" và "Bí đỏ" là cùng cây; "Bí ngô" không phải "Ngô". Thiếu tên thì coi như cùng. */
export function isSamePlant(a?: string | null, b?: string | null): boolean {
  const names = (s?: string | null) =>
    foldMentionText(s ?? '').split(/[/,()]/).map((n) => n.trim()).filter(Boolean);
  const mine = names(a);
  const theirs = names(b);
  if (mine.length === 0 || theirs.length === 0) return true;
  return mine.some((x) => theirs.some((y) => x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `)));
}

/** Dòng chữ nhỏ cạnh các thẻ @: gắn cả vườn lẫn bệnh thì gợi ý nên hỏi gì. */
export function attachmentHint(attachments: readonly ChatContextAttachment[]): string {
  const garden = attachments.find((a) => a.kind !== 'disease');
  const disease = attachments.find((a) => a.kind === 'disease');
  if (!garden || !disease) return 'Chỉ gắn cho câu này · xóa × để hỏi chủ đề khác';
  return isSamePlant(garden.plant, disease.plant)
    ? 'Ví dụ: "Vườn này có phải bị bệnh này không?"'
    : `Bệnh của cây ${disease.plant}, vườn trồng ${garden.plant}. Ví dụ: "Bệnh này có lây sang vườn không?"`;
}

/**
 * Thay thế đính kèm cùng nhóm (mỗi câu hỏi tối đa 1 kế hoạch/bước và/hoặc 1 bệnh)
 * để tránh gửi hai plan_id xung đột nhau.
 */
export function mergeChatAttachment(
  prev: ChatContextAttachment[],
  next: ChatContextAttachment
): ChatContextAttachment[] {
  const isPlanGroup = (k: ChatContextAttachment['kind']) => k === 'plan' || k === 'step';
  const filtered = prev.filter((item) =>
    isPlanGroup(next.kind) ? !isPlanGroup(item.kind) : item.kind !== next.kind
  );
  return [...filtered, next];
}

/** Trích từ khóa sau dấu `@` ở cuối đoạn văn bản trước con trỏ (cho phép dấu cách, vd `@cà chua` -> `cà chua`). */
export function findTrailingMentionQuery(
  value: string,
  cursorPos: number | null
): { query: string; startIndex: number } | null {
  const pos = cursorPos ?? value.length;
  const head = value.slice(0, pos);
  const match = head.match(/(?:^|\s)@([^\r\n@]{0,40})$/);
  if (!match) return null;
  const startIndex = head.lastIndexOf('@');
  if (startIndex < 0) return null;
  return { query: match[1] || '', startIndex };
}

