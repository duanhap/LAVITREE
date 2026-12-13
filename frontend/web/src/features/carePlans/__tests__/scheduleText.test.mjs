import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  describeScheduleReason,
  describeScheduleWarning,
  formatDateDdMm,
} from '../scheduleText.ts';

test('dịch mã dời ngày kèm khoảng ngày', () => {
  assert.equal(
    describeScheduleReason('MOVED_RAIN:2026-12-14→2026-12-15'),
    'Dời vì dự báo mưa (14/12 → 15/12)'
  );
  assert.equal(describeScheduleReason('MOVED_BUSY:2026-12-19→2026-12-21'), 'Dời vì ngày bận (19/12 → 21/12)');
});

test('dịch mã lý do không có ngày và mã lạ giữ nguyên', () => {
  assert.equal(describeScheduleReason('LATE_INTERVAL'), 'Trễ hơn khoảng cách khuyến cáo');
  assert.equal(describeScheduleReason('SAME_DAY_SPRAY'), 'Cùng ngày với lần phun');
  assert.equal(describeScheduleReason('SOMETHING_NEW'), 'SOMETHING_NEW');
});

test('cảnh báo có tên sản phẩm và ngày', () => {
  const msg = describeScheduleWarning({ code: 'DROPPED_PHI', product_id: 1, product_name: 'Ridomil', detail: '2027-01-10' });
  assert.match(msg, /"Ridomil"/);
  assert.match(msg, /10\/01\/2027/);
  assert.match(
    describeScheduleWarning({ code: 'MISSING_RULE', product_id: 2, product_name: null, detail: null }),
    /^Sản phẩm chưa có liều đã duyệt/
  );
});

test('formatDateDdMm', () => {
  assert.equal(formatDateDdMm('2026-12-14'), '14/12/2026');
  assert.equal(formatDateDdMm(null), '');
});
test('formatDateDdMm bỏ phần giờ', () => { assert.equal(formatDateDdMm('2026-12-16T18:00:00'), '16/12/2026'); });

test('lỗi 19: đã đủ số lần dùng trong vụ có câu giải thích riêng', () => {
  const msg = describeScheduleWarning({ code: 'LIMIT_REACHED', product_id: 2, product_name: 'Antracol 70WP', detail: '3' });
  assert.match(msg, /"Antracol 70WP" đã có đủ 3 lần dùng tối đa/);
});
