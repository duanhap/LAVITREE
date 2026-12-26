import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkParts } from '../linkParts.ts';

test('đường dẫn trong tin nhắn bấm được, dấu câu ở ngoài', () => {
  const text = 'Xem https://lavitree.io.vn/store/7. Rồi (https://a.vn/b_(c)) nhé';
  const parts = linkParts(text);
  assert.deepEqual(parts.filter((p) => p.href).map((p) => p.href), ['https://lavitree.io.vn/store/7', 'https://a.vn/b_(c)']);
  assert.equal(parts.map((p) => p.text).join(''), text);
});

test('chỉ nhận http(s), chữ thường giữ nguyên', () => {
  for (const t of ['', 'chào bác', 'javascript:alert(1)', 'https://']) {
    assert.equal(linkParts(t).some((p) => p.href), false);
    assert.equal(linkParts(t).map((p) => p.text).join(''), t);
  }
});
