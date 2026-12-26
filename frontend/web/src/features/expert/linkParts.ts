/** Tách tin nhắn thành chữ và đường dẫn để bấm được (UAT 26/12). Chỉ nhận http(s), và luôn hiện đúng địa chỉ sẽ mở. */
export interface TextPart {
  text: string;
  href?: string;
}

export function linkParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const hit of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    let url = hit[0].replace(/[.,;:!?…]+$/, '');
    // Dấu ngoặc đóng của câu, không phải của địa chỉ
    while (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1).replace(/[.,;:!?…]+$/, '');
    if (!URL.canParse(url)) continue;
    if (hit.index > last) parts.push({ text: text.slice(last, hit.index) });
    parts.push({ text: url, href: url });
    last = hit.index + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
