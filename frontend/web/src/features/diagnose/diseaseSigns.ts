/**
 * Dấu hiệu nhận biết ngắn của từng bệnh, để bà con đối chiếu lá thật với ảnh mẫu ở trang kết quả khám.
 * Rút gọn từ phần tóm tắt và triệu chứng của bài Sổ tay cùng mã bệnh; bài đầy đủ vẫn nằm trong Sổ tay.
 */
export const DISEASE_SIGNS: Readonly<Record<string, readonly string[]>> = {
  Apple___Apple_scab: ['Đốm xanh ô liu, sờ như nhung, trên mặt lá', 'Quả có sẹo đen sần sùi, dễ nứt'],
  Apple___Black_rot: ['Đốm lá tròn viền tía, nhìn như mắt ếch', 'Quả thối nâu có các vòng tròn lồng nhau'],
  Apple___Cedar_apple_rust: ['Đốm màu gỉ sắt, quanh đốm có quầng vàng', 'Về sau đốm chuyển nâu đỏ rồi nâu đen'],
  'Cherry_(including_sour)___Powdery_mildew': ['Lớp bột trắng như phấn, rõ ở mặt dưới lá non', 'Lá xoăn lại và giòn'],
  'Corn_(maize)___Cercospora_leaf_spot Gray_leaf_spot': ['Vết hình chữ nhật dài, chạy dọc theo gân lá', 'Màu xám đến nâu nhạt'],
  'Corn_(maize)___Common_rust_': ['Nhiều nốt nhỏ màu vàng cam đến nâu đỏ như bột gỉ sắt', 'Có ở cả hai mặt lá'],
  'Corn_(maize)___Northern_Leaf_Blight': ['Vết to, dài, hai đầu nhọn như con thoi', 'Giữa vết nâu sáng, viền nâu tối'],
  Grape___Black_rot: ['Lá có đốm nâu viền sẫm', 'Quả lõm, nhăn rồi teo khô lại'],
  'Grape___Esca_(Black_Measles)': ['Lá có sọc vằn vàng nâu ở giữa các gân', 'Gân lá còn xanh trong khi phần giữa khô đi'],
  'Grape___Leaf_blight_(Isariopsis_Leaf_Spot)': ['Đốm nâu hoặc nâu tím, sau chuyển đen', 'Đốm rải rác, hình dạng không đều, lá loang lổ'],
  'Orange___Haunglongbing_(Citrus_greening)': ['Lá vàng loang lổ, hai nửa lá vàng không đều nhau', 'Gân lá vẫn còn xanh'],
  Peach___Bacterial_spot: ['Đốm nhỏ viền nâu, quanh đốm ngả vàng', 'Giữa đốm khô rụng, lá thủng lỗ chỗ'],
  'Pepper,_bell___Bacterial_spot': ['Đốm nhỏ như sũng nước, có quầng vàng', 'Quả nổi vết sần như mụn cóc'],
  Potato___Early_blight: ['Đốm nâu đen có các vòng tròn lồng nhau như bia bắn', 'Thường ở lá già phía dưới trước'],
  Potato___Late_blight: ['Mảng nâu xám như bị úng nước', 'Trời ẩm, mặt dưới lá có lớp mốc trắng'],
  Squash___Powdery_mildew: ['Lớp phấn trắng mịn phủ trên mặt lá', 'Lá vàng dần rồi khô'],
  Strawberry___Leaf_scorch: ['Nhiều đốm nhỏ tím sẫm hoặc đỏ, lan dần ra', 'Mép lá quăn, khô nâu như bị cháy'],
  Tomato___Bacterial_spot: ['Đốm nhỏ sẫm màu, có góc cạnh, nằm rải rác', 'Quanh đốm lá ngả vàng, lá non có thể xoắn'],
  Tomato___Early_blight: ['Đốm nâu có các vòng tròn lồng nhau như bia bắn', 'Lá già phía dưới bị trước, quanh đốm vàng'],
  Tomato___Late_blight: ['Mảng xám xanh như úng nước, thường từ mép hoặc chóp lá', 'Trời ẩm, mặt dưới lá có lớp mốc trắng'],
  Tomato___Leaf_Mold: ['Mặt trên lá có đốm vàng nhạt, ranh giới mờ', 'Lật mặt dưới thấy lớp mốc mượt màu nâu ô liu'],
  Tomato___Septoria_leaf_spot: ['Rất nhiều đốm tròn nhỏ, viền đen, giữa màu xám', 'Lá già phía dưới bị trước'],
  'Tomato___Spider_mites Two-spotted_spider_mite': ['Mặt trên lá lấm tấm chấm vàng, loang lổ', 'Mặt dưới có tơ mỏng và con nhện rất nhỏ'],
  Tomato___Target_Spot: ['Đốm nâu có vòng tròn lồng nhau, nhỏ và nhiều', 'Quả có vết lõm, có khi nứt hình chữ X'],
  Tomato___Tomato_Yellow_Leaf_Curl_Virus: ['Lá ngọn nhỏ, cuốn cong lên, vàng ở mép', 'Cây thấp lùn, không có đốm nâu'],
  Tomato___Tomato_mosaic_virus: ['Lá loang lổ chỗ xanh đậm chỗ vàng nhạt', 'Lá nhăn, méo; không có đốm nâu'],
};

const HEALTHY_SIGNS: readonly string[] = ['Lá xanh đều, không có đốm hay mảng lạ', 'Lá phẳng, không xoăn, mặt dưới không có mốc'];

export function signsOf(classCode: string): readonly string[] {
  return classCode.endsWith('___healthy') ? HEALTHY_SIGNS : DISEASE_SIGNS[classCode] ?? [];
}

/**
 * Bệnh thứ 2, thứ 3 mở sẵn khi máy còn phân vân: kết quả chưa chắc, hoặc bệnh đó được từ 5% trở lên.
 * Bệnh máy đoán (vị trí 0) luôn mở.
 */
export function openByDefault(index: number, confidence: number, unsure: boolean): boolean {
  return index === 0 || unsure || confidence >= 0.05;
}

/**
 * Chọn ảnh mẫu để đối chiếu: tối đa 5 ảnh chụp ngoài vườn trước (có cả quả, thân), rồi tới ảnh lá đơn từ nhẹ tới nặng,
 * còn chỗ thì thêm ảnh ngoài vườn. API trả ảnh mới nhất trước nên ảnh cùng bộ phải xếp lại theo id.
 */
export function pickCompareImages<T extends { id: number; credit?: string | null }>(images: readonly T[], max = 9): T[] {
  const byId = [...images].sort((a, b) => a.id - b.id);
  const isLab = (img: T) => (img.credit ?? '').startsWith('PlantVillage');
  const field = byId.filter((img) => !isLab(img));
  return [...field.slice(0, 5), ...byId.filter(isLab), ...field.slice(5)].slice(0, max);
}

const PART_NAMES: Record<string, string> = { LEAF: 'Lá', FRUIT: 'Quả', STEM: 'Thân', WHOLE_PLANT: 'Cả cây' };

/** Ảnh này là bộ phận gì của cây gì, ví dụ "Quả cà chua" (góp ý 22/12: ảnh mẫu không ghi thì không biết của cây nào). */
export function partLabel(plantPart: string | null | undefined, plantName: string | null): string {
  const part = PART_NAMES[plantPart ?? ''] ?? '';
  const plant = (plantName ?? '').toLowerCase();
  if (part && plant) return `${part} ${plant}`;
  return part || plantName || '';
}
