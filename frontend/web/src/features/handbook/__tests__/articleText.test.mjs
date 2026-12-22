import test from 'node:test';
import assert from 'node:assert/strict';
import { glossaryFor, isTreatmentHeading, mergeArticleSources, splitSourceSection, stripFaqSection } from '../articleText.ts';
import { nearScore } from '../../../lib/searchText.ts';

test('bỏ mục câu hỏi thường gặp, giữ mục sau nó', () => {
  const md = '## 1. Giới thiệu\nA\n## 5. Câu hỏi thường gặp (FAQ)\n### Có lây không?\nCó.\n## 6. Nguồn\nB';
  assert.equal(stripFaqSection(md), '## 1. Giới thiệu\nA\n## 6. Nguồn\nB');
  assert.equal(stripFaqSection('## Triệu chứng\nLá đốm'), '## Triệu chứng\nLá đốm');
});

test('nhận ra mục cách chữa', () => {
  assert.ok(isTreatmentHeading('4. Biện pháp quản lý tổng hợp (IPM)'));
  assert.ok(isTreatmentHeading('Cách chữa'));
  assert.ok(!isTreatmentHeading('2. Triệu chứng nhận biết'));
});

test('chỉ giải nghĩa chữ có trong bài', () => {
  assert.deepEqual(glossaryFor('Quản lý theo IPM').map((g) => g.term), ['IPM']);
  assert.deepEqual(glossaryFor('Lá có đốm nâu'), []);
});

test('tìm gần đúng: câu dài vẫn ra bệnh của đúng cây', () => {
  const q = 'khoai tay bi thoi la';
  const potato = nearScore(q, ['Bệnh mốc sương khoai tây', 'Khoai tây'], ['Lá có đốm thối nâu']);
  const tomato = nearScore(q, ['Bệnh mốc lá cà chua', 'Cà chua'], ['Lá vàng']);
  assert.ok(potato >= 0.5 && potato > tomato);
  assert.equal(nearScore('thán thư', ['Bệnh đốm vòng', 'Cà chua'], []), 0);
});

test('tách mục nguồn trong bài ra khỏi thân bài', () => {
  const md = '## 5. Bảng\nA\n\n## Nguồn tham khảo\n\n- Chi cục X, "Bệnh đốm lá, cách trừ", 2022. https://x.vn/a.html\n- Plantix (bản tiếng Việt), "Bệnh sọc lá". https://plantix.net/vi/b/\n## 6. Khác\nB';
  const { body, sources } = splitSourceSection(md);
  assert.equal(body, '## 5. Bảng\nA\n\n## 6. Khác\nB');
  assert.deepEqual(sources, [
    { organization: 'Chi cục X', sourceTitle: 'Bệnh đốm lá, cách trừ, 2022', sourceUrl: 'https://x.vn/a.html' },
    { organization: 'Plantix (bản tiếng Việt)', sourceTitle: 'Bệnh sọc lá', sourceUrl: 'https://plantix.net/vi/b/' },
  ]);
});

test('tên cơ quan có dấu phẩy, hoặc văn bản không có ngoặc kép', () => {
  const { sources } = splitSourceSection('## Nguồn tham khảo\n- Đại học A (Tạp chí B, C), "Bài D", 2017. https://a.edu/d\n- Bộ X, Thông tư 75, Phụ lục I. https://x.vn/1');
  assert.deepEqual(sources.map((s) => [s.organization, s.sourceTitle]), [
    ['Đại học A (Tạp chí B, C)', 'Bài D, 2017'],
    ['Bộ X', 'Thông tư 75, Phụ lục I'],
  ]);
});

test('nguồn không có link hoặc bài không có mục nguồn: giữ nguyên bài', () => {
  const md = '## Nguồn tham khảo\n- Sách giáo khoa Bảo vệ thực vật';
  assert.deepEqual(splitSourceSection(md), { body: md, sources: [] });
  assert.deepEqual(splitSourceSection('## Triệu chứng\nLá đốm'), { body: '## Triệu chứng\nLá đốm', sources: [] });
});

test('gộp nguồn: giữ số cũ, bỏ link trùng', () => {
  const old = [{ index: 1, key: 'a', organization: 'NC State', sourceTitle: 'T', sourceUrl: 'https://nc.edu/leaf' }];
  const merged = mergeArticleSources(old, [
    { organization: 'NC State', sourceTitle: 'T', sourceUrl: 'https://nc.edu/leaf/' },
    { organization: 'Sở X', sourceTitle: 'Y', sourceUrl: 'https://x.vn/y' },
  ]);
  assert.deepEqual(merged.map((r) => [r.index, r.sourceUrl]), [[1, 'https://nc.edu/leaf'], [2, 'https://x.vn/y']]);
});
