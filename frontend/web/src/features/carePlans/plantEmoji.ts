const EMOJI: Array<[string, string]> = [
  ['cà chua', '🍅'],
  ['khoai tây', '🥔'],
  ['bí', '🎃'], // trước 'ngô' vì có "Bí ngô"
  ['ngô', '🌽'],
  ['bắp', '🌽'],
  ['nho', '🍇'],
  ['ớt', '🫑'],
  ['cam', '🍊'],
  ['anh đào', '🍒'],
  ['đào', '🍑'],
  ['táo', '🍎'],
  ['dâu', '🍓'],
  ['việt quất', '🫐'],
  ['lúa', '🌾'],
];

/** Biểu tượng của loài cây; cây chưa có biểu tượng riêng hoặc chưa chọn cây dùng mầm cây. */
export function plantEmoji(plantName: string | null | undefined): string {
  const name = (plantName || '').toLocaleLowerCase('vi');
  return EMOJI.find(([key]) => name.includes(key))?.[1] ?? '🌱';
}
