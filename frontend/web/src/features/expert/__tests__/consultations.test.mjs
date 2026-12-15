import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTop3, buildConsultations, chatAnswerHref, chatReplyMark, isNewChatReply } from '../consultations.ts';
import { isNewExpertReply } from '../../diagnose/expertReplies.ts';
import { plainText } from '../plainText.ts';

const history = [
  { id: 'd1', created_at: '2026-12-10T00:00:00Z', plant_name: 'Cà chua', disease_name: 'Mốc sương', requires_expert: true },
  { id: 'd2', created_at: '2026-12-01T00:00:00Z', disease_name: 'Đốm vòng', requires_expert: true, expert_notes: 'Cắt lá.', expert_reviewed_at: '2026-12-12T00:00:00Z' },
  { id: 'd3', created_at: '2026-12-11T00:00:00Z', disease_name: 'Lá khỏe', requires_expert: false },
];
const chat = (over) => ({
  id: 'a1', conversation_id: 'conv-1', trace_id: 'tr-1', user_question: 'Phun gì?', status: 'PENDING', created_at: '2026-12-09T00:00:00Z', ...over,
});

test('gộp ca khám và phiếu chat, phản hồi mới lên đầu', () => {
  const answered = chat({ id: 'a2', status: 'MODIFIED', revised_answer: 'Dùng Trichoderma.', reviewer_notes: 'Sắp hái.', reviewed_at: '2026-12-08T00:00:00Z' });
  const list = buildConsultations(history, [chat(), answered], (h) => isNewExpertReply(h, '2026-12-13T00:00:00Z'), new Set());
  assert.deepEqual(list.map((c) => c.key), ['chat:a2', 'diagnosis:d2', 'diagnosis:d1', 'chat:a1']);
  assert.equal(list[0].isNew, true);
  assert.equal(list[0].reply, 'Dùng Trichoderma.');
  assert.equal(list[1].isNew, false);
  assert.equal(list[3].statusLabel, 'Chờ chuyên gia');
  assert.equal(list[2].href, '/history/d1');
});

test('phản hồi phiếu chat tính mới theo từng phiếu', () => {
  const row = chat({ status: 'APPROVED', reviewed_at: '2026-12-08T00:00:00Z' });
  assert.equal(isNewChatReply(row, new Set()), true);
  assert.equal(isNewChatReply(row, new Set([chatReplyMark(row)])), false);
  assert.equal(isNewChatReply(chat(), new Set()), false);
});

test('liên kết mở đúng câu trả lời', () => {
  assert.equal(chatAnswerHref('conv-1', 'tr-9'), '/chat?conversation=conv-1&trace=tr-9');
  assert.equal(chatAnswerHref('conv a'), '/chat?conversation=conv+a');
});

test('bỏ ký hiệu Markdown và nhãn nội bộ', () => {
  assert.equal(
    plainText('[DRAFT_RECOMMENDATION] **Cắt lá**\n\n## Thuốc\n- Pha [theo nhãn](http://x.y)'),
    'Cắt lá\n\nThuốc\n• Pha theo nhãn'
  );
});

test('parseTop3: đọc được JSON đã lưu, dữ liệu hỏng thì trả danh sách rỗng', () => {
  assert.deepEqual(parseTop3('[{"class_code":"a","disease_name":"A","confidence":0.4}]'), [
    { class_code: 'a', disease_name: 'A', confidence: 0.4 },
  ]);
  assert.deepEqual(parseTop3('{hỏng'), []);
  assert.deepEqual(parseTop3(null), []);
});
