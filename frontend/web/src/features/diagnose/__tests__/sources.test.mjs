import test from 'node:test';
import assert from 'node:assert/strict';
import { uniqueSources } from '../sources.ts';

test('uniqueSources: cùng đường dẫn (khác #, / cuối, hoa thường) chỉ giữ lần đầu', () => {
  const out = uniqueSources([
    { url: 'https://a.vn/doc', title: 'A' },
    { url: 'https://A.vn/doc/', title: 'A (trích 2)' },
    { url: 'https://a.vn/doc#p3', title: 'A (trích 3)' },
    { url: 'https://b.vn/x', title: 'B' },
    { url: '', title: 'Không link' },
    { url: null, title: 'không link' },
  ]);
  assert.deepEqual(out.map((s) => s.title), ['A', 'B', 'Không link']);
});
