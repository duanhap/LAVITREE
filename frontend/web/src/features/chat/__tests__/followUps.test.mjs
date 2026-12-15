import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanFollowUps, followUpMode, sendFollowUp } from '../followUps.ts';
import { applySseEvent, createInitialSseStreamState } from '../sseReducer.ts';

const QUESTIONS = ['Mấy ngày tới có mưa không?', 'Có cách nào không dùng thuốc hóa học?', 'Câu ba?', 'Câu bốn?'];
const answer = { role: 'assistant', isStreaming: false, receivedFinal: true, follow_up_questions: QUESTIONS };

test('câu trả lời mới nhất hiện đủ, câu cũ thu gọn', () => {
  assert.equal(followUpMode(answer, true), 'open');
  assert.equal(followUpMode(answer, false), 'collapsed');
});

test('không hiện khi đang trả lời dở, bị ngắt, hoặc là tin của người dùng', () => {
  assert.equal(followUpMode({ ...answer, isStreaming: true }, true), 'hidden');
  assert.equal(followUpMode({ ...answer, receivedFinal: false }, true), 'hidden');
  assert.equal(followUpMode({ ...answer, role: 'user' }, true), 'hidden');
});

test('phiên cũ không có trường này hoặc dữ liệu lạ thì không hiện và không lỗi', () => {
  for (const value of [undefined, null, [], 'x', {}, [null, 3, '  ']]) {
    assert.deepEqual(cleanFollowUps(value), []);
    assert.equal(followUpMode({ ...answer, follow_up_questions: value }, true), 'hidden');
  }
  assert.deepEqual(cleanFollowUps(['a', ' a ', 'b', 'c', 'd', 'e']), ['a', 'b', 'c', 'd']);
});

test('bấm thì gửi đúng câu một lần, đang bận thì không gửi', () => {
  const sent = [];
  assert.equal(sendFollowUp(QUESTIONS[0], false, (q) => sent.push(q)), true);
  assert.equal(sendFollowUp(QUESTIONS[1], true, (q) => sent.push(q)), false);
  assert.deepEqual(sent, [QUESTIONS[0]]);
});

test('final_answer mang câu hỏi gợi ý; máy chủ cũ không gửi thì là mảng rỗng', () => {
  const start = createInitialSseStreamState();
  assert.deepEqual(applySseEvent(start, 'final_answer', { answer: 'x', follow_up_questions: QUESTIONS }).followUpQuestions, QUESTIONS);
  assert.deepEqual(applySseEvent(start, 'final_answer', { answer: 'x' }).followUpQuestions, []);
});
