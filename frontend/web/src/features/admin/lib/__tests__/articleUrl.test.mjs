import test from 'node:test';
import assert from 'node:assert/strict';
import { articleUrlKey } from '../url.ts';

const CLEAN = 'https://nguyenlieusinhhoc.com/cay-nho-bi-chay-la';

test('cùng một bài dù link có đuôi theo dõi hay viết khác', () => {
  for (const u of [
    'https://nguyenlieusinhhoc.com/cay-nho-bi-chay-la/',
    'https://nguyenlieusinhhoc.com/cay-nho-bi-chay-la/?srsltid=AfmBOoq3xYz',
    'http://www.NguyenLieuSinhHoc.com/cay-nho-bi-chay-la?utm_source=fb&fbclid=abc#binh-luan',
    ' https://nguyenlieusinhhoc.com/cay-nho-bi-chay-la?gclid=1&gad_source=1&_gl=x&zarsrc=31 ',
  ]) assert.equal(articleUrlKey(u), CLEAN, u);
});

test('giữ tham số chọn bài, link lỗi trả nguyên văn chữ thường', () => {
  assert.equal(articleUrlKey('https://example.vn/tin?id=42&srsltid=x'), 'https://example.vn/tin?id=42');
  assert.equal(articleUrlKey('Tài liệu nội bộ'), 'tài liệu nội bộ');
  assert.equal(articleUrlKey(null), '');
});
