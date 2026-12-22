import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDiseaseArticle } from '../buildDiseaseArticle.ts';

const doan = (id, unitType, sourceUrl) => ({
  id,
  unitType,
  sourceUrl,
  sourceTitle: `Bài ${sourceUrl}`,
  organization: 'Cơ quan A',
  evidenceText: `Nội dung kiểm duyệt đủ dài của đoạn ${id}.`,
});

test('nguồn chỉ dùng ở mục Tổng quan vẫn nằm cuối danh sách, số trích dẫn trong bài giữ nguyên', () => {
  const bai = buildDiseaseArticle([
    doan('a', 'SUMMARY', 'https://tong-quan.vn/1'),
    doan('b', 'SUMMARY', 'https://chung.vn/2'),
    doan('c', 'SYMPTOMS', 'https://chung.vn/2'),
    doan('d', 'PREVENTION', 'https://phong.vn/3'),
  ]);

  assert.deepEqual(
    bai.references.map((r) => [r.index, r.sourceUrl]),
    [[1, 'https://chung.vn/2'], [2, 'https://phong.vn/3'], [3, 'https://tong-quan.vn/1']]
  );
  assert.equal(bai.references.length, bai.totalUniqueSources);

  const soTrichDan = Object.fromEntries(
    bai.sections.flatMap((s) => s.paragraphs.map((p) => [p.id, p.refIndex]))
  );
  assert.deepEqual(soTrichDan, { a: 0, b: 0, c: 1, d: 2 });
});
