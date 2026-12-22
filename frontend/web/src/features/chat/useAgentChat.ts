import { useState, useRef, useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import {
  ChatMessage,
  ChatContextAttachment,
  ChatContextParams,
  FarmerProfile,
  ImageContext,
  ImageDiagnosisInfo,
} from './types';
import { stripPartialDraftTag } from './draftTag';
import { applySseEvent, createInitialSseStreamState } from './sseReducer';
import { ChatQuotaError, describeQuotaError, describeTooManyRequests, quotaKindFrom } from './chatErrors';
import type { PlanProposalEvent, PlanUpdateEvent } from '../carePlans/types';
import apiClient from '@/lib/api-client';

export interface UseAgentChatOptions {
  initialDiseaseCode?: string | null;
  initialLocation?: string;
  /** Lựa chọn trong "Vườn của tôi", gửi kèm mỗi câu hỏi */
  preferences?: Pick<FarmerProfile, 'is_organic' | 'is_vietgap'>;
  onPlanUpdate?: (evt: PlanUpdateEvent) => void;
  onPlanProposal?: (evt: PlanProposalEvent) => void;
}

export function useAgentChat(options: UseAgentChatOptions = {}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);

  // Lưu trữ ngữ cảnh canh tác nông nghiệp
  const [contextParams, setContextParams] = useState<ChatContextParams>({
    // Không đặt địa phương mặc định: người dùng chưa nhập thì Agent không tự kiểm tra thời tiết nơi khác
    location: options.initialLocation || '',
    harvest_days_left: null,
    current_disease_code: options.initialDiseaseCode || null,
  });

  // Đồng bộ khi prop đổi từ router
  useEffect(() => {
    if (options.initialDiseaseCode !== undefined) {
      setContextParams(prev => ({
        ...prev,
        current_disease_code: options.initialDiseaseCode || null,
      }));
    }
  }, [options.initialDiseaseCode]);

  const abortControllerRef = useRef<AbortController | null>(null);
  const preferencesRef = useRef(options.preferences);
  preferencesRef.current = options.preferences;
  const onPlanUpdateRef = useRef(options.onPlanUpdate);
  onPlanUpdateRef.current = options.onPlanUpdate;
  const onPlanProposalRef = useRef(options.onPlanProposal);
  onPlanProposalRef.current = options.onPlanProposal;

  // Rời trang Chat khi đang stream: hủy kết nối để không giữ luồng và không cập nhật state đã unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  const stopGeneration = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      setIsStreaming(false);
      setMessages(prev => {
        if (prev.length === 0) return prev;
        const last = prev[prev.length - 1];
        if (last.role === 'assistant' && last.isStreaming) {
          return [
            ...prev.slice(0, -1),
            { ...last, isStreaming: false, content: stripPartialDraftTag(last.content) + ' *(Đã dừng phản hồi)*' },
          ];
        }
        return prev;
      });
      toast.info('Đã dừng nhận phản hồi từ Trợ lý.');
    }
  }, []);

  const sendMessage = useCallback(
    async (
      userInput: string,
      overrideParams?: Partial<ChatContextParams>,
      imageUrl?: string,
      imageContext?: ImageContext,
      imageDiagnosis?: ImageDiagnosisInfo,
      planId?: string | null,
      stepId?: string | null,
      attachments?: ChatContextAttachment[]
    ) => {
      const trimmed = userInput.trim();
      if (!trimmed || isStreaming) return;

      if (trimmed.length > 2000) {
        toast.error('Câu hỏi vượt quá giới hạn 2000 ký tự cho phép.');
        return;
      }

      setError(null);

      const userMessageId = `msg-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const userMessage: ChatMessage = {
        id: userMessageId,
        role: 'user',
        content: trimmed,
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
        image_url: imageUrl,
        timestamp: new Date().toISOString(),
      };

      const assistantMessageId = `msg-ai-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const placeholderAssistant: ChatMessage = {
        id: assistantMessageId,
        role: 'assistant',
        content: '',
        traceSteps: [],
        image_diagnosis: imageDiagnosis,
        timestamp: new Date().toISOString(),
        isStreaming: true,
      };

      setMessages(prev => [...prev, userMessage, placeholderAssistant]);
      setIsStreaming(true);

      const mergedParams: ChatContextParams = {
        ...contextParams,
        ...overrideParams,
      };

      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const token = localStorage.getItem('lavitree_token');
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        };

        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }

        const payload: Record<string, any> = {
          message: trimmed,
          conversation_id: conversationId || undefined,
          location: mergedParams.location?.trim() || null,
          harvest_days_left: mergedParams.harvest_days_left ?? null,
          current_disease_code: mergedParams.current_disease_code || null,
          is_organic: preferencesRef.current?.is_organic ?? false,
          is_vietgap: preferencesRef.current?.is_vietgap ?? false,
        };
        if (planId) {
          payload.plan_id = planId;
        }
        if (stepId) {
          payload.step_id = stepId;
        }
        if (imageContext) {
          payload.image_context = imageContext;
        }

        const response = await fetch('/api/v1/agent/chat', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        // Xử lý các mã lỗi nghiệp vụ & bảo mật SSOT
        if (!response.ok) {
          let errDetail = 'Không thể kết nối tới Trợ lý AI.';
          try {
            const errJson = await response.json();
            const detail = errJson.detail ?? errJson.message;
            if (typeof detail === 'string') {
              errDetail = detail;
            } else if (Array.isArray(detail)) {
              // FastAPI 422 trả mảng lỗi Pydantic: lấy thông điệp đầu tiên thay vì in "[object Object]"
              errDetail = detail.map((d: { msg?: string }) => d?.msg).filter(Boolean).join('; ') || errDetail;
            }
          } catch {
            // Không parse được json
          }

          if (response.status === 401) {
            // Core API mới là nơi quyết định phiên đăng nhập. Agent từ chối token có thể do Agent
            // cấu hình sai khóa JWT; không được vì thế mà đăng xuất người dùng.
            // Hỏi lại Core: nếu Core cũng trả 401 thì interceptor của apiClient tự đăng xuất.
            let coreAcceptsToken = false;
            try {
              await apiClient.get('/auth/me');
              coreAcceptsToken = true;
            } catch {
              coreAcceptsToken = false;
            }
            if (coreAcceptsToken) {
              throw new Error(
                'Trợ lý Lavi chưa xác thực được tài khoản của bạn (lỗi cấu hình máy chủ). Bạn vẫn đang đăng nhập; vui lòng thử lại sau.'
              );
            }
            throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
          }

          if (response.status === 503) {
            throw new Error(errDetail || 'Trợ lý Lavi tạm thời chưa sẵn sàng. Vui lòng thử lại sau.');
          }

          if (response.status === 429) {
            // loi-code 15/08: agent ghi loại hạn mức ở header; nginx (quá 10 lượt/phút) thì không có header
            throw new ChatQuotaError(describeTooManyRequests(response.headers.get('X-Lavi-Quota')));
          }

          if (response.status === 410) {
            throw new Error(errDetail);
          }

          if (response.status === 422) {
            throw new Error(errDetail || 'Dữ liệu câu hỏi không hợp lệ (vượt 2000 ký tự).');
          }

          throw new Error(`[HTTP ${response.status}] ${errDetail}`);
        }

        if (!response.body) {
          throw new Error('Máy chủ không hỗ trợ luồng phản hồi streaming.');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        let streamState = createInitialSseStreamState();

        let streamDone = false;
        while (!streamDone) {
          const { done, value } = await reader.read();
          if (done) {
            streamDone = true;
            // Xả phần còn lại của decoder và xử lý khối cuối dù server không gửi "\n\n" kết thúc
            buffer += decoder.decode();
          } else {
            buffer += decoder.decode(value, { stream: true });
          }

          // Chuẩn SSE cho phép xuống dòng CRLF, LF hoặc CR
          buffer = buffer.replace(/\r\n?/g, '\n');

          // Phân tách từng khối sự kiện SSE (ngăn cách bởi dòng trống)
          const parts = buffer.split('\n\n');
          buffer = streamDone ? '' : parts.pop() || ''; // Phần cuối chưa hoàn chỉnh giữ lại buffer

          for (const part of parts) {
            if (!part.trim()) continue;

            const lines = part.split('\n');
            let eventName = 'message';
            const dataLines: string[] = [];

            for (const line of lines) {
              if (line.startsWith(':')) continue; // Dòng chú thích / keep-alive
              if (line.startsWith('event:')) {
                eventName = line.substring(6).trim();
              } else if (line.startsWith('data:')) {
                // Nhiều dòng data: trong cùng một sự kiện được nối bằng "\n" theo chuẩn SSE
                dataLines.push(line.substring(5).replace(/^ /, ''));
              }
            }

            const dataStr = dataLines.join('\n');
            if (!dataStr) continue;

            try {
              const data = JSON.parse(dataStr) as Record<string, unknown>;
              const prevConvId = streamState.conversationId;
              const prevUpdateCount = streamState.planUpdates.length;
              const prevProposalCount = streamState.planProposals.length;
              streamState = applySseEvent(streamState, eventName, data);

              if (streamState.conversationId && streamState.conversationId !== prevConvId) {
                setConversationId(streamState.conversationId);
              }
              if (eventName === 'plan_update' && streamState.planUpdates.length > prevUpdateCount) {
                const latest = streamState.planUpdates[streamState.planUpdates.length - 1];
                onPlanUpdateRef.current?.(latest);
              }
              if (eventName === 'plan_proposal' && streamState.planProposals.length > prevProposalCount) {
                const latest = streamState.planProposals[streamState.planProposals.length - 1];
                onPlanProposalRef.current?.(latest);
              }

              // Cập nhật state tin nhắn assistant đang stream
              const snapshot = streamState;
              setMessages(prev => {
                const updated = [...prev];
                const lastIdx = updated.length - 1;
                if (lastIdx >= 0 && updated[lastIdx].id === assistantMessageId) {
                  updated[lastIdx] = {
                    ...updated[lastIdx],
                    content: snapshot.accumulatedContent,
                    traceSteps: snapshot.traceSteps,
                    citations: snapshot.citations,
                    reference_images: snapshot.referenceImages,
                    suggested_products: snapshot.suggestedProducts,
                    follow_up_questions: snapshot.followUpQuestions,
                    plan_questions: snapshot.planQuestions,
                    plan_updates: snapshot.planUpdates,
                    plan_proposals: snapshot.planProposals,
                    guardrail_triggered: snapshot.guardrailTriggered,
                    is_offline_fallback: snapshot.isOfflineFallback,
                    draft_order: snapshot.draftOrder,
                    total_latency_ms: snapshot.totalLatencyMs,
                    trace_id: snapshot.traceId,
                    isStreaming: eventName !== 'final_answer',
                    receivedFinal: snapshot.receivedFinal,
                    expert_review: snapshot.expertReview,
                  };
                }
                return updated;
              });
            } catch (jsonErr) {
              console.warn('[useAgentChat] Failed to parse SSE data JSON:', dataStr, jsonErr);
            }
          }
        }

        // Máy chủ gửi sự kiện "error" có mã hạn mức: báo đúng câu thay vì "mất kết nối"
        const sseQuota = quotaKindFrom(streamState.errorCode);
        if (!streamState.receivedFinal && (sseQuota || streamState.errorMessage)) {
          throw sseQuota
            ? new ChatQuotaError(describeQuotaError(sseQuota))
            : new Error(streamState.errorMessage || 'Trợ lý Lavi gặp lỗi khi trả lời.');
        }

        // Stream đóng mà chưa có final_answer = mất kết nối giữa chừng: giữ phần đã nhận và báo rõ
        if (!streamState.receivedFinal) {
          const msg = 'Kết nối tới Trợ lý bị ngắt trước khi có câu trả lời hoàn chỉnh.';
          setError(msg);
          toast.error(msg);
        }
        const finalReceived = streamState.receivedFinal;
        setMessages(prev => {
          const updated = [...prev];
          const lastIdx = updated.length - 1;
          if (lastIdx >= 0 && updated[lastIdx].id === assistantMessageId) {
            const current = updated[lastIdx];
            updated[lastIdx] = {
              ...current,
              content: finalReceived
                ? current.content
                : accumulatedContentOr(current.content) ||
                '⚠️ *Không nhận được câu trả lời hoàn chỉnh. Vui lòng thử lại.*',
              isStreaming: false,
            };
          }
          return updated;
        });
      } catch (err: any) {
        if (err.name === 'AbortError') {
          return;
        }
        const errorMsg = err.message || 'Mất kết nối với máy chủ AI Agent.';
        const quotaView = err instanceof ChatQuotaError ? err.view : null;
        // fetch hỏng thật (mất mạng) mới là lỗi kết nối; lỗi có câu báo của máy chủ thì ghi đúng câu đó
        const isNetworkError = err instanceof TypeError;
        setError(errorMsg);
        if (!quotaView) toast.error(errorMsg);

        setMessages(prev => {
          const updated = [...prev];
          const lastIdx = updated.length - 1;
          if (lastIdx >= 0 && updated[lastIdx].id === assistantMessageId) {
            updated[lastIdx] = {
              ...updated[lastIdx],
              content:
                accumulatedContentOr(updated[lastIdx].content) ||
                (quotaView
                  ? quotaView.text
                  : isNetworkError
                    ? '⚠️ *Không thể nhận câu trả lời do sự cố kết nối. Vui lòng kiểm tra mạng và thử lại.*'
                    : `⚠️ ${errorMsg}`),
              quota_notice: quotaView?.quota
                ? { kind: quotaView.quota, needsLogin: quotaView.needsLogin }
                : undefined,
              isStreaming: false,
            };
          }
          return updated;
        });
      } finally {
        setIsStreaming(false);
        abortControllerRef.current = null;
      }
    },
    [contextParams, conversationId, isStreaming]
  );

  const clearMessages = useCallback(() => {
    stopGeneration();
    setMessages([]);
    setConversationId(null);
    setError(null);
  }, [stopGeneration]);

  const loadSession = useCallback((session: import('./types').ChatSession) => {
    stopGeneration();
    setMessages(session.messages || []);
    setConversationId(session.id || null);
    if (session.contextParams) {
      setContextParams(session.contextParams);
    }
    setError(null);
  }, [stopGeneration]);

  return {
    messages,
    setMessages,
    isStreaming,
    error,
    conversationId,
    setConversationId,
    contextParams,
    setContextParams,
    sendMessage,
    stopGeneration,
    clearMessages,
    loadSession,
  };
}

function accumulatedContentOr(existing: string) {
  const received = stripPartialDraftTag(existing);
  return received ? received + '\n\n*(Đường truyền gián đoạn giữa chừng)*' : '';
}
