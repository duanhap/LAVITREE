import test from 'node:test';
import assert from 'node:assert/strict';
import { replay, speak } from '../ttsStream.ts';
import { ttsPartialMessage } from '../ttsText.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const line = (event) => `${JSON.stringify(event)}\n`;
const clip = (text) => line({ type: 'chunk', audio: Buffer.from(text).toString('base64') });

/** Máy chủ giả: [chờ ms, chữ gửi đi]; hang = im lặng mãi sau đó */
function server(steps, { hang = false } = {}) {
  const state = { requests: 0, sentAt: [] };
  const request = async (signal) => {
    state.requests += 1;
    const body = new ReadableStream({
      async start(c) {
        signal.addEventListener('abort', () => { try { c.error(new Error('aborted')); } catch { /* đã đóng */ } });
        try {
          for (const [ms, text] of steps) {
            await sleep(ms);
            state.sentAt.push(performance.now());
            c.enqueue(new TextEncoder().encode(text));
          }
          if (!hang) c.close();
        } catch { /* bị hủy */ }
      },
    });
    return new Response(body, { status: 200 });
  };
  return { request, state };
}

function player(ms = 5) {
  const played = [];
  const times = [];
  const playClip = async (blob, signal) => {
    times.push(performance.now());
    played.push(await blob.text());
    await sleep(ms);
    if (signal.aborted) throw new Error('stopped');
  };
  return { playClip, played, times };
}

test('phát đoạn đầu ngay khi có, không chờ các đoạn sau, đúng thứ tự, chỉ một yêu cầu', async () => {
  const s = server([[5, line({ type: 'start', chunks: 3 }) + clip('một')], [150, line({ type: 'ping' })], [150, clip('hai') + clip('ba') + line({ type: 'end' })]]);
  const p = player();
  const result = await speak({ ...s, playClip: p.playClip, signal: new AbortController().signal });
  assert.equal(result.status, 'done');
  assert.deepEqual(p.played, ['một', 'hai', 'ba']);
  // So với lúc máy chủ gửi đoạn hai, không so với đồng hồ: máy chậm thì lần chạy đầu mất hơn 140 ms
  assert.ok(p.times[0] < s.state.sentAt[2], 'đoạn đầu phải phát trước khi có đoạn hai');
  assert.equal(result.clips.length, 3);
  assert.equal(s.state.requests, 1);
});

test('dòng JSON bị cắt giữa chừng vẫn ghép lại đúng', async () => {
  const whole = clip('cảnh báo') + line({ type: 'end' });
  const p = player();
  const s = server([[1, whole.slice(0, 20)], [5, whole.slice(20, 45)], [5, whole.slice(45)]]);
  assert.equal((await speak({ ...s, playClip: p.playClip, signal: new AbortController().signal })).status, 'done');
  assert.deepEqual(p.played, ['cảnh báo']);
});

test('một đoạn hỏng hẳn: phát hết các đoạn trước rồi báo lỗi, không nhảy qua', async () => {
  const p = player(30);
  const s = server([[1, clip('một') + clip('hai') + line({ type: 'error' }) + clip('bốn')]]);
  const result = await speak({ ...s, playClip: p.playClip, signal: new AbortController().signal });
  assert.deepEqual(p.played, ['một', 'hai']);
  assert.deepEqual(result, { status: 'failed', played: 2, http: null });
});

test('kết nối đứt giữa chừng không bị coi là đọc xong', async () => {
  const p = player();
  const s = server([[1, clip('một')]]);
  assert.equal((await speak({ ...s, playClip: p.playClip, signal: new AbortController().signal })).status, 'failed');
});

test('máy chủ im lặng quá lâu thì báo lỗi, không quay mãi', async () => {
  const p = player();
  const s = server([[1, line({ type: 'start' })]], { hang: true });
  const result = await speak({ ...s, playClip: p.playClip, signal: new AbortController().signal, silenceMs: 60 });
  assert.deepEqual(result, { status: 'failed', played: 0, http: null });
});

test('máy chủ từ chối: giữ mã lỗi để báo đúng câu', async () => {
  const p = player();
  const result = await speak({ request: async () => new Response('', { status: 429 }), playClip: p.playClip, signal: new AbortController().signal });
  assert.deepEqual(result, { status: 'failed', played: 0, http: 429 });
});

test('bấm dừng khi đang chờ hoặc đang phát', async () => {
  for (const steps of [[[1, line({ type: 'start' })]], [[1, clip('một') + clip('hai')]]]) {
    const p = player(40);
    const c = new AbortController();
    setTimeout(() => c.abort(), 20);
    const result = await speak({ ...server(steps, { hang: true }), playClip: p.playClip, signal: c.signal });
    assert.equal(result.status, 'stopped');
    assert.ok(p.played.length <= 1);
  }
});

test('nghe lại không gọi máy chủ; không phát được thì báo riêng', async () => {
  const p = player();
  const clips = [new Blob(['a']), new Blob(['b'])];
  assert.equal((await replay(clips, p.playClip, new AbortController().signal)).status, 'done');
  assert.deepEqual(p.played, ['a', 'b']);
  const bad = async () => { throw new Error('audio'); };
  assert.equal((await replay(clips, bad, new AbortController().signal)).status, 'playback_error');
});

test('đọc dở dang thì nói rõ; có cảnh báo ⛔ thì nhắc xem phần chữ', () => {
  assert.match(ttsPartialMessage('Phun thuốc A. ⛔ Không phun khi sắp hái.'), /cảnh báo an toàn/);
  assert.match(ttsPartialMessage('⚠️ Chú ý'), /cảnh báo an toàn/);
  assert.match(ttsPartialMessage('Tỉa lá.'), /^Mới đọc được một phần/);
});

test('chuyển sang tab khác của trình duyệt thì dừng, và chỉ có một giọng đọc một lúc', async () => {
  const listeners = {};
  globalThis.document = { hidden: false, addEventListener: (name, fn) => { listeners[name] = fn; } };
  const { beginSpeech } = await import('../ttsStream.ts?visibility');
  const first = beginSpeech();
  const second = beginSpeech();
  assert.equal(first.signal.aborted, true);
  listeners.visibilitychange();
  assert.equal(second.signal.aborted, false);
  globalThis.document.hidden = true;
  listeners.visibilitychange();
  assert.equal(second.signal.aborted, true);
  delete globalThis.document;
});
