import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSubItemMarkdown, isSubMeasureHeading } from '../subMeasureHeading.ts';

// Danh sách câu/tiêu đề giữ giống test Core ArticleParagraphVerbatimTests.cs
const SENTENCES = [
  'Biện pháp canh tác quan trọng nhất là thu gom lá bệnh và tỉa cành sát gốc.',
  'Biện pháp sinh học có hiệu quả không? Có, nếu phun sớm!',
  'Biện pháp canh tác: Thu gom, tiêu hủy tàn dư cây bệnh sau mỗi vụ.',
  'Biện pháp hóa học: luân phiên hoạt chất',
  'Kỹ thuật chăm sóc gồm tưới gốc, bón cân đối và tỉa lá già…',
  'Lưu ý khi phun thuốc phải mang đồ bảo hộ và "đọc kỹ nhãn."',
  '1. Biện pháp canh tác là nền tảng của quản lý dịch hại. Cần làm từ đầu vụ',
  'Phương pháp xử lý đất trước khi trồng bằng vôi bột kết hợp phơi ải trong nhiều tuần liên tục giúp giảm đáng kể nguồn nấm bệnh còn tồn lưu từ vụ trước trên ruộng',
];

const HEADINGS = [
  ['Biện pháp canh tác', '### Biện pháp canh tác:'],
  ['Biện pháp canh tác:', '### Biện pháp canh tác:'],
  ['**Biện pháp sinh học:**', '### Biện pháp sinh học:'],
  ['### 4.1. Biện pháp hóa học', '### 4.1. Biện pháp hóa học:'],
  ['Biện pháp vật lý', '### Biện pháp vật lý:'],
  ['Biện pháp sinh học (nấm Trichoderma spp. và Bacillus)', '### Biện pháp sinh học (nấm Trichoderma spp. và Bacillus):'],
  ['Lưu ý khi phun thuốc', '### Lưu ý khi phun thuốc:'],
];

for (const sentence of SENTENCES) {
  test(`câu hoàn chỉnh giữ nguyên từng ký tự: ${sentence.slice(0, 45)}`, () => {
    assert.equal(isSubMeasureHeading(sentence), false);
    assert.equal(formatSubItemMarkdown(sentence), sentence);
  });
}

for (const [heading, expected] of HEADINGS) {
  test(`tiêu đề ngắn vẫn thành tiêu đề: ${heading}`, () => {
    assert.equal(isSubMeasureHeading(heading), true);
    assert.equal(formatSubItemMarkdown(heading), expected);
  });
}
