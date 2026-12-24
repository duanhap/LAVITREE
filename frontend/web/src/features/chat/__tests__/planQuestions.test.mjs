import test from 'node:test';
import assert from 'node:assert/strict';
import { medicineHabitOffer, harvestDateAnswer, nextStep, openPlanQuestions, planQuestionIntro, planReply, typedAnswer, withGardenCrops } from '../planQuestions.ts';
import { applySseEvent, createInitialSseStreamState } from '../sseReducer.ts';

const option = (label, value) => ({ label, value, note: '' });
const QUESTIONS = [
  { key: 'harvest', header: 'Ngày hái', question: 'Bao lâu nữa hái?', other: 'date', options: [option('1 tháng', '1 tháng nữa hái')] },
  { key: 'medicine', header: 'Phun thuốc', question: 'Có phun không?', other: null, options: [option('Không', 'không phun thuốc')] },
];
const message = { role: 'assistant', isStreaming: false, receivedFinal: true, plan_questions: QUESTIONS };

test('hộp hỏi vẫn nói rõ Lavi đang xem mưa ở tỉnh nào', () => {
  const place = 'Lavi xem mưa ở **Lâm Đồng** để xếp lịch. Vườn ở nơi khác thì bạn nói tên tỉnh nhé.';
  assert.ok(planQuestionIntro(`Hỏi trước nhé.\n\n1. Bao lâu nữa hái?\n\n${place}\n\nChưa biết thì nói chưa biết.`).endsWith(place));
  assert.ok(!planQuestionIntro('1. Vườn ở tỉnh nào?').includes('xem mưa'));
  assert.ok(!planQuestionIntro(undefined).includes('xem mưa'));
});

test('chỉ hiện hộp hỏi ở câu mới nhất đã trả lời xong', () => {
  assert.equal(openPlanQuestions(message, true).length, 2);
  assert.equal(openPlanQuestions(message, false).length, 0);
  assert.equal(openPlanQuestions({ ...message, isStreaming: true }, true).length, 0);
});

test('tin cũ hoặc dữ liệu lạ thì không hiện và không lỗi', () => {
  for (const value of [undefined, null, 'x', [null], [{ key: 'a' }], [{ key: 'a', question: 'b', options: [] }]]) {
    assert.deepEqual(openPlanQuestions({ ...message, plan_questions: value }, true), []);
  }
});

test('đi lần lượt từng câu, sửa một câu xong thì về màn xem lại', () => {
  assert.equal(nextStep(QUESTIONS, {}), 0);
  assert.equal(nextStep(QUESTIONS, { harvest: QUESTIONS[0].options[0] }), 1);
  assert.equal(nextStep(QUESTIONS, { medicine: QUESTIONS[1].options[0] }), 0);
  assert.equal(nextStep(QUESTIONS, { harvest: QUESTIONS[0].options[0], medicine: QUESTIONS[1].options[0] }), 2);
});

test('tin gửi đi theo thứ tự câu hỏi, viết hoa đầu câu', () => {
  const answers = { medicine: QUESTIONS[1].options[0], harvest: harvestDateAnswer('2027-01-20', '2026-12-23') };
  assert.equal(planReply(QUESTIONS, answers), 'Hái ngày 20/01/2027, không phun thuốc');
});

test('hỏi trồng cây gì thì nút là cây trong Hồ sơ vườn, chưa chọn cây thì giữ nút mặc định', () => {
  const crop = { key: 'crop', header: 'Cây trồng', question: 'Bạn trồng cây gì?', other: 'text', options: [option('Cà chua', 'trồng cà chua')] };
  const list = [crop, ...QUESTIONS];
  const mine = withGardenCrops(list, ['Nho', 'Ngô (Bắp)', 'Cam / Cây có múi']);
  assert.deepEqual(mine[0].options.map(o => [o.label, o.value]), [['Nho', 'trồng nho'], ['Ngô (Bắp)', 'trồng ngô'], ['Cam / Cây có múi', 'trồng cam']]);
  assert.equal(mine[0].other, 'text');
  assert.deepEqual(mine.slice(1), QUESTIONS);
  assert.equal(crop.options.length, 1);
  assert.equal(withGardenCrops(list, []), list);
  assert.equal(withGardenCrops(list, undefined), list);
});

test('tự gõ nơi trồng hay cây khác đều thành lời đọc được', () => {
  assert.equal(typedAnswer('crop', ' dưa leo ').value, 'trồng dưa leo');
  assert.deepEqual(typedAnswer('place', 'Kỳ Anh, Hà Tĩnh'), { label: 'Kỳ Anh, Hà Tĩnh', value: 'ở Kỳ Anh Hà Tĩnh' });
  assert.equal(typedAnswer('place', 'ở Bến Tre').value, 'ở Bến Tre');
  assert.equal(typedAnswer('place', '  '), null);
});

test('không nhận ngày đã qua', () => {
  assert.equal(harvestDateAnswer('2026-12-01', '2026-12-23'), null);
  assert.equal(harvestDateAnswer('', '2026-12-23'), null);
});

test('final_answer mang câu hỏi; máy chủ cũ không gửi thì rỗng', () => {
  const start = createInitialSseStreamState();
  assert.equal(applySseEvent(start, 'final_answer', { answer: 'x', plan_questions: QUESTIONS }).planQuestions.length, 2);
  assert.deepEqual(applySseEvent(start, 'final_answer', { answer: 'x' }).planQuestions, []);
});

test('chỉ hỏi giữ cho lần sau khi lựa chọn khác hồ sơ vườn', () => {
  const chemical = 'Nhiều lá bị, 1 tháng nữa hái, có phun thuốc hóa học';
  const bio = 'Nhiều lá bị, 1 tháng nữa hái, có phun thuốc nhưng chỉ dùng thuốc sinh học';
  assert.equal(medicineHabitOffer(chemical, true)?.bioFirst, false);
  assert.equal(medicineHabitOffer(bio, false)?.bioFirst, true);
  assert.equal(medicineHabitOffer(chemical, false), null);
  assert.equal(medicineHabitOffer(bio, true), null);
  assert.equal(medicineHabitOffer('Có phun thuốc', true), null);
  assert.equal(medicineHabitOffer(undefined, true), null);
});
