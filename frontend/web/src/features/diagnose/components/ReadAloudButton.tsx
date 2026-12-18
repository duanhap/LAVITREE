import React, { useEffect, useRef, useState } from 'react';
import { Loader2, RotateCcw, Square, Volume2 } from 'lucide-react';
import { createClipPlayer, replay, speak, type SpeechResult } from '@/features/chat/ttsStream';
import { prepareSpeechText, TTS_PLAYBACK_ERROR, ttsFailureMessage } from '@/features/chat/ttsText';

/**
 * Nút "Đọc cho tôi nghe" cho trang kết quả khám. Dùng lại API giọng đọc của khung chat
 * (POST /api/v1/agent/tts, khách cũng dùng được). Đọc xong thì giữ âm thanh để "Nghe lại" không phải tải lại.
 */
const VOICE = 'vi-VN-HoaiMyNeural';

/**
 * UAT3-3 (loi-code/26): máy chủ giọng đọc có lúc chậm hoặc lỗi. Khi đó đọc bằng giọng tiếng Việt có sẵn trong máy
 * (nếu máy có), để bác vẫn nghe được thay vì chỉ thấy báo lỗi. Trả về false nếu máy không có giọng tiếng Việt.
 */
function speakWithDeviceVoice(text: string, signal: AbortSignal, onStart: () => void): Promise<boolean> {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return Promise.resolve(false);
  const voice = synth.getVoices().find(v => v.lang?.toLowerCase().startsWith('vi'));
  if (!voice) return Promise.resolve(false);
  return new Promise(resolve => {
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 0.95;
    u.onstart = onStart;
    u.onend = () => resolve(true);
    u.onerror = () => resolve(false);
    signal.addEventListener('abort', () => {
      synth.cancel();
      resolve(true);
    });
    synth.cancel();
    synth.speak(u);
  });
}

type Phase = 'idle' | 'loading' | 'playing' | 'done';

export const ReadAloudButton: React.FC<{ text: string }> = ({ text }) => {
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const clipsRef = useRef<{ text: string; clips: Blob[] } | null>(null);

  // Rời trang hoặc đổi kết quả thì dừng đọc
  useEffect(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setPhase(clipsRef.current?.text === text ? 'done' : 'idle');
    setError(null);
    return () => controllerRef.current?.abort();
  }, [text]);

  const stop = () => controllerRef.current?.abort();

  const play = async () => {
    const clean = prepareSpeechText(text);
    if (!clean) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setError(null);

    const playClip = createClipPlayer();
    let result: SpeechResult;
    const cached = clipsRef.current?.text === text ? clipsRef.current.clips : null;
    if (cached) {
      setPhase('playing');
      result = await replay(cached, playClip, controller.signal);
    } else {
      setPhase('loading');
      const token = localStorage.getItem('lavitree_token');
      result = await speak({
        request: signal =>
          fetch('/api/v1/agent/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify({ text: clean, voice: VOICE, stream: true }),
            signal,
          }),
        playClip,
        signal: controller.signal,
        onStart: () => setPhase('playing'),
      });
    }
    if (controllerRef.current !== controller) return; // đã bấm lần khác
    controllerRef.current = null;

    if (result.status === 'done') {
      clipsRef.current = { text, clips: result.clips };
      setPhase('done');
    } else {
      setPhase(clipsRef.current?.text === text ? 'done' : 'idle');
      if (result.status === 'playback_error') {
        clipsRef.current = null;
        setPhase('idle');
        setError(TTS_PLAYBACK_ERROR);
      } else if (result.status === 'failed') {
        if (result.played === 0) {
          const retry = new AbortController();
          controllerRef.current = retry;
          setPhase('playing');
          const ok = await speakWithDeviceVoice(clean, retry.signal, () => setPhase('playing'));
          if (controllerRef.current === retry) controllerRef.current = null;
          if (ok) {
            setPhase('done');
            return;
          }
          setPhase('idle');
        }
        setError(
          result.played > 0 ? 'Mới đọc được một phần, phần còn lại bạn xem chữ bên dưới nhé.' : ttsFailureMessage(result.http)
        );
      }
    }
  };

  const busy = phase === 'loading' || phase === 'playing';
  const big =
    'inline-flex items-center justify-center gap-2 rounded-full px-5 h-11 text-sm font-bold shadow-sm transition-colors cursor-pointer';

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {busy ? (
          <button type="button" onClick={stop} className={`${big} bg-amber-600 text-white hover:bg-amber-700`}>
            {phase === 'loading' ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Square className="h-4 w-4 fill-current" />}
            {phase === 'loading' ? 'Đang chuẩn bị giọng đọc… Bấm để thôi' : 'Dừng đọc'}
          </button>
        ) : (
          <button type="button" onClick={play} className={`${big} bg-primary text-white hover:bg-primary-hover`}>
            {phase === 'done' ? <RotateCcw className="h-4.5 w-4.5" /> : <Volume2 className="h-5 w-5" />}
            {phase === 'done' ? 'Nghe lại' : 'Đọc cho tôi nghe'}
          </button>
        )}
        <span className="text-xs text-muted-foreground">Lavi đọc tóm tắt: bệnh gì, làm gì ngay</span>
      </div>
      {error && (
        <p role="status" className="text-xs font-medium text-status-confusion">
          {error}
        </p>
      )}
    </div>
  );
};

export default ReadAloudButton;
