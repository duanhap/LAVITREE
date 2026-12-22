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
