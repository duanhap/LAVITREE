import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachmentFromDisease,
  attachmentHint,
  findTrailingMentionQuery,
  isSamePlant,
  mergeChatAttachment,
} from '../chatMentions.ts';

const planA = {
  id: 'plan:a',
  kind: 'plan',
  label: 'Cà chua lô A',
  note: 'Cà chua · thu hoạch còn 3 ngày',
  plan_id: 'a',
  harvest_days_left: 3,
};

const stepB = {
  id: 'step:b1',
  kind: 'step',
  label: 'Phun Ridomil',
  note: 'Phun thuốc · 15/12 · Cà chua lô B',
  plan_id: 'b',
  step_id: 'b1',
  harvest_days_left: 14,
};

const disease1 = attachmentFromDisease('Tomato___Late_blight', 'Bệnh mốc sương cà chua', 'Cà chua');
const disease2 = attachmentFromDisease('Potato___Early_blight', 'Bệnh đốm vòng khoai tây', 'Khoai tây');

test('findTrailingMentionQuery cho phép dấu cách trong @cà chua', () => {
  assert.deepEqual(findTrailingMentionQuery('@', null), { query: '', startIndex: 0 });
  assert.deepEqual(findTrailingMentionQuery('@cà chua', null), { query: 'cà chua', startIndex: 0 });
  assert.deepEqual(findTrailingMentionQuery('hỏi về @mốc sương cà chua', null), {
    query: 'mốc sương cà chua',
    startIndex: 7,
  });
  assert.deepEqual(findTrailingMentionQuery('@cà chua phun gì', 8), {
    query: 'cà chua',
    startIndex: 0,
  });
});

test('findTrailingMentionQuery bỏ qua email, xuống dòng, hoặc vượt 40 ký tự', () => {
  assert.equal(findTrailingMentionQuery('nongdan@gmail.com', null), null);
  assert.equal(findTrailingMentionQuery('@cà chua\nxuống dòng', null), null);
  assert.equal(findTrailingMentionQuery('@' + 'a'.repeat(41), null), null);
  assert.equal(findTrailingMentionQuery('câu hỏi bình thường', null), null);
});

test('mergeChatAttachment giữ tối đa 1 kế hoạch/bước và 1 bệnh', () => {
  const s1 = mergeChatAttachment([], planA);
  assert.deepEqual(s1.map((x) => x.id), ['plan:a']);

  const s2 = mergeChatAttachment(s1, disease1);
  assert.deepEqual(s2.map((x) => x.id), ['plan:a', 'disease:Tomato___Late_blight']);

  // Gắn step thay thế plan cùng nhóm nhưng giữ nguyên disease
  const s3 = mergeChatAttachment(s2, stepB);
  assert.deepEqual(s3.map((x) => x.id), ['disease:Tomato___Late_blight', 'step:b1']);

  // Gắn disease mới thay thế disease cũ nhưng giữ nguyên step
  const s4 = mergeChatAttachment(s3, disease2);
  assert.deepEqual(s4.map((x) => x.id), ['step:b1', 'disease:Potato___Early_blight']);
});


test('gắn cả vườn lẫn bệnh thì gợi ý câu nên hỏi, khác cây thì báo rõ', () => {
  const garden = { ...planA, plant: 'Cà chua' };
  assert.match(attachmentHint([garden]), /Chỉ gắn cho câu này/);
  assert.match(attachmentHint([garden, disease1]), /có phải bị bệnh này không/);
  assert.match(attachmentHint([garden, disease2]), /Bệnh của cây Khoai tây, vườn trồng Cà chua.*lây sang vườn/);
  // Thẻ cũ không có tên cây: không báo nhầm
  assert.match(attachmentHint([planA, disease2]), /có phải bị bệnh này không/);
});

test('isSamePlant', () => {
  for (const [a, b, same] of [
    ['Ớt / Ớt chuông', 'Ớt chuông', true],
    ['Bí', 'Bí đỏ', true],
    ['Bí ngô', 'Ngô', false],
    ['Cà chua', 'Táo', false],
    [null, 'Táo', true],
  ]) assert.equal(isSamePlant(a, b), same, `${a} / ${b}`);
});
