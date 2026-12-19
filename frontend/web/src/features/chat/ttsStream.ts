/**
 * Nghe đọc câu trả lời: nhận từng đoạn MP3 từ máy chủ và phát ngay đoạn đầu trong lúc chờ các đoạn sau.
 * Các đoạn luôn phát đúng thứ tự, không bỏ qua đoạn nào; thiếu một đoạn thì dừng ở đó và báo lỗi.
 * Tách khỏi giao diện để kiểm thử được với dịch vụ chậm hoặc hỏng.
 */

/** Phát trọn một đoạn; resolve khi đoạn phát xong, reject khi không phát được hoặc bị dừng. */
export type PlayClip = (clip: Blob, signal: AbortSignal) => Promise<void>;

export type SpeechResult =
  | { status: 'done'; clips: Blob[] }
  | { status: 'stopped' }
  /** played: số đoạn đã phát trước khi hỏng; http: mã lỗi khi máy chủ từ chối ngay */
  | { status: 'failed'; played: number; http: number | null }
  | { status: 'playback_error' };

export interface SpeechOptions {
  request: (signal: AbortSignal) => Promise<Response>;
  playClip: PlayClip;
  signal: AbortSignal;
  /** Bắt đầu phát đoạn đầu tiên */
  onStart?: () => void;
  /** Máy chủ im lặng lâu hơn ngần này thì coi là mất kết nối (bình thường cứ 10 giây có một dòng giữ kết nối) */
  silenceMs?: number;
}

interface SpeechEvent {
  type: string;
  audio?: string;
}

let activeSpeech: AbortController | null = null;

/** Mở một lượt đọc mới. Cả web chỉ có một giọng đọc một lúc; chuyển sang tab khác của trình duyệt thì dừng hẳn. */
export function beginSpeech(): AbortController {
  activeSpeech?.abort();
  activeSpeech = new AbortController();
  return activeSpeech;
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) activeSpeech?.abort();
  });
}

/** Câu trả lời vừa xong: nhờ máy chủ đọc sẵn mấy câu đầu để lúc bấm nghe có tiếng ngay. Hỏng thì bỏ qua. */
export function prepareSpeech(text: string, voice: string): void {
  if (!text) return;
  const token = localStorage.getItem('lavitree_token');
  fetch('/api/v1/agent/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ text, voice, prepare: true }),
  }).catch(() => {});
}

function decodeClip(base64: string): Blob {
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: 'audio/mpeg' });
}

/** Đọc từng dòng JSON. Trả về true khi nhận đủ cả bài (có dòng "end"). */
async function readClips(body: ReadableStream<Uint8Array>, onActivity: () => void, onClip: (clip: Blob) => void): Promise<boolean> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    onActivity();
    if (value) buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) {
        const event = JSON.parse(line) as SpeechEvent;
        if (event.type === 'end') return true;
        if (event.type === 'error') return false;
        if (event.type === 'chunk' && event.audio) onClip(decodeClip(event.audio));
      }
      newline = buffer.indexOf('\n');
    }
    if (done) return false; // đóng mà chưa có "end": bài bị thiếu
  }
}

export async function speak({ request, playClip, signal, onStart, silenceMs = 30_000 }: SpeechOptions): Promise<SpeechResult> {
  const clips: Blob[] = [];
  let finished = false;
  let complete = false;
  let http: number | null = null;
  let wake: () => void = () => {};

  const network = new AbortController();
  const stop = () => {
    network.abort();
    wake();
  };
  signal.addEventListener('abort', stop);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onActivity = () => {
    clearTimeout(timer);
    timer = setTimeout(() => network.abort(), silenceMs);
  };

  const download = (async () => {
    try {
      onActivity();
      const response = await request(network.signal);
      if (!response.ok || !response.body) {
        http = response.status;
        return;
      }
      complete = await readClips(response.body, onActivity, clip => {
        clips.push(clip);
        wake();
      });
    } catch {
      complete = false;
    } finally {
      clearTimeout(timer);
      finished = true;
      wake();
    }
  })();

  let played = 0;
  try {
    while (!signal.aborted) {
      if (played < clips.length) {
        if (played === 0) onStart?.();
        try {
          await playClip(clips[played], signal);
        } catch {
          if (signal.aborted) break;
          return { status: 'playback_error' };
        }
        played += 1;
      } else if (finished) {
        return complete && played > 0 ? { status: 'done', clips } : { status: 'failed', played, http };
      } else {
        await new Promise<void>(resolve => {
          wake = resolve;
        });
      }
    }
    return { status: 'stopped' };
  } finally {
    signal.removeEventListener('abort', stop);
    network.abort();
    await download;
  }
}

/** Nghe lại bài đã tải đủ. */
export async function replay(clips: Blob[], playClip: PlayClip, signal: AbortSignal): Promise<SpeechResult> {
  try {
    for (const clip of clips) {
      if (signal.aborted) return { status: 'stopped' };
      await playClip(clip, signal);
    }
    return { status: 'done', clips };
  } catch {
    return signal.aborted ? { status: 'stopped' } : { status: 'playback_error' };
  }
}

// 0,05 giây im lặng (WAV 8 bit, 8 kHz)
function silentClip(): Blob {
  const samples = 400;
  const bytes = new Uint8Array(44 + samples).fill(128);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  ascii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  ascii(36, 'data');
  view.setUint32(40, samples, true);
  return new Blob([bytes], { type: 'audio/wav' });
}

/**
 * Một thẻ audio dùng cho cả bài. Safari chỉ cho phát nếu thẻ đó được mở ngay trong lúc bấm, mà âm thanh thật có khi
 * vài chục giây sau mới tới, nên phát trước một đoạn im lặng rất ngắn.
 */
export function createClipPlayer(): PlayClip {
  const audio = new Audio();
  const silentUrl = URL.createObjectURL(silentClip());
  audio.src = silentUrl;
  audio.play().catch(() => {});

  return (clip, signal) =>
    new Promise<void>((resolve, reject) => {
      const url = URL.createObjectURL(clip);
      const finish = (settle: () => void) => {
        audio.onended = null;
        audio.onerror = null;
        signal.removeEventListener('abort', onAbort);
        URL.revokeObjectURL(url);
        settle();
      };
      const onAbort = () => {
        audio.pause();
        finish(() => reject(new Error('stopped')));
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort);
      // Sự kiện "ended" muộn của đoạn trước (hoặc đoạn im lặng) không được tính cho đoạn này, kẻo bỏ mất một câu
      audio.onended = () => {
        if (audio.ended) finish(resolve);
      };
      audio.onerror = () => finish(() => reject(new Error('audio')));
      audio.src = url;
      audio.play().catch(err => finish(() => reject(err)));
    });
}
