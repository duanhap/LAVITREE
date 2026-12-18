/**
 * UAT3-14 (loi-code/26): nguồn hiện "PHạm Văn Nam (Bắc Trung Nam Group) (Tác giả: PHạm Văn Nam)":
 * chữ hoa gõ nhầm và tên tác giả lặp lại. Chỉ sửa lúc hiển thị, không đổi dữ liệu gốc.
 */

/** Tách "Cơ quan (Tác giả: X)" hoặc "Cơ quan / Tác giả: X". Giống parseCombinedOrg ở trang quản trị, viết lại để chạy được bằng node --test. */
function splitOrg(raw: string | null | undefined): { org: string; author: string } {
  const text = (raw || '').trim();
  const m = text.match(/^(.*?)\s*(?:\((?:Tác giả|Author):\s*(.*?)\)|\/\s*(?:Tác giả|Author):\s*(.+))$/i);
  if (m) return { org: m[1].trim(), author: (m[2] ?? m[3] ?? '').trim() };
  if (/^(?:Tác giả|Author):/i.test(text)) return { org: '', author: text.replace(/^(?:Tác giả|Author):\s*/i, '').trim() };
  return { org: text, author: '' };
}

/** "PHạm" -> "Phạm": từ có hai chữ hoa đầu rồi chữ thường là gõ nhầm. Chữ viết tắt toàn hoa (BVTV) giữ nguyên. */
export function fixWordCase(text: string): string {
  return text.replace(/\p{Lu}{2}\p{Ll}+/gu, w => w[0] + w.slice(1).toLowerCase());
}

export function displaySourceOrg(raw: string | null | undefined): string {
  const { org, author } = splitOrg(raw);
  const o = fixWordCase(org);
  const a = fixWordCase(author);
  if (!a) return o;
  if (!o) return `Tác giả: ${a}`;
  if (o.toLowerCase().includes(a.toLowerCase())) return o;
  return `${o} (Tác giả: ${a})`;
}
