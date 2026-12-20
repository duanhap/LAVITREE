import test from 'node:test';
import assert from 'node:assert/strict';
import { glossaryFor, isTreatmentHeading, stripFaqSection } from '../articleText.ts';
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
