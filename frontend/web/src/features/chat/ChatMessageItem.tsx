import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import {
  Bot,
  User,
  Sparkles,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  CheckCircle2,
  Clock,
  BookOpen,
  BrainCircuit,
  Wrench,
  Search,
  CloudRain,
  ShieldCheck,
  ShieldAlert,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { toast } from 'sonner';
import { DRAFT_TAG, stripDraftTag } from './draftTag';
import {
  countLookupSteps,
  describeObservation,
  describeToolStep,
  describeWaitingStatus,
  orderTraceForDisplay,
} from './traceStepText';
import { splitSafetyBlock } from './safetyBlock';
import { prepareSpeechText, ttsFailureMessage } from './ttsText';
import { ChatMessage, Citation, PlanApprovalItem } from './types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import laviAvatarImg from '@/assets/brand/lavi-avatar-96.webp';
import { ReferenceImageGallery } from './ReferenceImageGallery';
import { ProductSuggestionCards } from './ProductSuggestionCards';
import { StatusChip } from './StatusChip';
import { ResultStatusBadge } from '@/features/diagnose/components/ResultStatusBadge';
import { CarePlanActionCards } from '@/features/carePlans/CarePlanActionCards';
import type {
  ApplyCarePlanProposalResponse,
  CarePlan,
  CarePlanProposal,
} from '@/features/carePlans/types';

interface ChatMessageItemProps {
  message: ChatMessage;
  diseaseCode?: string | null;
  approval?: PlanApprovalItem | null;
  canRequestApproval?: boolean;
  onRequestApproval?: (message: ChatMessage) => Promise<void>;
  carePlans?: CarePlan[];
  carePlanProposals?: CarePlanProposal[];
  onUndoPlanRevision?: (planId: string, revisionId: string) => Promise<CarePlan | null>;
  onApplyPlanProposal?: (proposalId: string) => Promise<ApplyCarePlanProposalResponse>;
  onDismissPlanProposal?: (proposalId: string) => Promise<unknown>;
  onAskRepropose?: (planId: string | null, summary: string, errorDetail: string) => void;
}

// Bộ nhớ đệm âm thanh MP3 Neural TTS đã tạo (tránh gọi lại API khi nghe lại)
const ttsAudioCache = new Map<string, string>();
let globalPlayingAudio: HTMLAudioElement | null = null;

interface GroupedCitation {
  key: string;
  source_title: string;
  organization: string;
  source_url: string;
  is_verbatim: boolean;
  excerpts: Array<{ text: string; is_verbatim: boolean }>;
}

function cleanExcerptText(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/#{1,6}\s*/g, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s*[-•]\s+/g, ' · ')
    .replace(/\s+/g, ' ')
    .trim();
}

function groupCitations(citations?: Citation[]): GroupedCitation[] {
  if (!citations || citations.length === 0) return [];
  const map = new Map<string, GroupedCitation>();
  for (const c of citations) {
    const url = (c.source_url || '').trim();
    const title = (c.source_title || 'Tài liệu khuyến nông').trim();
    const org = (c.organization || 'Chưa rõ cơ quan').trim();
    const key = url ? url.toLowerCase() : `${title.toLowerCase()}|${org.toLowerCase()}`;

    const cleaned = cleanExcerptText(c.excerpt);
    const existing = map.get(key);
    if (existing) {
      if (c.is_verbatim) existing.is_verbatim = true;
      if (cleaned && !existing.excerpts.some((e) => e.text === cleaned)) {
        existing.excerpts.push({ text: cleaned, is_verbatim: !!c.is_verbatim });
      }
    } else {
      map.set(key, {
        key,
        source_title: title,
        organization: org,
        source_url: url,
        is_verbatim: !!c.is_verbatim,
        excerpts: cleaned ? [{ text: cleaned, is_verbatim: !!c.is_verbatim }] : [],
      });
    }
  }
  return Array.from(map.values());
}

export const ChatMessageItem: React.FC<ChatMessageItemProps> = ({
  message,
  diseaseCode,
  approval,
  canRequestApproval = false,
  onRequestApproval,
  carePlans,
  carePlanProposals,
  onUndoPlanRevision,
  onApplyPlanProposal,
  onDismissPlanProposal,
  onAskRepropose,
}) => {
  const isUser = message.role === 'user';
  const [isStepsOpen, setIsStepsOpen] = useState(false);
  const [showExcerpts, setShowExcerpts] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [isSubmittingApproval, setIsSubmittingApproval] = useState(false);
  const [selectedVoice, setSelectedVoice] = useState<'vi-VN-HoaiMyNeural' | 'vi-VN-NamMinhNeural'>('vi-VN-HoaiMyNeural');

  const groupedCitations = useMemo(() => groupCitations(message.citations), [message.citations]);
  const totalExcerptsCount = useMemo(
    () => groupedCitations.reduce((sum, item) => sum + item.excerpts.length, 0),
    [groupedCitations]
  );

  const effectiveDiseaseCode =
    diseaseCode ||
    (typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('class_code')
      : null);

  // Đọc câu trả lời bằng giọng nói AI Neural chất lượng cao (Microsoft Edge Neural TTS: Hoài My / Nam Minh)
  const handleToggleSpeak = async () => {
    // 1. Nếu đang phát -> Dừng phát ngay lập tức
    if (isSpeaking) {
      if (globalPlayingAudio) {
        globalPlayingAudio.pause();
        globalPlayingAudio.currentTime = 0;
        globalPlayingAudio = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setIsSpeaking(false);
      return;
    }

    // Dừng bất kỳ âm thanh nào đang phát trước đó
    if (globalPlayingAudio) {
      globalPlayingAudio.pause();
      globalPlayingAudio.currentTime = 0;
      globalPlayingAudio = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    // 2. Làm sạch Markdown để giọng đọc mạch lạc, không đọc ký tự thô
    const cleanSpeech = prepareSpeechText(displayContent);

    if (!cleanSpeech) return;

    // Hàm dự phòng (Fallback): Dùng Web Speech Synthesis của trình duyệt nếu API backend offline
    const fallbackSpeak = () => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        toast.error('Trình duyệt không hỗ trợ phát âm thanh.');
        setIsSpeaking(false);
        setIsLoadingAudio(false);
        return;
      }
      const utterance = new SpeechSynthesisUtterance(cleanSpeech);
      utterance.lang = 'vi-VN';
      utterance.rate = 1.0;
      const voices = window.speechSynthesis.getVoices();
      const viVoice = voices.find(
        (v) =>
          v.name.includes('HoaiMy') ||
          v.name.includes('Natural') ||
          v.lang.startsWith('vi') ||
          v.lang.includes('VIE')
      );
      if (viVoice) utterance.voice = viVoice;
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);
      window.speechSynthesis.speak(utterance);
      setIsSpeaking(true);
      setIsLoadingAudio(false);
    };

    // 3. Ưu tiên gọi Microsoft Edge Neural TTS qua Backend API (giọng đọc truyền cảm, có ngữ điệu nhấn nhá, phát âm song ngữ Anh-Việt chuẩn)
    const cacheKey = `${selectedVoice}:${cleanSpeech.slice(0, 160)}:${cleanSpeech.length}`;
    const cachedUrl = ttsAudioCache.get(cacheKey);

    if (cachedUrl) {
      const audio = new Audio(cachedUrl);
      globalPlayingAudio = audio;
      audio.onplay = () => setIsSpeaking(true);
      audio.onended = () => {
        setIsSpeaking(false);
        globalPlayingAudio = null;
      };
      audio.onerror = () => {
        setIsSpeaking(false);
        globalPlayingAudio = null;
        fallbackSpeak();
      };
      try {
        await audio.play();
        return;
      } catch (err) {
        console.warn('Cached audio playback failed, falling back:', err);
      }
    }

    setIsLoadingAudio(true);
    let ttsStatus: number | null = null;
    try {
      const token = localStorage.getItem('lavitree_token');
      const res = await fetch('/api/v1/agent/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          text: cleanSpeech,
          voice: selectedVoice,
        }),
      });

      if (!res.ok) {
        ttsStatus = res.status;
        throw new Error(`TTS API status ${res.status}`);
      }

      const blob = await res.blob();
      const audioUrl = URL.createObjectURL(blob);
      ttsAudioCache.set(cacheKey, audioUrl);

      const audio = new Audio(audioUrl);
      globalPlayingAudio = audio;
      audio.onplay = () => {
        setIsSpeaking(true);
        setIsLoadingAudio(false);
      };
      audio.onended = () => {
        setIsSpeaking(false);
        globalPlayingAudio = null;
      };
      audio.onerror = (e) => {
        console.error('Neural Audio playback error:', e);
        setIsSpeaking(false);
        setIsLoadingAudio(false);
        globalPlayingAudio = null;
        toast.warning('Không phát được âm thanh AI Neural, đang dùng giọng tạm của máy.');
        fallbackSpeak();
      };
      await audio.play();
    } catch (err: any) {
      console.warn('Neural TTS failed, using fallback speech synthesis:', err);
      toast.warning(ttsFailureMessage(ttsStatus), { duration: 4000 });
      fallbackSpeak();
    } finally {
      setIsLoadingAudio(false);
    }
  };

  if (isUser) {
    return (
      <div className="flex justify-end gap-2.5 mb-5">
        <div className="max-w-[85%] sm:max-w-[75%] bg-emerald-700 text-white rounded-2xl rounded-tr-none px-3.5 py-2.5 shadow-sm">
          {message.image_url && (
            <div className="mb-2.5 rounded-xl overflow-hidden max-w-xs border border-white/20 bg-black/20">
              <img
                src={message.image_url}
                alt="Ảnh đính kèm từ người dùng"
                className="w-full h-auto max-h-56 object-cover cursor-pointer hover:opacity-95 transition-opacity"
                onClick={() => window.open(message.image_url, '_blank')}
              />
            </div>
          )}
          {!message.image_url && message.image_status === 'not_stored' && (
            <p className="mb-1.5 text-[11px] italic text-emerald-100">
              📷 Đã gửi 1 ảnh (ảnh không được lưu vì không nhận diện được lá cây)
            </p>
          )}
          <p className="whitespace-pre-wrap leading-relaxed text-[length:var(--chat-text,14px)] font-normal">
            {message.content}
          </p>
          <div className="text-[10px] text-emerald-200 mt-1 text-right">
            {new Date(message.timestamp).toLocaleTimeString('vi-VN', {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </div>
        </div>
        <div className="w-8 h-8 rounded-full bg-emerald-100 border border-emerald-300 flex items-center justify-center shrink-0 text-emerald-800">
          <User className="w-4 h-4" />
        </div>
      </div>
    );
  }

  // Assistant Message
  const hasTraceSteps = message.traceSteps && message.traceSteps.length > 0;
  const isDraft =
    Boolean(message.guardrail_triggered) ||
    message.content.includes(DRAFT_TAG) ||
    message.content.toLowerCase().includes('bản nháp');
  // Chưa có quyết định của kỹ sư thì chỉ hiện nhãn nhỏ
  const showDraftChip = isDraft && (!approval || approval.status === 'PENDING');
  // Token kỹ thuật được thay bằng nhãn "Bản nháp" phía trên;
  // Loại bỏ câu khuyến cáo lặp lại ở cuối vì đã chuyển thành thanh ghi chú cố định bên dưới khung chat
  const displayContent = stripDraftTag(message.content)
    .replace(/(?:\r?\n)*\s*Đây là gợi ý tham khảo, không thay thế tư vấn của chuyên gia\.?/gi, '')
    .trim();
  // UAT Gemini P1-6: khối ⛔ do hệ thống chèn hiện thành khung cảnh báo riêng
  const { body: answerBody, warning: safetyWarning } = splitSafetyBlock(displayContent);

  return (
    <div className="flex gap-2.5 mb-5 items-start">
      <img
        src={laviAvatarImg}
        alt="Lavi"
        className="w-9 h-9 rounded-full bg-emerald-50 border border-emerald-200 object-contain p-0.5 shrink-0 shadow-sm mt-1 dark:bg-emerald-950/40 dark:border-emerald-800"
      />

      <div className="flex-1 min-w-0 bg-card text-card-foreground border border-border rounded-2xl rounded-tl-none p-3.5 sm:p-4 shadow-xs space-y-3">
        {/* Header tin nhắn AI */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-sm text-foreground flex items-center gap-1.5">
              Lavi
            </span>
            {message.is_offline_fallback && (
              <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300 text-[10px]">
                Đang dùng hướng dẫn lưu sẵn
              </Badge>
            )}
            {message.isStreaming && (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1 text-[11px] text-emerald-600 font-medium"
              >
                <Loader2 className="w-3 h-3 animate-spin" />
                {describeWaitingStatus(message.traceSteps, displayContent.length > 0)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-zinc-400">
            {/* Bộ điều khiển đọc AI Neural (Microsoft Edge Voice) */}
            {!message.isStreaming && displayContent && (
              <div className="inline-flex items-center gap-1 bg-muted/60 hover:bg-muted/90 rounded-lg p-0.5 border border-border/50">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleToggleSpeak}
                  disabled={isLoadingAudio}
                  className={cn(
                    "h-6 px-2 text-xs gap-1 rounded-md text-muted-foreground hover:text-foreground transition-colors",
                    isSpeaking && "text-emerald-600 bg-emerald-100/70 dark:bg-emerald-950/50 font-medium",
                    isLoadingAudio && "cursor-wait opacity-80"
                  )}
                  title={isSpeaking ? "Dừng đọc" : `Nghe đọc câu trả lời bằng giọng AI (${selectedVoice === 'vi-VN-HoaiMyNeural' ? 'Nữ - Hoài My' : 'Nam - Nam Minh'})`}
                >
                  {isLoadingAudio ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin text-emerald-600" />
                      <span className="hidden sm:inline text-[11px]">Đang tải...</span>
                    </>
                  ) : isSpeaking ? (
                    <>
                      <VolumeX className="w-3 h-3 text-emerald-600 animate-pulse" />
                      <span className="hidden sm:inline text-[11px] text-emerald-600">Dừng</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-3 h-3 text-emerald-600" />
                      <span className="hidden sm:inline text-[11px]">Đọc AI</span>
                    </>
                  )}
                </Button>

                {/* Chuyển đổi giọng Nữ / Nam */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isSpeaking) {
                      handleToggleSpeak();
                    }
                    setSelectedVoice((prev) =>
                      prev === 'vi-VN-HoaiMyNeural' ? 'vi-VN-NamMinhNeural' : 'vi-VN-HoaiMyNeural'
                    );
                  }}
                  className="px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:text-emerald-700 dark:hover:text-emerald-400 rounded transition-colors"
                  title={`Đổi giọng: Hiện tại là ${selectedVoice === 'vi-VN-HoaiMyNeural' ? 'Nữ (Hoài My)' : 'Nam (Nam Minh)'}`}
                >
                  {selectedVoice === 'vi-VN-HoaiMyNeural' ? 'Nữ' : 'Nam'}
                </button>
              </div>
            )}

            {typeof message.total_latency_ms === 'number' && message.total_latency_ms > 0 && (
              <span className="flex items-center gap-0.5">
                <Clock className="w-3 h-3" />
                {(message.total_latency_ms / 1000).toFixed(1)}s
              </span>
            )}
            <span>
              {new Date(message.timestamp).toLocaleTimeString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          </div>
        </div>

        {/* Kết quả nhận diện ảnh AI Vision */}
        {message.image_diagnosis && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-emerald-600" />
                <span className="font-semibold text-emerald-900 dark:text-emerald-300">
                  Kết quả nhận diện ảnh lá (Lavitree AI Vision):
                </span>
              </div>
              <ResultStatusBadge status={message.image_diagnosis.status} size="sm" />
            </div>

            <div className="flex items-center gap-2 text-foreground font-medium">
              <span>{message.image_diagnosis.disease_name}</span>
              <span className="text-muted-foreground">·</span>
              <span className="text-muted-foreground">{message.image_diagnosis.plant_name}</span>
              <span className="text-emerald-700 dark:text-emerald-400 font-bold ml-auto">
                {Math.round(message.image_diagnosis.confidence * 100)}% độ tin cậy
              </span>
            </div>

            {message.image_diagnosis.warning && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-md p-1.5">
                {message.image_diagnosis.warning}
              </p>
            )}

            {message.image_diagnosis.diagnosis_id && (
              <div className="pt-1 text-[11px]">
                <Link
                  to={`/history/${encodeURIComponent(message.image_diagnosis.diagnosis_id)}`}
                  className="text-primary hover:underline inline-flex items-center gap-1 font-medium"
                >
                  <span>Xem hồ sơ ca chẩn đoán trong Lịch sử khám bệnh</span>
                  <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
            )}
          </div>
        )}

        {/* Các mục phụ thu thành nhãn nhỏ để không đẩy câu trả lời xuống dưới */}
        {(hasTraceSteps || message.guardrail_triggered || showDraftChip) && (
          <div className="relative flex flex-wrap items-center gap-1.5">
            {message.guardrail_triggered && (
              <StatusChip icon={ShieldAlert} label="Thời gian cách ly" tone="danger">
                <strong className="block mb-1">Đã chặn thuốc không kịp thời gian cách ly</strong>
                Vườn sắp thu hoạch hoặc chưa rõ ngày thu hoạch, nên Lavi đã bỏ các thuốc hóa học chưa kịp phân hủy. Hãy
                dùng biện pháp canh tác hoặc chế phẩm sinh học.
              </StatusChip>
            )}
            {showDraftChip && (
              <StatusChip
                icon={approval?.status === 'PENDING' ? Clock : AlertTriangle}
                label={approval?.status === 'PENDING' ? 'Chờ kỹ sư duyệt' : 'Chưa có kỹ sư duyệt'}
                tone="warning"
              >
                {approval?.status === 'PENDING' ? (
                  'Đã gửi cho kỹ sư nông nghiệp. Kết quả sẽ hiện ngay tại tin nhắn này.'
                ) : (
                  <>
                    Đây là gợi ý của AI. Trước khi phun thuốc, hãy hỏi kỹ sư hoặc cán bộ khuyến nông.
                    {canRequestApproval &&
                      onRequestApproval &&
                      Boolean(message.trace_id) &&
                      !message.isStreaming &&
                      message.receivedFinal !== false && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={isSubmittingApproval}
                          onClick={async () => {
                            try {
                              setIsSubmittingApproval(true);
                              await onRequestApproval(message);
                            } finally {
                              setIsSubmittingApproval(false);
                            }
                          }}
                          className="mt-2 h-7 w-full text-[11px]"
                        >
                          {isSubmittingApproval ? 'Đang gửi...' : 'Gửi kỹ sư xác nhận'}
                        </Button>
                      )}
                  </>
                )}
              </StatusChip>
            )}
            {hasTraceSteps && (
              <button
                type="button"
                aria-expanded={isStepsOpen}
                onClick={() => setIsStepsOpen(!isStepsOpen)}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted transition-colors focus:outline-hidden focus:ring-2 focus:ring-ring"
              >
                <BrainCircuit className="w-3 h-3 text-emerald-600" />
                {countLookupSteps(message.traceSteps)} bước tra cứu
                {isStepsOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
            )}
          </div>
        )}

        {/* Khối các bước suy luận ReAct (XAI Observability) */}
        {hasTraceSteps && isStepsOpen && (
          <div className="rounded-xl border border-border bg-muted/40 overflow-hidden text-xs">
              <div className="p-3 space-y-2.5 max-h-64 overflow-y-auto">
                {orderTraceForDisplay(message.traceSteps).map((step, idx) => (
                  <div
                    key={idx}
                    className={`flex gap-2 items-start text-muted-foreground ${step.type === 'thought' && idx > 0 ? 'pt-1.5 border-t border-border/60' : ''}`}
                  >
                    <div className="flex-1 min-w-0 break-words">
                      {step.type === 'thought' && (
                        <div className="text-foreground">
                          <span className="font-medium text-emerald-700 dark:text-emerald-400">Suy nghĩ: </span>
                          {step.thought}
                        </div>
                      )}
                      {step.type === 'action' && (
                        <div className="flex items-center gap-1 text-[11px] font-medium text-purple-700 dark:text-purple-400">
                          <Wrench className="w-3 h-3 shrink-0" />
                          {describeToolStep(step.tool, step.label)}
                        </div>
                      )}
                      {step.type === 'observation' && (
                        <div className="text-muted-foreground text-[11px] pl-4">→ {describeObservation(step.observation, step.summary)}</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
          </div>
        )}

        {/* Kết quả kỹ sư đã duyệt (TASK-36): nội dung quyết định nên luôn hiện đầy đủ */}
        {isDraft && !showDraftChip && (
          <div className="space-y-2">
            {approval?.status === 'APPROVED' ? (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/30 p-3 text-xs text-emerald-900 dark:text-emerald-200 space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Đã được Kỹ sư nông nghiệp xác nhận phác đồ</span>
                  </div>
                  <span className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                    {approval.reviewed_by_name || 'Kỹ sư BVTV'}
                    {approval.reviewed_at ? ` · ${new Date(approval.reviewed_at).toLocaleString('vi-VN')}` : ''}
                  </span>
                </div>
                {approval.reviewer_notes && (
                  <p className="text-emerald-900/90 dark:text-emerald-100/90 leading-relaxed">
                    <strong>Ghi chú Kỹ sư:</strong> {approval.reviewer_notes}
                  </p>
                )}
              </div>
            ) : approval?.status === 'MODIFIED' ? (
              <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/80 dark:bg-sky-950/30 p-3 text-xs text-sky-950 dark:text-sky-100 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 font-semibold text-sky-900 dark:text-sky-200">
                    <ShieldCheck className="w-4 h-4 text-sky-600 shrink-0" />
                    <span>Kỹ sư đã điều chỉnh phác đồ chính thức (ưu tiên áp dụng)</span>
                  </div>
                  <span className="text-[11px] text-sky-700/80 dark:text-sky-300/80">
                    {approval.reviewed_by_name || 'Kỹ sư BVTV'}
                    {approval.reviewed_at ? ` · ${new Date(approval.reviewed_at).toLocaleString('vi-VN')}` : ''}
                  </span>
                </div>
                {approval.revised_answer && (
                  <div className="rounded-lg bg-card/90 border border-sky-200/80 dark:border-sky-800/60 p-2.5 text-foreground whitespace-pre-wrap leading-relaxed">
                    {approval.revised_answer}
                  </div>
                )}
                {approval.reviewer_notes && (
                  <p className="text-sky-900/90 dark:text-sky-200 leading-relaxed">
                    <strong>Ghi chú Kỹ sư:</strong> {approval.reviewer_notes}
                  </p>
                )}
              </div>
            ) : approval?.status === 'REJECTED' ? (
              <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50/80 dark:bg-red-950/30 p-3 text-xs text-red-900 dark:text-red-200 space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                    <span>Kỹ sư từ chối phác đồ nháp — Không áp dụng bản nháp bên dưới</span>
                  </div>
                  <span className="text-[11px] text-red-700/80 dark:text-red-300/80">
                    {approval.reviewed_by_name || 'Kỹ sư BVTV'}
                  </span>
                </div>
                {approval.reviewer_notes && (
                  <p className="leading-relaxed">
                    <strong>Khuyến cáo thay thế:</strong> {approval.reviewer_notes}
                  </p>
                )}
              </div>
            ) : null}
          </div>
        )}

        {/* Nội dung câu trả lời chính (Markdown Rendering an toàn) */}
        {/* Dự án không dùng plugin typography: tự định dạng danh sách, tiêu đề, đoạn cho markdown */}
        <div className="text-[length:var(--chat-text,14px)] text-foreground leading-relaxed break-words [&_p]:my-2 [&_p:first-child]:mt-0 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1 [&_strong]:font-semibold [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-lg [&_h1]:font-bold [&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-bold [&_h3]:mt-3 [&_h3]:mb-1.5 [&_h3]:font-semibold [&_blockquote]:border-l-4 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_hr]:my-3 [&_hr]:border-border">
          <ReactMarkdown
            components={{
              // Chặn các thẻ HTML nguy hiểm, style chuẩn Be Vietnam Pro
              a: ({ href, children }) => {
                const isSafe = href?.startsWith('http://') || href?.startsWith('https://');
                return (
                  <a
                    href={isSafe ? href : '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-emerald-700 dark:text-emerald-400 underline font-medium hover:text-emerald-800"
                  >
                    {children}
                  </a>
                );
              },
              table: ({ children }) => (
                <div className="overflow-x-auto my-3 border border-zinc-200 dark:border-zinc-800 rounded-lg">
                  <table className="w-full text-xs text-left border-collapse">{children}</table>
                </div>
              ),
              th: ({ children }) => (
                <th className="bg-zinc-100 dark:bg-zinc-800 p-2 font-semibold border-b border-zinc-200 dark:border-zinc-700">
                  {children}
                </th>
              ),
              td: ({ children }) => (
                <td className="p-2 border-b border-zinc-100 dark:border-zinc-800">{children}</td>
              ),
              img: ({ src, alt }) => {
                if (!src) return null;
                // Siết chặt: chỉ vẽ <img> nếu src nằm trong danh sách ảnh reference_images đã duyệt
                const isApproved = message.reference_images?.some((r) => r.image_url === src);
                if (!isApproved) {
                  return (
                    <a
                      href={src}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary underline text-xs inline-flex items-center gap-1 my-1"
                    >
                      <span>[Ảnh minh họa: {alt || 'Liên kết ngoài'}]</span>
                    </a>
                  );
                }
                return (
                  <span className="block my-3">
                    <img
                      src={src}
                      alt={alt || 'Ảnh minh họa triệu chứng'}
                      className="max-h-72 max-w-full rounded-xl object-contain border border-border shadow-xs hover:shadow-md transition-all cursor-pointer bg-muted/20 hover:opacity-95"
                      loading="lazy"
                      onClick={() => window.open(src, '_blank')}
                    />
                    {alt && (
                      <span className="block text-xs text-muted-foreground mt-1.5 italic">
                        📷 {alt} (Bấm vào ảnh để xem kích thước lớn)
                      </span>
                    )}
                  </span>
                );
              },
            }}
          >
            {answerBody}
          </ReactMarkdown>
          {message.quota_notice?.needsLogin && (
            <div data-testid="quota-login" className="mt-3 flex flex-wrap gap-2">
              <Button asChild size="sm" className="h-8">
                <Link to="/login?next=%2Fchat">Đăng nhập để hỏi tiếp</Link>
              </Button>
              <Button asChild size="sm" variant="outline" className="h-8">
                <Link to="/register">Tạo tài khoản miễn phí</Link>
              </Button>
            </div>
          )}
          {safetyWarning && (
            <div
              role="alert"
              data-testid="safety-callout"
              className="mt-3 flex gap-2.5 rounded-xl border-2 border-red-500/80 bg-red-50 p-3 text-red-900 dark:border-red-500/70 dark:bg-red-950/40 dark:text-red-100"
            >
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
              <div className="min-w-0 space-y-1 text-[length:var(--chat-text,14px)] leading-relaxed">
                {safetyWarning.split('\n').map((line, i) => {
                  const t = line.trim();
                  if (!t) return null;
                  if (i === 0 || /^[🌿⛔]/u.test(t))
                    return (
                      <p key={i} className={cn('font-bold', i > 0 && 'pt-1')}>
                        {t.replace(/^⛔\s*/u, '')}
                      </p>
                    );
                  if (/^[-*•]\s+/.test(t))
                    return (
                      <p key={i} className="pl-4 -indent-3">
                        • {t.replace(/^[-*•]\s+/, '')}
                      </p>
                    );
                  return <p key={i}>{t}</p>;
                })}
              </div>
            </div>
          )}
        </div>

        {/* Thẻ cập nhật / đề xuất Kế hoạch chăm vườn (TASK-39) */}
        {((message.plan_updates && message.plan_updates.length > 0) ||
          (message.plan_proposals && message.plan_proposals.length > 0)) && (
          <CarePlanActionCards
            updates={message.plan_updates}
            proposals={message.plan_proposals}
            plans={carePlans}
            liveProposals={carePlanProposals}
            onUndoRevision={onUndoPlanRevision}
            onApplyProposal={onApplyPlanProposal}
            onDismissProposal={onDismissPlanProposal}
            onAskRepropose={onAskRepropose}
          />
        )}

        {/* Ảnh mẫu triệu chứng bệnh đã kiểm duyệt từ Kho tri thức */}
        {message.reference_images && message.reference_images.length > 0 && (
          <ReferenceImageGallery images={message.reference_images} diseaseCode={effectiveDiseaseCode} />
        )}

        {/* Thẻ gợi ý sản phẩm điều trị (Chuyển sang /store/:id) */}
        {message.suggested_products && message.suggested_products.length > 0 && (
          <ProductSuggestionCards products={message.suggested_products} />
        )}

        {/* Khối Danh mục Nguồn tài liệu tham khảo gọn gàng (BẮT BUỘC Điều 25 Luật SHTT) */}
        {groupedCitations.length > 0 && (
          <div className="mt-3 pt-2.5 border-t border-zinc-100 dark:border-zinc-800 text-xs">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-zinc-700 dark:text-zinc-300 text-[11px]">
                <BookOpen className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Nguồn tham khảo ({groupedCitations.length})</span>
              </div>
              {totalExcerptsCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowExcerpts((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  <span>
                    {showExcerpts ? 'Thu gọn trích đoạn' : `Xem ${totalExcerptsCount} trích đoạn`}
                  </span>
                  {showExcerpts ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              )}
            </div>

            <div className="space-y-1">
              {groupedCitations.map((c, cIdx) => {
                const isSafeUrl =
                  c.source_url.startsWith('http://') || c.source_url.startsWith('https://');
                return (
                  <div
                    key={c.key}
                    className="rounded-md bg-zinc-50/80 dark:bg-zinc-900/60 border border-zinc-200/70 dark:border-zinc-800 px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex items-baseline gap-1.5 truncate">
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                          [{cIdx + 1}]
                        </span>
                        {isSafeUrl ? (
                          <a
                            href={c.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-zinc-800 dark:text-zinc-100 hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline truncate"
                            title={c.source_title}
                          >
                            {c.source_title}
                          </a>
                        ) : (
                          <span
                            className="font-medium text-zinc-800 dark:text-zinc-100 truncate"
                            title={c.source_title}
                          >
                            {c.source_title}
                          </span>
                        )}
                        <span className="text-zinc-400 shrink-0">·</span>
                        <span className="text-zinc-500 dark:text-zinc-400 truncate shrink">
                          {c.organization}
                        </span>
                      </div>

                      {isSafeUrl && (
                        <a
                          href={c.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-emerald-700 dark:text-emerald-400 hover:underline shrink-0 inline-flex items-center gap-0.5 text-[10px]"
                          title="Mở bài gốc"
                        >
                          <span>Bài gốc</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      )}
                    </div>

                    {showExcerpts && c.excerpts.length > 0 && (
                      <div className="mt-1.5 pl-3.5 space-y-1 border-l-2 border-emerald-200 dark:border-emerald-800/70">
                        {c.excerpts.map((ex, eIdx) => (
                          <p
                            key={eIdx}
                            className="text-zinc-600 dark:text-zinc-400 italic leading-relaxed line-clamp-2"
                          >
                            {ex.is_verbatim ? `"${ex.text}"` : ex.text}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Nút Xem bệnh này trong Sổ tay (TASK-20) */}
        {!isUser && !message.isStreaming && message.receivedFinal && effectiveDiseaseCode && (
          <div className="mt-3 pt-2.5 border-t border-border/60 flex items-center justify-end">
            <Button
              asChild
              variant="outline"
              size="sm"
              className="h-7 text-xs border-primary text-primary hover:bg-primary/10 transition-colors"
            >
              <Link to={`/handbook/${encodeURIComponent(effectiveDiseaseCode)}`}>
                <BookOpen className="w-3.5 h-3.5 mr-1" />
                Xem bệnh này trong Sổ tay
              </Link>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
};
