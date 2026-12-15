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
    disease_code: classCode,
  };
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

