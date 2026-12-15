/** Nhãn ngắn cho số đỏ: 1–9, quá 9 thì "9+". */
export function badgeText(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? '9+' : String(count);
}
