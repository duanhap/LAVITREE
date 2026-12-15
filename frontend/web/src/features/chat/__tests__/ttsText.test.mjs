import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareSpeechText, ttsFailureMessage, TTS_MAX_CHARS } from '../ttsText.ts';

test('prepareSpeechText: bỏ markdown, giữ dấu gạch trong tên thuốc', () => {
  const out = prepareSpeechText('**Chào bạn!**\n- Phun [Kocide](https://x) 46.1WG\n- Metalaxyl-M');
  assert.equal(out, 'Chào bạn!\nPhun Kocide 46.1WG\nMetalaxyl-M');
});

test('prepareSpeechText: câu dài bị cắt ở cuối câu, không vượt trần', () => {
  const out = prepareSpeechText('Câu thử nghiệm khá dài. '.repeat(400));
  assert.ok(out.length <= TTS_MAX_CHARS);
  assert.ok(out.endsWith('.'));
});

test('ttsFailureMessage: 429 có câu riêng, còn lại là "chưa đọc được", không nhắc giọng của máy', () => {
  assert.match(ttsFailureMessage(503), /Chưa đọc được bằng giọng AI, thử lại sau/);
  assert.match(ttsFailureMessage(429), /bấm nghe hơi nhiều/);
  for (const s of [503, 429, 500, null]) {
    assert.doesNotMatch(ttsFailureMessage(s), /Port|8001|500/);
    assert.doesNotMatch(ttsFailureMessage(s), /giọng của máy|đọc tạm/);
  }
});

test('prepareSpeechText: giữ xuống dòng để máy chủ ngắt câu và cắt đoạn', () => {
  const out = prepareSpeechText('1. Thời tiết\n\n- **Dự báo:** mưa   to\n- Không phun');
  assert.equal(out, '1. Thời tiết\nDự báo: mưa to\nKhông phun');
});
