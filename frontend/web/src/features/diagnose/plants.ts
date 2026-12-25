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

/** Hai lựa chọn không phải tên cây. '' là chưa chọn. */
export const OTHER_PLANT = 'other';
export const UNKNOWN_PLANT = 'unknown';

/** Mã cây gửi kèm ảnh; "Không biết", "Cây khác" hoặc chưa chọn thì null. */
export function plantParam(choice: string | null | undefined): string | null {
  return PLANTS.some((p) => p.key === choice) ? (choice as string) : null;
}

/** Tin gửi chuyên gia kèm ảnh cây Lavi chưa học. */
export function unsupportedPlantMessage(plantName: string, notes: string): string {
  const name = plantName.trim();
  return [`Nhờ chuyên gia xem ảnh lá: ${name || 'cây chưa rõ tên'} (Lavi chưa học cây này).`, notes.trim()].filter(Boolean).join('\n');
}

export function plantKeyOf(classCode: string | null | undefined): string | null {
  const i = (classCode ?? '').indexOf('___');
  return i > 0 ? (classCode as string).slice(0, i) : null;
}

export function plantNameOf(key: string | null | undefined): string | null {
  return PLANTS.find((p) => p.key === key)?.name ?? null;
}

/** Chữ người dùng hay gõ cho từng cây. Tên một chữ (nho, táo, cam...) chỉ tính khi đi sau "lá / cây / vườn...". */
const PLANT_WORDS: ReadonlyArray<[string, string]> = [
  ['Tomato', 'cà chua(?! thân gỗ)'],
  ['Potato', 'khoai tây'],
  ['Corn_(maize)', 'ngô|bắp(?! cải)'],
  ['Pepper,_bell', 'ớt chuông|ớt'],
  ['Grape', 'nho'],
  ['Apple', 'táo(?! ta(?!\\p{L}))(?! tàu)'],
  ['Strawberry', 'dâu tây|dâu(?! tằm)(?! da)'],
  ['Peach', 'đào(?! lộn hột)'],
  ['Cherry_(including_sour)', 'anh đào|cherry'],
];
const PLANT_PREFIX = '(?:lá|cây|vườn|ruộng|giàn|quả|trái|gốc|bệnh)';

/**
 * Cây người dùng nói trong câu gửi kèm ảnh, để máy chỉ xét bệnh của cây đó (23/12: hỏi "lá dâu tây" mà máy trả lời bệnh nho).
 * Nói từ hai cây, có chữ "không phải", hoặc cây máy chỉ biết một loại (cam, bí...) thì trả null: để máy tự nhận.
 */
export function plantKeyFromText(text: string | null | undefined): string | null {
  const t = (text ?? '').normalize('NFC').toLowerCase();
  if (!t || /không phải|đâu phải|ko phải/.test(t)) return null;
  const found = PLANT_WORDS.filter(([key, words]) =>
    words.split('|').some((w) => {
      const single = !/^\S+ \S+$/.test(w.replace(/\(.*\)/, '')) && w !== 'cherry';
      const before = single ? `(?<!\\p{L})${PLANT_PREFIX} ` : '(?<!\\p{L})';
      return new RegExp(`${before}${w}(?!\\p{L})`, 'u').test(t) && !(key === 'Peach' && t.includes('anh đào'));
    }),
  );
  return found.length === 1 ? found[0][0] : null;
}

/** Cây mà model chỉ có đúng một lớp. Chọn cây này thì kết quả luôn là lớp đó với 100%, nên % không có nghĩa. */
const SINGLE_CLASS: Record<string, 'healthy' | 'disease'> = {
  Orange: 'disease',
  Squash: 'disease',
  Soybean: 'healthy',
  Raspberry: 'healthy',
  Blueberry: 'healthy',
};

/** 'healthy' | 'disease' = lớp duy nhất máy biết ở cây này; null = cây máy phân biệt được nhiều loại. */
export function singleClassOf(classCode: string | null | undefined): 'healthy' | 'disease' | null {
  return SINGLE_CLASS[plantKeyOf(classCode) ?? ''] ?? null;
}

/** Lời nói thật khi máy chỉ biết một loại ở cây này. */
export function limitedPlantText(classCode: string | null | undefined): { title: string; body: string } | null {
  const kind = singleClassOf(classCode);
  if (!kind) return null;
  const plant = (plantNameOf(plantKeyOf(classCode)) ?? 'cây này').toLowerCase();
  return kind === 'healthy'
    ? {
        title: `Lavi chưa biết bệnh nào của ${plant}`,
        body: 'Lavi mới học lá khỏe của cây này, nên lá bệnh cũng có thể bị nhận là khỏe. Lá xanh đều, không đốm thì bạn yên tâm. Lá có đốm, vàng hay héo thì nhờ chuyên gia xem nhé.',
      }
    : {
        title: `Ở ${plant}, Lavi mới biết đúng một bệnh này`,
        body: 'Lavi chưa phân biệt được với lá khỏe hoặc bệnh khác. Bạn so với ảnh mẫu và nhờ chuyên gia xem trước khi phun thuốc hay chặt bỏ cây nhé.',
      };
}
