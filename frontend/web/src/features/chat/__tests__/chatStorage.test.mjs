import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = new Proxy(
  {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: k => void store.delete(k),
  },
  {
    ownKeys: () => [...store.keys()],
    getOwnPropertyDescriptor: (_t, k) => (store.has(k) ? { enumerable: true, configurable: true } : undefined),
  }
);
const { ageHarvestDays, clearAccountChatStorage, dropInlineImages, readStoredSessions, removeFromGuestStorage, sessionsStorageKey, LOCATION_STORAGE_KEY } =
  await import('../chatStorage.ts');

const session = (id, days, extra = {}) => ({
  id, title: id, createdAt: '2026-12-01T02:00:00Z', updatedAt: '2026-12-01T02:00:00Z', messages: [],
  contextParams: { location: '', harvest_days_left: days, current_disease_code: null }, ...extra,
});
const at = iso => new Date(iso).getTime();

test('ngày thu hoạch giảm theo lịch Việt Nam và không trừ hai lần', () => {
  const once = ageHarvestDays(session('a', 20), at('2026-12-19T02:00:00Z'));
  assert.equal(once.contextParams.harvest_days_left, 2);
  assert.equal(ageHarvestDays(once, at('2026-12-19T03:00:00Z')).contextParams.harvest_days_left, 2);
  assert.equal(ageHarvestDays(once, at('2026-12-30T03:00:00Z')).contextParams.harvest_days_left, 0);
  // 16:30Z và 17:30Z là hai ngày khác nhau ở Việt Nam
  const late = session('b', 5, { updatedAt: '2026-12-01T16:30:00Z' });
  assert.equal(ageHarvestDays(late, at('2026-12-01T17:30:00Z')).contextParams.harvest_days_left, 4);
  assert.equal(ageHarvestDays(session('c', null)).contextParams.harvest_days_left, null);
});

test('mỗi tài khoản một khóa, khách không thấy phiên của tài khoản', () => {
  store.clear();
  store.set(sessionsStorageKey('u1'), JSON.stringify([session('mine', null)]));
  store.set(sessionsStorageKey(null), JSON.stringify([session('guest', null), session('old', null, { fromServer: true })]));
  assert.deepEqual(readStoredSessions('u1').map(s => s.id), ['mine']);
  assert.deepEqual(readStoredSessions('u2'), []);
  assert.deepEqual(readStoredSessions(null).map(s => s.id), ['guest']);
  removeFromGuestStorage(['guest']);
  assert.deepEqual(readStoredSessions(null), []);
});

test('đăng xuất xóa lịch sử tài khoản và địa phương, giữ lịch sử khách', () => {
  store.clear();
  store.set(sessionsStorageKey('u1'), '[]');
  store.set(sessionsStorageKey(null), '[]');
  store.set(LOCATION_STORAGE_KEY, 'Đà Lạt');
  clearAccountChatStorage();
  assert.deepEqual([...store.keys()], [sessionsStorageKey(null)]);
});

test('ảnh tô màu dạng base64 của khách không ghi vào bộ nhớ, link ảnh đã lưu thì giữ', () => {
  const msg = diag => ({ id: 'm', role: 'assistant', content: 'x', timestamp: '', image_diagnosis: { disease_name: 'Mốc sương', ...diag } });
  const guest = dropInlineImages(msg({ original_image_url: 'data:image/jpeg;base64,AA', gradcam_image_url: 'data:image/jpeg;base64,BB' }));
  assert.deepEqual(guest.image_diagnosis, { disease_name: 'Mốc sương' });
  const saved = msg({ original_image_url: 'https://x/a.jpg', gradcam_image_url: 'https://x/b.jpg' });
  assert.equal(dropInlineImages(saved), saved);
});
