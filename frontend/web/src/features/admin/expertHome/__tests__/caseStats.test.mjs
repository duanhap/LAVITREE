import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyCases, topDiseases, vnDay } from '../caseStats.ts';

const now = new Date('2026-12-26T10:00:00Z');
const row = (createdAt, diseaseName, more = {}) => ({ createdAt, diseaseName, ...more });

test('ngày tính theo giờ Việt Nam', () => {
  assert.equal(vnDay('2026-12-25T18:00:00Z'), '2026-12-26');
  assert.equal(vnDay('sai'), null);
});

test('đủ ngày kể cả ngày trống, ca gửi và ca kết luận đếm theo ngày của nó', () => {
  const points = dailyCases(
    [
      row('2026-12-25T18:00:00Z', 'A'),
      row('2026-12-24T03:00:00Z', 'A', { expertReviewedAt: '2026-12-26T03:00:00Z' }),
      row('2026-11-01T03:00:00Z', 'A'),
    ],
    3,
    now
  );
  assert.deepEqual(points, [
    { date: '2026-12-24', sent: 1, concluded: 0 },
    { date: '2026-12-25', sent: 0, concluded: 0 },
    { date: '2026-12-26', sent: 1, concluded: 1 },
  ]);
});

test('bệnh gặp nhiều: theo chuyên gia nếu đã sửa, bỏ ca ngoài kỳ', () => {
  const rows = [
    row('2026-12-26T01:00:00Z', 'Mốc sương'),
    row('2026-12-25T01:00:00Z', 'Đốm vòng', { expertDiseaseName: 'Mốc sương' }),
    row('2026-12-25T01:00:00Z', 'Phấn trắng'),
    row('2026-10-01T01:00:00Z', 'Phấn trắng'),
    row('2026-12-26T01:00:00Z', 'Cây khỏe mạnh', { classCode: 'Tomato___healthy' }),
  ];
  assert.deepEqual(topDiseases(rows, 14, 5, now), [
    { name: 'Mốc sương', count: 2 },
    { name: 'Phấn trắng', count: 1 },
  ]);
  assert.deepEqual(topDiseases([], 14, 5, now), []);
});
