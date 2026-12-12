import test from 'node:test';
import assert from 'node:assert/strict';
import { DRAFT_TAG, stripDraftTag, stripPartialDraftTag } from '../draftTag.ts';
import { applySseEvent, createInitialSseStreamState } from '../sseReducer.ts';

/** Nội dung hiển thị sau từng token, đúng đường đi reducer -> ChatMessageItem. */
function shownAfterEachToken(tokens) {
  let state = createInitialSseStreamState();
  return tokens.map((token) => {
    state = applySseEvent(state, 'delta', { token });
    return stripDraftTag(state.accumulatedContent).trim();
  });
}

test('nhãn nội bộ không hiện khi đang stream (agent gửi nhãn trọn trong một token)', () => {
  assert.deepEqual(shownAfterEachToken([`${DRAFT_TAG} `, 'Chào ', 'bạn.']), ['', 'Chào', 'Chào bạn.']);
});

test('nhãn bị cắt qua nhiều token cũng không lộ nửa chừng', () => {
  assert.deepEqual(shownAfterEachToken(['[DRA', 'FT_RECOMM', 'ENDATION]', ' Chào bạn.']), ['', '', '', 'Chào bạn.']);
});

test('tin nhắn cuối, bị ngắt hoặc mở lại từ lịch sử không còn nhãn', () => {
  assert.equal(stripDraftTag(`${DRAFT_TAG} Chào bạn.`), 'Chào bạn.');
  assert.equal(
    stripDraftTag(`${DRAFT_TAG} Chào\n\n*(Đường truyền gián đoạn giữa chừng)*`),
    'Chào\n\n*(Đường truyền gián đoạn giữa chừng)*'
  );
});

test('không đụng tới liên kết và ngoặc vuông thông thường', () => {
  const text = 'Xem [tài liệu](https://example.com), liều [50g].';
  assert.equal(stripDraftTag(text), text);
});

test('ngắt giữa nhãn: bỏ mẩu nhãn trước khi nối dòng báo gián đoạn, giữ nhãn đủ để còn banner', () => {
  assert.equal(stripPartialDraftTag('[DRAFT_RECO'), '');
  assert.equal(stripPartialDraftTag(`${DRAFT_TAG} Chào`), `${DRAFT_TAG} Chào`);
});
