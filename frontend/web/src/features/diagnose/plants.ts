/** UAT 22/12: 14 cây model nhận biết. `key` là phần trước "___" của mã lớp, gửi kèm ảnh để máy chỉ xét bệnh của cây đó. */
export const PLANTS: ReadonlyArray<{ key: string; name: string }> = [
  { key: 'Tomato', name: 'Cà chua' },
  { key: 'Potato', name: 'Khoai tây' },
  { key: 'Corn_(maize)', name: 'Ngô (bắp)' },
  { key: 'Pepper,_bell', name: 'Ớt chuông' },
  { key: 'Grape', name: 'Nho' },
  { key: 'Apple', name: 'Táo' },
  { key: 'Orange', name: 'Cam, cây có múi' },
  { key: 'Strawberry', name: 'Dâu tây' },
  { key: 'Soybean', name: 'Đậu nành' },
  { key: 'Squash', name: 'Bí đỏ, bí ngô' },
  { key: 'Peach', name: 'Đào' },
  { key: 'Cherry_(including_sour)', name: 'Anh đào (cherry)' },
  { key: 'Blueberry', name: 'Việt quất' },
  { key: 'Raspberry', name: 'Mâm xôi' },
];

export function plantKeyOf(classCode: string | null | undefined): string | null {
  const i = (classCode ?? '').indexOf('___');
  return i > 0 ? (classCode as string).slice(0, i) : null;
}

export function plantNameOf(key: string | null | undefined): string | null {
  return PLANTS.find((p) => p.key === key)?.name ?? null;
}
