import test from 'node:test';
import assert from 'node:assert/strict';
import { applyLargeText, LARGE_TEXT_CLASS, readLargeText, saveLargeText } from '../largeText.ts';

function memoryStore() {
  const data = new Map();
  return {
    getItem: k => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: k => data.delete(k),
  };
}

test('mặc định tắt, bật rồi thì nhớ, tắt thì xóa', () => {
  const store = memoryStore();
  assert.equal(readLargeText(store), false);
  saveLargeText(true, store);
  assert.equal(readLargeText(store), true);
  saveLargeText(false, store);
  assert.equal(readLargeText(store), false);
});

test('trình duyệt chặn lưu thì không lỗi', () => {
  const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() {} };
  assert.equal(readLargeText(broken), false);
  assert.doesNotThrow(() => saveLargeText(true, broken));
  assert.equal(readLargeText(null), false);
});

test('bật/tắt lớp trên thẻ html', () => {
  const classes = new Set();
  const root = { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } };
  applyLargeText(true, root);
  assert.ok(classes.has(LARGE_TEXT_CLASS));
  applyLargeText(false, root);
  assert.ok(!classes.has(LARGE_TEXT_CLASS));
});
