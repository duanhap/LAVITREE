import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { VN_LOCATIONS, VN_PROVINCES, formatLocation, parseLocation } from '../vnLocations.ts';

test('đủ 34 tỉnh thành', () => assert.equal(VN_PROVINCES.length, 34));

test('mọi lựa chọn ghi ra rồi đọc lại vẫn đúng tỉnh', () => {
  for (const p of VN_PROVINCES) {
    for (const a of ['', ...VN_LOCATIONS[p]]) {
      const value = formatLocation(p, a);
      const back = parseLocation(value);
      assert.equal(back.legacy, null, value);
      assert.equal(back.province, p, value);
      assert.equal(formatLocation(back.province, back.area), value);
    }
  }
});

test('tên khu vực đứng một mình suy ra tỉnh, chữ gõ tay cũ được giữ nguyên', () => {
  assert.deepEqual(parseLocation('đà lạt'), { province: 'Lâm Đồng', area: 'Đà Lạt', legacy: null });
  assert.deepEqual(parseLocation('Xã Hiệp An, Đức Trọng'), { province: '', area: '', legacy: 'Xã Hiệp An, Đức Trọng' });
  assert.equal(parseLocation(null).legacy, null);
});

test('mọi địa điểm đều có trong bảng thời tiết của Core', () => {
  const cs = readFileSync(
    new URL('../../../../../backend/core-api/src/Lavitree.Infrastructure/Services/WeatherLocationMap.cs', import.meta.url),
    'utf8'
  );
  for (const p of VN_PROVINCES) {
    for (const name of [p, ...VN_LOCATIONS[p]]) {
      assert.ok(cs.includes(`["${name.toLocaleLowerCase('vi')}"]`), name);
    }
  }
});
