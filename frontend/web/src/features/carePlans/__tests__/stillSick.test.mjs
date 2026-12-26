import assert from 'node:assert/strict';
import test from 'node:test';
import { asksIfRecovered, stillSickUrl } from '../stillSick.ts';

const TODAY = '2027-01-02';
const s = (step_type, status) => ({ step_type, status });
const plan = (steps, extra = {}) => ({
  id: 'p 1', title: 'Khoai', status: 'ACTIVE', disease_code: 'Potato___Late_blight', harvest_date: '2027-01-28', steps, ...extra,
});
const checked = [s('SPRAY', 'DONE'), s('RECHECK', 'DONE'), s('FERTILIZE', 'TODO'), s('HARVEST', 'TODO')];

test('kiểm tra lại xong thì hỏi, dù còn bón phân và hái', () => {
  assert.equal(asksIfRecovered(plan(checked), TODAY), true);
  assert.equal(asksIfRecovered(plan([s('SPRAY', 'DONE'), s('HARVEST', 'TODO')]), TODAY), true, 'kế hoạch không có việc kiểm tra');
  assert.equal(asksIfRecovered(plan(checked, { harvest_date: null }), TODAY), true);
});

test('chưa phun, chưa kiểm tra, hoặc sắp phun lần nữa thì không hỏi', () => {
  assert.equal(asksIfRecovered(plan([s('SPRAY', 'TODO'), s('RECHECK', 'TODO')]), TODAY), false);
  assert.equal(asksIfRecovered(plan([s('SPRAY', 'DONE'), s('RECHECK', 'TODO')]), TODAY), false);
  assert.equal(asksIfRecovered(plan([...checked, s('SPRAY', 'TODO')]), TODAY), false);
  assert.equal(asksIfRecovered(plan([s('CULTURAL', 'DONE')]), TODAY), false);
});

test('đã hái, đã cất, quá ngày hái hoặc kế hoạch không có bệnh thì không hỏi', () => {
  assert.equal(asksIfRecovered(plan([s('RECHECK', 'DONE'), s('HARVEST', 'DONE')]), TODAY), false);
  assert.equal(asksIfRecovered(plan(checked, { status: 'ARCHIVED' }), TODAY), false);
  assert.equal(asksIfRecovered(plan(checked, { harvest_date: '2027-01-01' }), TODAY), false);
  assert.equal(asksIfRecovered(plan(checked, { disease_code: null }), TODAY), false);
  assert.equal(asksIfRecovered(plan(checked, { disease_code: 'Tomato___healthy' }), TODAY), false);
});

test('câu gửi Lavi gắn đúng kế hoạch, không nói đã phun khi chưa phun', () => {
  const read = (p) => new URL(stillSickUrl(p), 'http://x').searchParams;
  assert.equal(read(plan(checked)).get('plan'), 'p 1');
  assert.match(read(plan(checked)).get('message'), /đã phun thuốc và kiểm tra lại, cây vẫn bệnh/);
  assert.doesNotMatch(read(plan([s('RECHECK', 'DONE')])).get('message'), /phun/);
});
