import test from 'node:test';
import assert from 'node:assert/strict';
import { claimAutoReload, isChunkLoadError } from '../chunkReload.ts';

const memory = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};
const missing = (file) => new Error(`Failed to fetch dynamically imported module: https://a.vn/assets/${file}`);
const env = (storage, extra) => ({ storage, online: true, pathname: '/history', ...extra });

test('nhận ra lỗi thiếu tệp trang của Chrome, Firefox, Safari và CSS', () => {
  assert.ok(isChunkLoadError(missing('a.js')));
  assert.ok(isChunkLoadError(new Error('error loading dynamically imported module: x')));
  assert.ok(isChunkLoadError(new Error('Importing a module script failed.')));
  assert.ok(isChunkLoadError(new Error('Unable to preload CSS for /assets/a.css')));
  assert.ok(!isChunkLoadError(new Error("Cannot read properties of undefined (reading 'x')")));
  assert.ok(!isChunkLoadError(null));
});

test('mỗi lỗi chỉ tự tải lại một lần, bản deploy sau được thêm một lần', () => {
  const s = memory();
  assert.equal(claimAutoReload(missing('History-1.js'), env(s)), true);
  assert.equal(claimAutoReload(missing('History-1.js'), env(s)), false);
  assert.equal(claimAutoReload(missing('History-2.js'), env(s)), true);
  assert.equal(claimAutoReload(missing('History-2.js'), env(s)), false);
});

test('không tự tải lại: lỗi khác, mất mạng, không ghi nhớ được', () => {
  assert.equal(claimAutoReload(new Error('lỗi hiển thị'), env(memory())), false);
  assert.equal(claimAutoReload(missing('a.js'), env(memory(), { online: false })), false);
  assert.equal(claimAutoReload(missing('a.js'), env({ getItem: () => null, setItem: () => { throw new Error('đầy'); } })), false);
  assert.equal(claimAutoReload(missing('a.js'), env({ getItem: () => null, setItem: () => {} })), false);
});

test('dữ liệu nhớ bị hỏng thì không tải lại', () => {
  const s = memory();
  s.setItem('lavitree_chunk_reloaded', '{hỏng');
  assert.equal(claimAutoReload(missing('a.js'), env(s)), false);
});
