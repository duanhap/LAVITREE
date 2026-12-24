import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AtSign,
  Send,
  Square,
  Plus,
  MessageSquare,
  Trash2,
  X,
  PanelLeftClose,
  PanelLeft,
  PanelRight,
  PanelRightClose,
  CalendarCheck2,
  HelpCircle,
  RotateCcw,
  Mic,
  MicOff,
  Image as ImageIcon,
  Loader2,
  Crop,
  MapPin,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { CarePlanPanel } from '@/features/carePlans/CarePlanPanel';
import { slotPatch } from '@/features/carePlans/calendar';
import { useCarePlans } from '@/features/carePlans/useCarePlans';
import {
  CARE_PLAN_DRAG_MIME,
  type CarePlan,
  type CarePlanDragPayload,
  type CarePlanStep,
} from '@/features/carePlans/types';
import LeafCropper from '@/features/diagnose/components/LeafCropper';
import { fileToDataUrl, prepareImageForUpload } from '@/features/diagnose/prepare-image';
import { OTHER_PLANT, plantKeyFromText, plantParam } from '@/features/diagnose/plants';
import PlantPicker from '@/features/diagnose/components/PlantPicker';
import UnsupportedPlantDialog from '@/features/diagnose/components/UnsupportedPlantDialog';
import { getResultStatus } from '@/features/diagnose/status';
import type { DiagnoseResponse } from '@/features/diagnose/types';
import { useAgentChat } from '@/features/chat/useAgentChat';
import { ChatMessageItem } from '@/features/chat/ChatMessageItem';
import {
  ChatAttachmentChips,
  ChatMentionPopover,
  attachmentFromDisease,
  attachmentFromPlan,
  attachmentFromStep,
  filterMentionOptions,
  findTrailingMentionQuery,
  mergeChatAttachment,
} from '@/features/chat/ChatMentionPicker';
import { ExpertPreviewDialog, type ExpertRequestTarget } from '@/features/expert/ExpertPreviewDialog';
import { THREADS_CHANGED_EVENT } from '@/features/expert/useUnreadThreads';
import { ChatDisplaySettings } from '@/features/chat/ChatDisplaySettings';
import { GardenProfilePanel } from '@/features/chat/GardenProfilePanel';
import { PanelResizer, usePanelWidth } from '@/features/chat/PanelResizer';
import { CHAT_FONTS, CHAT_TEXT_SIZES, readChatDisplay, saveChatDisplay } from '@/features/chat/chatDisplay';
import {
  deleteServerSession,
  fetchFarmerProfile,
  fetchServerSessionDetail,
  fetchServerSessions,
  updateFarmerProfile,
} from '@/features/chat/chatHistoryApi';
import {
  LOCATION_STORAGE_KEY,
  ageHarvestDays,
  readStoredSessions,
  removeFromGuestStorage,
  sessionsStorageKey,
  dropInlineImages,
  TEMP_SESSION_ID,
  adoptConversationId,
  mergeServerSessions,
} from '@/features/chat/chatStorage';
import {
  fetchMyPlanApprovals,
} from '@/features/chat/planApprovalApi';
import {
  ChatContextAttachment,
  ChatSession,
  ChatMessage,
  FarmerProfile,
  ImageContext,
  ImageDiagnosisInfo,
  PlanApprovalItem,
} from '@/features/chat/types';
import { useAuth } from '@/context/AuthContext';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { useLaviStatus } from '@/features/chat/useLaviStatus';
import { LAVI_STATUS_DOT, LAVI_STATUS_TEXT } from '@/features/chat/laviStatus';
import laviAvatarImg from '@/assets/brand/lavi-avatar-192.webp';
import lavi3dImg from '@/assets/brand/lavi-3d-happy-720.webp';


/** Từ bề rộng này mới đủ chỗ cho cả lịch sử, chat và khung phải */
const WIDE_SCREEN_PX = 1440;
/** Gần chạm giới hạn 2000 ký tự mới hiện bộ đếm, bình thường để ô nhập gọn */
const SHOW_COUNT_FROM = 1800;
const CARE_PLAN_PANEL_STORAGE_KEY = 'lavitree_care_plan_panel_open';

function readSavedCarePlanPanelOpen(): boolean {
  try {
    const raw = localStorage.getItem(CARE_PLAN_PANEL_STORAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

function readSavedLocation(): string {
  try {
    return localStorage.getItem(LOCATION_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

// Đổi tài khoản (đăng nhập, đăng xuất) thì dựng lại trang: tin nhắn và lịch sử của người trước không còn trong bộ nhớ
// UAT2-2: lời dặn cho người không rành máy, không nhắc "thanh URL" hay "localhost"
const RECENT_SESSION_MS = 6 * 60 * 60 * 1000;

const MIC_BLOCKED_MESSAGE =
  'Máy chưa cho Lavi dùng micro. Bạn bấm hình ổ khóa 🔒 ở dòng địa chỉ trên cùng của trang, chọn "Cho phép" micro, rồi bấm lại nút micro. Không được thì bạn cứ gõ chữ, Lavi vẫn hiểu.';

export const ChatPage: React.FC = () => {
  const { user, isLoading } = useAuth();
  if (isLoading) return null;
  const userId = user?.id ?? null;
  return <ChatPageContent key={userId ?? 'guest'} userId={userId} />;
};

const ChatPageContent: React.FC<{ userId: string | null }> = ({ userId }) => {
  const isAuthenticated = userId !== null;
  const [searchParams, setSearchParams] = useSearchParams();
  const [farmerProfile, setFarmerProfile] = useState<FarmerProfile>({
    default_location: null,
    primary_crops: [],
    is_vietgap: false,
    is_organic: false,
    farm_notes: null,
  });
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [planApprovals, setPlanApprovals] = useState<PlanApprovalItem[]>([]);
  const [approvalsVersion, setApprovalsVersion] = useState(0);
  const [expertTarget, setExpertTarget] = useState<ExpertRequestTarget | null>(null);
  // TASK-71: câu trả lời cần cuộn tới khi mở từ "Tư vấn từ chuyên gia"
  const [focusTrace, setFocusTrace] = useState<string | null>(null);
  const [highlightTrace, setHighlightTrace] = useState<string | null>(null);
  const [openThreadTrace, setOpenThreadTrace] = useState<string | null>(null);

  // Ngữ cảnh bệnh từ URL query (?class_code=...)
  const rawClassCode = searchParams.get('class_code');
  const classCodeParam =
    rawClassCode && /^[A-Za-z0-9_(),. -]{1,100}$/.test(rawClassCode) ? rawClassCode : null;
  const [diseaseNameVi, setDiseaseNameVi] = useState<string | null>(null);

  // Giao diện: Thu gọn / mở rộng sidebar lịch sử, bảng cài đặt vườn & khung Kế hoạch chăm vườn (TASK-38)
  // Màn hình hẹp: khung Vườn & Kế hoạch đang mở thì thu lịch sử lại để phần chat đủ rộng
  const [isSidebarOpen, setIsSidebarOpen] = useState(
    () => window.innerWidth >= WIDE_SCREEN_PX || (window.innerWidth >= 1024 && !readSavedCarePlanPanelOpen())
  );
  const historyPanel = usePanelWidth({ storageKey: 'lavitree_history_width', initial: 256, min: 200, max: 420 });
  const planPanel = usePanelWidth({
    storageKey: 'lavitree_plan_panel_width',
    initial: window.innerWidth >= WIDE_SCREEN_PX ? 400 : 340,
    min: 300,
    max: 760,
  });
  const [chatDisplay, setChatDisplay] = useState(readChatDisplay);
  const [isGardenDialogOpen, setIsGardenDialogOpen] = useState(false);
  const [isCarePlanPanelOpen, setIsCarePlanPanelOpen] = useState<boolean>(() => readSavedCarePlanPanelOpen());
  const [isMobilePlanSheetOpen, setIsMobilePlanSheetOpen] = useState(false);
  // Ngữ cảnh @đính_kèm theo từng tin nhắn (tự xóa sau khi gửi để câu sau không bị dính ngữ cảnh cũ)
  const [pendingAttachments, setPendingAttachments] = useState<ChatContextAttachment[]>([]);
  const [mentionState, setMentionState] = useState<{
    open: boolean;
    query: string;
    startIndex: number | null;
    selectedIndex: number;
  }>({ open: false, query: '', startIndex: null, selectedIndex: 0 });
  const pendingUrlPlanRef = useRef<string | null>(null);
  const [isDragOverChat, setIsDragOverChat] = useState(false);
  const dragDepthRef = useRef(0);

  const carePlans = useCarePlans(isAuthenticated);
  const planAtt = pendingAttachments.find(a => a.kind === 'step' || a.kind === 'plan') || null;
  const diseaseAtt = pendingAttachments.find(a => a.kind === 'disease') || null;
  const activePlanId = planAtt?.plan_id || null;
  const activeStepId = planAtt?.kind === 'step' ? planAtt.step_id || null : null;
  const activePlan = activePlanId ? carePlans.plans.find(p => p.id === activePlanId) || null : null;
  const activeStep =
    activePlan && activeStepId
      ? activePlan.steps.find(s => s.id === activeStepId) || null
      : null;

  useEffect(() => {
    try {
      localStorage.setItem(CARE_PLAN_PANEL_STORAGE_KEY, String(isCarePlanPanelOpen));
    } catch {
      // ignore
    }
  }, [isCarePlanPanelOpen]);

  // Nếu kế hoạch đang gắn chip bị xóa, tự gỡ khỏi dải đính kèm
  useEffect(() => {
    if (activePlanId && !carePlans.loading && !carePlans.plans.some(p => p.id === activePlanId)) {
      setPendingAttachments(prev => prev.filter(a => a.plan_id !== activePlanId));
    }
  }, [activePlanId, carePlans.loading, carePlans.plans]);

  useEffect(() => {
    if (activeStepId && activePlan && !activePlan.steps.some(s => s.id === activeStepId)) {
      setPendingAttachments(prev => prev.filter(a => a.step_id !== activeStepId));
    }
  }, [activePlan, activeStepId]);

  // Quản lý danh sách các phiên trò chuyện (Chat Sessions History)
  const [sessions, setSessions] = useState<ChatSession[]>(() => readStoredSessions(userId));
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  const {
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
  } = useAgentChat({
    initialDiseaseCode: null,
    initialLocation: readSavedLocation(),
    preferences: farmerProfile,
    onPlanUpdate: () => {
      carePlans.refresh();
    },
    onPlanProposal: evt => {
      carePlans.upsertProposalFromSse(evt);
    },
  });

  const [inputMessage, setInputMessage] = useState('');
  // Điện thoại hẹp: ô gõ ngắn, chữ gợi ý ngắn để khỏi bị cụt (nút @ ẩn, vẫn gõ @ được)
  const laviStatus = useLaviStatus();
  const [narrowChat, setNarrowChat] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 480px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 480px)');
    const onChange = () => setNarrowChat(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Chỉ tự cuộn theo câu trả lời khi người dùng đang ở cuối khung; kéo lên đọc lại thì không bị giật xuống
  const stickToBottomRef = useRef(true);
  // Chỉ báo lỗi hết dung lượng lưu lịch sử 1 lần mỗi lần mở trang
  const storageQuotaWarnedRef = useRef(false);

  // Tự động lưu sessions vào localStorage khi có thay đổi (chỉ lưu URL thực, không lưu base64/blob)
  useEffect(() => {
    try {
      const cleaned = sessions.map(s => ({
        ...s,
        messages: s.messages.map(dropInlineImages),
      }));
      // Hết dung lượng: bỏ dần phiên cũ nhất (giữ ít nhất phiên mới nhất) rồi thử lại, báo người dùng 1 lần
      let toSave = cleaned;
      let droppedOldSessions = false;
      for (;;) {
        try {
          localStorage.setItem(sessionsStorageKey(userId), JSON.stringify(toSave));
          break;
        } catch (err) {
          if (toSave.length <= 1) throw err;
          const oldest = toSave.reduce((a, b) =>
            new Date(a.updatedAt || a.createdAt).getTime() <= new Date(b.updatedAt || b.createdAt).getTime() ? a : b
          );
          toSave = toSave.filter(s => s !== oldest);
          droppedOldSessions = true;
        }
      }
      if (droppedOldSessions && !storageQuotaWarnedRef.current) {
        storageQuotaWarnedRef.current = true;
        toast.warning('Bộ nhớ trình duyệt đã đầy: Lavi đã bỏ bớt các cuộc trò chuyện cũ nhất để lưu cuộc mới.');
      }
    } catch (e) {
      console.warn('Failed to save chat sessions to localStorage:', e);
      if (!storageQuotaWarnedRef.current) {
        storageQuotaWarnedRef.current = true;
        toast.error('Không lưu được lịch sử trò chuyện vào trình duyệt (bộ nhớ đầy).');
      }
    }
  }, [sessions, userId]);

  // Cập nhật session hiện tại khi messages hoặc conversationId thay đổi
  useEffect(() => {
    if (messages.length === 0) return;

    const firstUserMsg = messages.find(m => m.role === 'user');
    const title = firstUserMsg ? firstUserMsg.content.slice(0, 48) : 'Cuộc trò chuyện mới';
    const now = new Date().toISOString();

    // Lỗi 12: máy chủ vừa trả mã thật cho hội thoại đang lưu tạm `conv-…` thì đổi sang mã thật,
    // nếu không tải lại trang sẽ thấy hội thoại này hai lần.
    const adoptTempId =
      conversationId && activeSessionId && activeSessionId !== conversationId && TEMP_SESSION_ID.test(activeSessionId)
        ? activeSessionId
        : null;
    if (adoptTempId && conversationId) setActiveSessionId(conversationId);

    setSessions(currentSessions => {
      const prevSessions =
        adoptTempId && conversationId ? adoptConversationId(currentSessions, adoptTempId, conversationId) : currentSessions;
      // Nếu đã có activeSessionId, cập nhật session đó
      const existingIdx = prevSessions.findIndex(
        s => (conversationId && s.id === conversationId) || s.id === activeSessionId
      );

      if (existingIdx >= 0) {
        const updated = [...prevSessions];
        updated[existingIdx] = {
          ...updated[existingIdx],
          messages,
          contextParams,
          harvestAsOf: now,
          activePlanId,
          updatedAt: now,
          title: updated[existingIdx].title || title,
        };
        return updated;
      }

      // Chưa có session: tạo session mới
      const newId = conversationId || `conv-${Date.now()}`;
      if (!activeSessionId) {
        setActiveSessionId(newId);
      }

      const newSession: ChatSession = {
        id: newId,
        title,
        createdAt: now,
        updatedAt: now,
        messages,
        contextParams,
        activePlanId,
      };

      return [newSession, ...prevSessions];
    });
  }, [messages, conversationId, activeSessionId, contextParams, activePlanId]);

  // Tra cứu tên bệnh tiếng Việt khi mở từ Sổ tay / Chẩn đoán (?class_code=...) rồi gắn làm @chip cho lượt đang soạn
  useEffect(() => {
    if (!classCodeParam) return;
    let cancelled = false;
    apiClient
      .get(`/diseases/by-class/${encodeURIComponent(classCodeParam)}`)
      .then(res => {
        if (cancelled) return;
        const viName =
          res.data?.commonNameVi ||
          res.data?.common_name_vi ||
          classCodeParam.replace(/___/g, ' - ').replace(/_/g, ' ');
        const plantName = res.data?.plantName || res.data?.plant_name || null;
        setDiseaseNameVi(viName);
        setPendingAttachments(prev =>
          mergeChatAttachment(prev, attachmentFromDisease(classCodeParam, viName, plantName))
        );
      })
      .catch(err => {
        if (cancelled) return;
        if (err?.response?.status === 404) {
          setDiseaseNameVi(null);
          return;
        }
        const fallbackName = classCodeParam.replace(/___/g, ' - ').replace(/_/g, ' ');
        setDiseaseNameVi(fallbackName);
        setPendingAttachments(prev =>
          mergeChatAttachment(prev, attachmentFromDisease(classCodeParam, fallbackName))
        );
      })
      .finally(() => {
        if (!cancelled) {
          setSearchParams(
            prev => {
              const next = new URLSearchParams(prev);
              next.delete('class_code');
              return next;
            },
            { replace: true }
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [classCodeParam, setSearchParams]);

  // Nhớ địa phương người dùng đã nhập cho lần sau
  useEffect(() => {
    try {
      localStorage.setItem(LOCATION_STORAGE_KEY, contextParams.location || '');
    } catch {
      // ignore
    }
  }, [contextParams.location]);

  // Cuộn riêng khung tin nhắn (scrollIntoView sẽ cuộn cả trang, làm trôi thanh điều hướng)
  useEffect(() => {
    const el = scrollAreaRef.current;
    if (!el || !stickToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
    // Có thẻ kế hoạch thì dừng ở thẻ: cuộn tới đáy là trôi mất nút Áp dụng, chỉ còn thấy gợi ý
    const last = messages[messages.length - 1];
    const card = !isStreaming && last?.plan_proposals?.length ? el.querySelector<HTMLElement>(`[data-plan-card="${CSS.escape(last.id)}"]`) : null;
    if (card) {
      el.scrollTop += card.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
      stickToBottomRef.current = false;
    }
  }, [messages, isStreaming]);

  const handleScroll = () => {
    const el = scrollAreaRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const focusInput = () => {
    // Đợi React vẽ xong rồi mới đặt lại con trỏ vào ô nhập
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  // Hành động: Bắt đầu một đoạn chat mới (New Chat - ChatGPT / Messenger style)
  const handleNewChat = useCallback(() => {
    if (window.innerWidth < 1024) setIsSidebarOpen(false);
    clearMessages();
    setActiveSessionId(null);
    setPendingAttachments([]);
    setDiseaseNameVi(null);
    setMentionState({ open: false, query: '', startIndex: null, selectedIndex: 0 });
    setInputMessage('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.overflowY = 'hidden';
    }
  }, [clearMessages]);

  // TASK-14: Đồng bộ danh sách phiên chat bền vững & Hồ sơ vườn từ Core API cho tài khoản đã đăng nhập
  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;

    fetchServerSessions(30)
      .then(serverList => {
        if (cancelled) return;
        removeFromGuestStorage(serverList.map(s => s.id));
        if (serverList.length === 0) return;
        // Máy chủ là chuẩn; bỏ mục tạm `conv-…` còn sót lại trùng với hội thoại trên máy chủ (lỗi 12)
        setSessions(prev => mergeServerSessions(prev, serverList));
      })
      .catch(err => {
        console.warn('[ChatPage] Không thể nạp danh sách phiên chat từ server (dùng bộ nhớ cục bộ):', err);
      });

    fetchFarmerProfile()
      .then(profile => {
        if (cancelled) return;
        setFarmerProfile(profile);
        if (profile.default_location) {
          setContextParams(prev => (prev.location ? prev : { ...prev, location: profile.default_location || '' }));
        }
      })
      .catch(err => {
        console.warn('[ChatPage] Không thể nạp hồ sơ vườn:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, setContextParams]);

  // Hành động: Chọn xem một cuộc trò chuyện cũ trong Lịch sử
  const handleSelectSession = useCallback(
    async (session: ChatSession) => {
      // Màn hẹp: chọn xong thì đóng danh sách để đọc được hội thoại
      if (window.innerWidth < 1024) setIsSidebarOpen(false);
      if (session.id === activeSessionId) return;
      setActiveSessionId(session.id);
      setPendingAttachments([]);
      setDiseaseNameVi(null);

      if (isAuthenticated && session.fromServer && session.messages.length === 0) {
        try {
          const hydrated = await fetchServerSessionDetail(session.id);
          setSessions(prev => prev.map(s => (s.id === hydrated.id ? { ...hydrated, activePlanId: session.activePlanId ?? null } : s)));
          loadSession(hydrated);
          return;
        } catch (err) {
          console.warn('[ChatPage] Không thể tải nội dung phiên chat từ server:', err);
          toast.error('Không tải được lịch sử tin nhắn của phiên này từ máy chủ.');
        }
      }
      loadSession(ageHarvestDays(session));
    },
    [activeSessionId, isAuthenticated, loadSession]
  );

  // TASK-39 & TASK-72: Chọn kế hoạch hoặc bước cụ thể để gắn @chip vào lượt chat đang soạn
  const handleSelectPlanForChat = useCallback((plan: CarePlan | null) => {
    if (!plan) {
      setPendingAttachments(prev => prev.filter(a => a.kind !== 'plan' && a.kind !== 'step'));
      return;
    }
    setPendingAttachments(prev => mergeChatAttachment(prev, attachmentFromPlan(plan)));
    focusInput();
  }, []);

  const handleSelectStepForChat = useCallback((plan: CarePlan, step: CarePlanStep) => {
    setPendingAttachments(prev => {
      const already = prev.some(a => a.id === `step:${step.id}`);
      if (already) return prev.filter(a => a.id !== `step:${step.id}`);
      return mergeChatAttachment(prev, attachmentFromStep(plan, step));
    });
    setIsMobilePlanSheetOpen(false);
    focusInput();
  }, []);

  const handleAskRepropose = useCallback(
    (planId: string | null, summary: string, errorDetail: string) => {
      if (planId) {
        const plan = carePlans.plans.find(p => p.id === planId);
        if (plan) {
          setPendingAttachments(prev => mergeChatAttachment(prev, attachmentFromPlan(plan)));
        }
      }
      setInputMessage(
        `Đề xuất trước ("${summary}") không áp dụng được vì: ${errorDetail}. Nhờ Lavi kiểm tra kế hoạch hiện tại và đề xuất lại giúp mình nhé.`
      );
      setIsMobilePlanSheetOpen(false);
      focusInput();
    },
    [carePlans.plans]
  );

  // TASK-68 E: "Hỏi Lavi về thuốc này" mở /chat?message=...: điền sẵn câu hỏi vào ô nhập, KHÔNG tự gửi.
  // Đọc xong thì bỏ tham số khỏi URL để tải lại trang không điền lần nữa.
  const prefillMessage = searchParams.get('message');
  useEffect(() => {
    if (prefillMessage === null) return;
    const text = prefillMessage.trim().slice(0, 1000);
    if (text) {
      // UAT2-19: đang nói chuyện dở (trong vòng 6 giờ) thì mở lại đúng cuộc đó, không để khung chat trống
      const recent = [...sessions]
        .filter(s => s.messages.length > 0 && Date.now() - new Date(s.updatedAt).getTime() < RECENT_SESSION_MS)
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];
      if (recent && !activeSessionId) void handleSelectSession(recent);
      setInputMessage(text);
      focusInput();
    }
    setSearchParams(
      prev => {
        const next = new URLSearchParams(prev);
        next.delete('message');
        return next;
      },
      { replace: true }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillMessage]);

  // B3: trang kết quả khám mở /chat?harvest_days=N khi người dùng đã trả lời "bao lâu nữa hái":
  // đưa vào ngữ cảnh để Lavi không hỏi lại, rồi bỏ tham số
  const harvestDaysParam = searchParams.get('harvest_days');
  useEffect(() => {
    if (harvestDaysParam === null) return;
    const days = Number(harvestDaysParam);
    if (/^\d{1,3}$/.test(harvestDaysParam) && days <= 365) {
      setContextParams(prev => ({ ...prev, harvest_days_left: days }));
    }
    setSearchParams(
      prev => {
        const next = new URLSearchParams(prev);
        next.delete('harvest_days');
        return next;
      },
      { replace: true }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [harvestDaysParam]);

  // TASK-70: trang Tài khoản mở /chat?plan=<id>: gắn @chip kế hoạch đó, mở khung kế hoạch, rồi bỏ tham số
  const planParam = searchParams.get('plan');
  useEffect(() => {
    if (planParam === null) return;
    if (planParam) {
      pendingUrlPlanRef.current = planParam;
      // UAT 23/12: trên điện thoại khung kế hoạch mở ra che mất câu trả lời; tên kế hoạch đã hiện sẵn ở ô nhập
      if (window.innerWidth >= 1024) setIsCarePlanPanelOpen(true);
    }
    setSearchParams(
      prev => {
        const next = new URLSearchParams(prev);
        next.delete('plan');
        return next;
      },
      { replace: true }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planParam]);

  useEffect(() => {
    const pid = pendingUrlPlanRef.current;
    if (!pid) return;
    const plan = carePlans.plans.find(p => p.id === pid);
    if (!plan) return;
    pendingUrlPlanRef.current = null;
    setPendingAttachments(prev => mergeChatAttachment(prev, attachmentFromPlan(plan)));
  }, [carePlans.plans]);

  // TASK-71: /chat?conversation=<id>&trace=<id>: mở đúng cuộc trò chuyện và đúng câu trả lời, rồi bỏ tham số
  const linkConversation = searchParams.get('conversation');
  const linkTrace = searchParams.get('trace');
  useEffect(() => {
    if (linkConversation === null || !isAuthenticated) return;
    setSearchParams(
      prev => {
        const next = new URLSearchParams(prev);
        next.delete('conversation');
        next.delete('trace');
        return next;
      },
      { replace: true }
    );
    if (!linkConversation) return;
    stickToBottomRef.current = false;
    setOpenThreadTrace(linkTrace);
    setApprovalsVersion(v => v + 1);
    if (linkConversation === (conversationId || activeSessionId) && messages.length > 0) {
      setFocusTrace(linkTrace);
      return;
    }
    fetchServerSessionDetail(linkConversation)
      .then(opened => {
        setSessions(prev =>
          prev.some(s => s.id === opened.id)
            ? prev.map(s => (s.id === opened.id ? { ...opened, activePlanId: s.activePlanId ?? null } : s))
            : [opened, ...prev]
        );
        setActiveSessionId(opened.id);
        setPendingAttachments([]);
        setDiseaseNameVi(null);
        stickToBottomRef.current = false;
        setFocusTrace(linkTrace);
        loadSession(opened);
      })
      .catch(() => {
        toast.error('Không mở được cuộc trò chuyện này. Có thể bạn đã xóa nó.');
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkConversation, linkTrace, isAuthenticated]);

  useEffect(() => {
    if (!focusTrace) return;
    const area = scrollAreaRef.current;
    const target = area?.querySelector<HTMLElement>(`[data-trace="${CSS.escape(focusTrace)}"]`);
    if (!area || !target) return;
    area.scrollTop += target.getBoundingClientRect().top - area.getBoundingClientRect().top - 12;
    setFocusTrace(null);
    setHighlightTrace(focusTrace);
  }, [focusTrace, messages]);

  useEffect(() => {
    if (!highlightTrace) return;
    const timer = window.setTimeout(() => setHighlightTrace(null), 4000);
    return () => window.clearTimeout(timer);
  }, [highlightTrace]);

  // TASK-39: Kéo thả kế hoạch hoặc từng bước vào khung chat
  const hasCarePlanDrag = (e: React.DragEvent) =>
    Array.from(e.dataTransfer?.types || []).includes(CARE_PLAN_DRAG_MIME);

  const handleChatDragEnter = (e: React.DragEvent) => {
    if (!hasCarePlanDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragOverChat(true);
  };

  const handleChatDragOver = (e: React.DragEvent) => {
    if (!hasCarePlanDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleChatDragLeave = (e: React.DragEvent) => {
    if (!hasCarePlanDrag(e)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOverChat(false);
    }
  };

  const handleChatDrop = (e: React.DragEvent) => {
    if (!hasCarePlanDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragOverChat(false);
    try {
      const raw = e.dataTransfer.getData(CARE_PLAN_DRAG_MIME);
      if (!raw) return;
      const payload = JSON.parse(raw) as CarePlanDragPayload;
      if (!payload?.planId) return;
      const plan = carePlans.plans.find(p => p.id === payload.planId);
      const step = plan && payload.kind === 'step' && payload.stepId
        ? plan.steps.find(s => s.id === payload.stepId)
        : undefined;
      if (plan && step) {
        setPendingAttachments(prev => mergeChatAttachment(prev, attachmentFromStep(plan, step)));
        toast.info(`Đã gắn @${step.title} vào câu hỏi này.`);
      } else if (plan) {
        setPendingAttachments(prev => mergeChatAttachment(prev, attachmentFromPlan(plan)));
        toast.info(`Đã gắn @${plan.title} vào câu hỏi này.`);
      } else {
        setPendingAttachments(prev =>
          mergeChatAttachment(prev, {
            id: payload.stepId ? `step:${payload.stepId}` : `plan:${payload.planId}`,
            kind: payload.kind === 'step' && payload.stepId ? 'step' : 'plan',
            label: payload.kind === 'step' && payload.stepTitle ? payload.stepTitle : payload.planTitle,
            note: payload.kind === 'step' ? payload.planTitle : null,
            plan_id: payload.planId,
            step_id: payload.stepId || null,
          })
        );
      }
      focusInput();
    } catch {
      // ignore invalid drag payload
    }
  };

  // Hành động: Xóa một phiên trò chuyện
  const handleDeleteSession = useCallback(
    (e: React.MouseEvent, sessionId: string) => {
      e.stopPropagation();
      setSessions(prev => prev.filter(s => s.id !== sessionId));
      if (activeSessionId === sessionId) {
        handleNewChat();
      }
      if (isAuthenticated) {
        deleteServerSession(sessionId).catch(err => {
          // 404: phiên chưa từng được lưu trên máy chủ
          if (err?.response?.status === 404) return;
          console.warn('[ChatPage] Xóa phiên chat trên server thất bại:', err);
          toast.error('Chưa xóa được cuộc trò chuyện trên máy chủ, hãy thử lại.');
        });
      }
    },
    [activeSessionId, handleNewChat, isAuthenticated]
  );

  // Hành động: Lưu hồ sơ vườn dài hạn (TASK-14 Farmer LTM Profile)
  const handleSaveFarmerProfile = useCallback(async () => {
    if (!isAuthenticated || isSavingProfile) return;
    setIsSavingProfile(true);
    try {
      const saved = await updateFarmerProfile({
        default_location: contextParams.location.trim() || null,
        primary_crops: farmerProfile.primary_crops,
        is_vietgap: farmerProfile.is_vietgap,
        is_organic: farmerProfile.is_organic,
        farm_notes: farmerProfile.farm_notes,
      });
      setFarmerProfile(saved);
      toast.success('Đã lưu hồ sơ vườn để Lavi tự động nhớ cho các phiên tư vấn sau.');
    } catch {
      toast.error('Không lưu được hồ sơ vườn lúc này. Vui lòng thử lại.');
    } finally {
      setIsSavingProfile(false);
    }
  }, [contextParams.location, farmerProfile, isAuthenticated, isSavingProfile]);

  // Đưa cài đặt vườn về như lúc chưa điền. Lưu máy chủ xong mới xóa trên màn hình, để lỗi mạng không làm hai bên lệch nhau.
  const handleResetFarmerProfile = useCallback(async () => {
    if (isSavingProfile) return false;
    setIsSavingProfile(true);
    try {
      const empty = { default_location: null, primary_crops: [], is_vietgap: false, is_organic: false, farm_notes: null };
      if (isAuthenticated) {
        const saved = await updateFarmerProfile(empty);
        setFarmerProfile(saved);
      }
      setContextParams(prev => ({ ...prev, location: '', harvest_days_left: null }));
      toast.success('Đã đặt lại hồ sơ vườn. Kế hoạch và các cuộc trò chuyện vẫn còn nguyên.');
      return true;
    } catch {
      toast.error('Chưa đặt lại được hồ sơ vườn. Bạn thử lại nhé.');
      return false;
    } finally {
      setIsSavingProfile(false);
    }
  }, [isAuthenticated, isSavingProfile, setContextParams]);

  // Người dùng bấm "lần sau cũng vậy" dưới thẻ kế hoạch: chỉ đổi đúng mục này, lấy hồ sơ đã lưu làm gốc
  // để không lưu kèm những ô họ đang sửa dở trong khung Vườn.
  const handleSaveMedicineHabit = useCallback(async (bioFirst: boolean) => {
    try {
      const stored = await fetchFarmerProfile();
      const saved = await updateFarmerProfile({
        default_location: stored.default_location,
        primary_crops: stored.primary_crops,
        is_vietgap: stored.is_vietgap,
        is_organic: bioFirst,
        farm_notes: stored.farm_notes,
      });
      setFarmerProfile(prev => ({ ...prev, is_organic: saved.is_organic }));
      return true;
    } catch {
      toast.error('Chưa lưu được lựa chọn này, bạn thử lại nhé.');
      return false;
    }
  }, []);

  // TASK-36: Nạp trạng thái các phiếu xin Kỹ sư xác nhận phác đồ cho phiên hiện tại
  useEffect(() => {
    const convKey = conversationId || activeSessionId;
    if (!isAuthenticated || !convKey) {
      setPlanApprovals([]);
      return;
    }
    let cancelled = false;
    fetchMyPlanApprovals(convKey)
      .then(items => {
        if (!cancelled) setPlanApprovals(items);
      })
      .catch(() => {
        // Không làm gián đoạn khung chat nếu endpoint tạm lỗi
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, conversationId, activeSessionId, approvalsVersion]);

  // Quay lại tab hoặc đang chờ trả lời thì tải lại trạng thái, không phải tải lại trang
  const hasPendingApproval = planApprovals.some(a => a.status === 'PENDING' || a.thread?.status === 'DISCUSSING');
  useEffect(() => {
    if (!isAuthenticated) return;
    const reload = () => setApprovalsVersion(v => v + 1);
    window.addEventListener('focus', reload);
    window.addEventListener(THREADS_CHANGED_EVENT, reload);
    const timer = hasPendingApproval
      ? window.setInterval(() => {
          if (document.visibilityState === 'visible') reload();
        }, 60_000)
      : undefined;
    return () => {
      window.removeEventListener('focus', reload);
      window.removeEventListener(THREADS_CHANGED_EVENT, reload);
      window.clearInterval(timer);
    };
  }, [isAuthenticated, hasPendingApproval]);

  const handleRequestPlanApproval = useCallback(
    (assistantMsg: ChatMessage) => {
      if (!isAuthenticated) {
        toast.error('Bạn cần đăng nhập để hỏi chuyên gia.');
        return;
      }
      const realConvId =
        assistantMsg.conversation_id ||
        conversationId ||
        (activeSessionId && !/^conv-\d{13}$/.test(activeSessionId) ? activeSessionId : null);
      const traceId = assistantMsg.trace_id?.trim();

      if (!realConvId || !traceId) {
        toast.error('Phiên trò chuyện chưa được đồng bộ mã xác thực. Vui lòng thử lại sau vài giây.');
        return;
      }

      setExpertTarget({ conversationId: realConvId, traceId });
    },
    [activeSessionId, conversationId, isAuthenticated]
  );

  // Hành động: Xóa toàn bộ lịch sử trò chuyện (tài khoản đã đăng nhập: xóa cả trên máy chủ)
  const handleClearAllSessions = useCallback(async () => {
    if (!window.confirm('Bạn có chắc muốn xóa toàn bộ lịch sử các cuộc trò chuyện?')) return;
    setSessions([]);
    handleNewChat();
    if (!isAuthenticated) return;
    try {
      // Máy chủ trả tối đa 100 phiên mỗi lần: lặp đến khi hết
      for (let batch = 0; batch < 20; batch += 1) {
        const remaining = await fetchServerSessions(100);
        if (remaining.length === 0) return;
        for (const session of remaining) {
          await deleteServerSession(session.id);
        }
      }
    } catch (err) {
      console.warn('[ChatPage] Xóa lịch sử trên server thất bại:', err);
      toast.error('Chưa xóa hết lịch sử trên máy chủ, hãy thử lại.');
    }
  }, [handleNewChat, isAuthenticated]);

  const handleRemoveAttachment = useCallback((id: string) => {
    setPendingAttachments(prev => prev.filter(a => a.id !== id));
    if (id.startsWith('disease:')) {
      setDiseaseNameVi(null);
    }
  }, []);

  const mentionOptions = useMemo(
    () =>
      mentionState.open
        ? filterMentionOptions(carePlans.plans, carePlans.diseases, mentionState.query)
        : [],
    [mentionState.open, mentionState.query, carePlans.plans, carePlans.diseases]
  );

  const handleSelectMention = useCallback(
    (attachment: ChatContextAttachment) => {
      setPendingAttachments(prev => mergeChatAttachment(prev, attachment));
      if (attachment.kind === 'disease') {
        setDiseaseNameVi(attachment.label);
      }
      if (mentionState.startIndex !== null) {
        const before = inputMessage.slice(0, mentionState.startIndex);
        const tailStart = mentionState.startIndex + 1 + mentionState.query.length;
        const after = inputMessage.slice(tailStart).replace(/^\s+/, '');
        const nextVal = before && after ? `${before}${after}` : `${before}${after}`;
        setInputMessage(nextVal);
      }
      setMentionState({ open: false, query: '', startIndex: null, selectedIndex: 0 });
      focusInput();
    },
    [inputMessage, mentionState.query, mentionState.startIndex]
  );

  // Nhận diện giọng nói (Speech-to-Text qua Web Speech API & getUserMedia Permission)
  const [isListening, setIsListening] = useState(false);
  const [isRequestingPermission, setIsRequestingPermission] = useState(false);
  const recognitionRef = useRef<any>(null);

  // Đính kèm ảnh lá cây / cây trồng & Modal cắt ảnh LeafCropper
  const [attachedImage, setAttachedImage] = useState<{ file: File; previewUrl: string } | null>(null);
  // Cây trong ảnh đính kèm; '' = chưa chọn (câu gõ có nêu cây thì tự lấy)
  const [imagePlant, setImagePlant] = useState('');
  const [plantMissing, setPlantMissing] = useState(false);
  const [unsupportedOpen, setUnsupportedOpen] = useState(false);
  const [cropSourceFile, setCropSourceFile] = useState<File | null>(null);
  const [isCropping, setIsCropping] = useState(false);
  const [isAnalyzingImage, setIsAnalyzingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (attachedImage?.previewUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(attachedImage.previewUrl);
      }
    };
  }, [attachedImage]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.abort();
      }
    };
  }, []);

  const handleToggleListening = async () => {
    // 1. Nếu đang nghe -> Bấm lại để dừng nghe
    if (isListening) {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
      setIsListening(false);
      return;
    }

    // 2. Kiểm tra hỗ trợ Web Speech Recognition của trình duyệt
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      toast.error('Trình duyệt của bạn chưa hỗ trợ nhận diện giọng nói (vui lòng dùng Google Chrome hoặc Microsoft Edge).');
      return;
    }

    // 3. Kích hoạt quyền Microphone
    try {
      setIsRequestingPermission(true);
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
      }
    } catch (err: any) {
      console.warn('Microphone permission not granted or blocked:', err);
      setIsRequestingPermission(false);
      setIsListening(false);
      toast.error(MIC_BLOCKED_MESSAGE, {
        duration: 7000,
      });
      return;
    } finally {
      setIsRequestingPermission(false);
    }

    // 4. Khởi chạy nhận diện giọng nói
    try {
      const recognition = new SpeechRecognition();
      recognition.lang = 'vi-VN';
      recognition.continuous = false;
      recognition.interimResults = true;

      recognition.onstart = () => {
        setIsListening(true);
        toast.info('Lavi đang lắng nghe bạn nói...');
      };

      recognition.onresult = (event: any) => {
        const transcript = Array.from(event.results)
          .map((result: any) => result[0].transcript)
          .join('');
        setInputMessage(transcript);
        if (textareaRef.current) {
          textareaRef.current.style.height = 'auto';
          const nextH = Math.min(textareaRef.current.scrollHeight, 160);
          textareaRef.current.style.height = `${nextH}px`;
          textareaRef.current.style.overflowY = textareaRef.current.scrollHeight > 160 ? 'auto' : 'hidden';
        }
      };

      recognition.onerror = (event: any) => {
        console.error('Speech recognition error:', event.error);
        if (event.error === 'not-allowed') {
          toast.error(MIC_BLOCKED_MESSAGE, {
            duration: 7000,
          });
        } else if (event.error !== 'no-speech') {
          toast.error('Lavi chưa nghe rõ. Bạn bấm micro nói lại, hoặc gõ chữ cũng được nhé.');
        }
        setIsListening(false);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err: any) {
      console.error('Failed to start speech recognition:', err);
      toast.error('Không thể kích hoạt microphone: ' + (err.message || ''));
      setIsListening(false);
    }
  };

  const handleImageFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      toast.error('Vui lòng chọn tệp định dạng hình ảnh (JPG, PNG, WEBP).');
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      toast.error('Dung lượng ảnh tối đa là 10MB.');
      return;
    }

    setCropSourceFile(file);
    setIsCropping(true);
    e.target.value = '';
  };

  const handleCropConfirm = (cropped: File) => {
    if (attachedImage?.previewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(attachedImage.previewUrl);
    }
    const previewUrl = URL.createObjectURL(cropped);
    // Cắt lại cùng ảnh thì giữ cây đã chọn, ảnh mới thì hỏi lại
    if (cropSourceFile !== attachedImage?.file) setImagePlant('');
    setPlantMissing(false);
    setAttachedImage({
      file: cropped,
      previewUrl,
    });
    setIsCropping(false);
    setCropSourceFile(null);
    focusInput();
  };

  const handleRemoveImage = () => {
    if (attachedImage?.previewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(attachedImage.previewUrl);
    }
    setAttachedImage(null);
    setImagePlant('');
    setPlantMissing(false);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          if (file.size > 10 * 1024 * 1024) {
            toast.error('Dung lượng ảnh tối đa là 10MB.');
            return;
          }
          setCropSourceFile(file);
          setIsCropping(true);
          return;
        }
      }
    }
  };

  const handleSend = async () => {
    if ((!inputMessage.trim() && !attachedImage) || isStreaming || isAnalyzingImage) return;
    stickToBottomRef.current = true;

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
    }

    // TRƯỜNG HỢP CÓ ẢNH ĐÍNH KÈM: GỌI /diagnose TRƯỚC RỒI MỚI CHAT (TASK-25 mục 5.3)
    if (attachedImage) {
      const typedText = inputMessage.trim();
      const chosenPlant = imagePlant || plantKeyFromText(typedText);
      if (!chosenPlant) {
        setPlantMissing(true);
        document.getElementById('chat-plant-picker')?.focus();
        return;
      }
      if (chosenPlant === OTHER_PLANT) {
        setUnsupportedOpen(true);
        return;
      }
      setIsAnalyzingImage(true);
      const currentAttached = attachedImage;

      try {
        const processedFile = await prepareImageForUpload(currentAttached.file);
        const formData = new FormData();
        formData.append('image', processedFile);
        // notes là ghi chú của người dùng cho ca chẩn đoán (≤ 1000 ký tự)
        const notes = [typedText, contextParams.location ? `Khu vực: ${contextParams.location}` : '']
          .filter(Boolean)
          .join(' | ')
          .slice(0, 1000);
        if (notes) {
          formData.append('notes', notes);
        }
        const plantKey = plantParam(chosenPlant);
        if (plantKey) {
          formData.append('plant', plantKey);
        }

        const diagRes = await apiClient.post<DiagnoseResponse>('/diagnose', formData, {
          timeout: 90000,
        });

        const diagData = diagRes.data;
        const resultStatus = getResultStatus(
          diagData.is_ood,
          diagData.is_uncertain,
          diagData.result?.confusion_group
        );
        // Chỉ hiển thị ảnh gốc đã lưu MinIO. Không dùng ảnh heatmap thay ảnh người dùng,
        // không dùng blob: tạm (bị thu hồi ngay khi gỡ ảnh khỏi ô soạn tin).
        const storedImageUrl = diagData.visual_evidence?.original_image_url || undefined;
        const warningText = diagData.warning || diagData.result?.warning || null;

        // Ảnh không phải lá cây (is_ood) hoặc không có kết quả: KHÔNG gọi agent
        if (diagData.is_ood || !diagData.result) {
          const nowStr = new Date().toISOString();
          const userMsg: ChatMessage = {
            id: `user-${Date.now()}`,
            role: 'user',
            content: typedText || 'Nhờ Lavi xem giúp hình ảnh này.',
            timestamp: nowStr,
            image_url: storedImageUrl,
            image_status: storedImageUrl ? 'done' : 'not_stored',
          };
          const assistantMsg: ChatMessage = {
            id: `asst-${Date.now() + 1}`,
            role: 'assistant',
            content: diagData.is_ood
              ? `⚠️ Ảnh này không giống lá cây Lavi nhận ra được.\n\nBạn vui lòng chụp lại cận cảnh một phiến lá bị bệnh (cách 15–20cm, đủ ánh sáng, lá chiếm phần lớn khung hình) nhé!`
              : '⚠️ Lavi chưa nhận diện được bệnh từ ảnh này. Bạn vui lòng chụp lại rõ nét hơn nhé!',
            timestamp: nowStr,
            receivedFinal: true,
            image_diagnosis: {
              status: 'ood',
              disease_name: 'Không xác định',
              plant_name: 'Không rõ',
              class_code: 'OOD',
              confidence: 0,
              warning: diagData.is_ood ? null : warningText,
            },
          };
          setMessages(prev => [...prev, userMsg, assistantMsg]);
          setAttachedImage(null);
          setImagePlant('');
          setInputMessage('');
          setIsAnalyzingImage(false);
          focusInput();
          return;
        }

        const result = diagData.result;
        const imageContext: ImageContext = {
          class_code: result.class_code,
          disease_name: result.disease_name,
          plant_name: result.plant_name,
          confidence: result.confidence,
          is_uncertain: Boolean(diagData.is_uncertain),
          confusion_group: result.confusion_group,
          top3: (result.top3 || []).slice(0, 3).map(t => ({
            class_code: t.class_code,
            disease_name: t.disease_name,
            confidence: t.confidence,
          })),
          auto_plant_name: diagData.auto_plant_name ?? null,
          diagnosis_id: diagData.diagnosis_id ?? null,
        };

        const gradcamUrl = diagData.visual_evidence?.gradcam_image_url || null;
        // Khách: máy chủ không lưu ảnh nên dùng chính ảnh vừa gửi để so sánh, chỉ giữ trong phiên trang
        const originalUrl = gradcamUrl
          ? storedImageUrl || (await fileToDataUrl(processedFile).catch(() => null))
          : null;

        const imageDiagnosis: ImageDiagnosisInfo = {
          status: resultStatus,
          disease_name: result.disease_name,
          plant_name: result.plant_name,
          class_code: result.class_code,
          confidence: result.confidence,
          warning: warningText,
          diagnosis_id: diagData.diagnosis_id,
          original_image_url: originalUrl,
          gradcam_image_url: gradcamUrl,
        };

        // TASK-25 A0: câu mặc định trung tính, không khẳng định bệnh thay cho kết quả nhận diện
        const textToSend =
          typedText || 'Mình vừa gửi ảnh lá cây, Lavi tư vấn giúp mình theo kết quả nhận diện nhé.';

        const turnAttachments = [...pendingAttachments];
        const turnPlanId = activePlan?.id || planAtt?.plan_id || null;
        const turnStepId = activeStep?.id || planAtt?.step_id || null;

        setAttachedImage(null);
        setImagePlant('');
        setInputMessage('');
        setPendingAttachments([]);
        setDiseaseNameVi(null);
        setMentionState({ open: false, query: '', startIndex: null, selectedIndex: 0 });
        setIsAnalyzingImage(false);
        sendMessage(
          textToSend,
          {
            // Gắn kèm một bệnh thì Lavi so bệnh đó với kết quả ảnh (ảnh vẫn là kết luận chính)
            current_disease_code: diseaseAtt?.disease_code || result.class_code,
            ...(activePlan && !activePlan.harvest_date ? { harvest_days_left: null } : {}),
          },
          storedImageUrl,
          imageContext,
          imageDiagnosis,
          turnPlanId,
          turnStepId,
          turnAttachments
        );
      } catch (err: any) {
        console.error('Lỗi khi chẩn đoán ảnh trước khi chat:', err);
        const status: number | undefined = err?.response?.status;
        const detail: string | undefined = err?.response?.data?.detail || err?.response?.data?.message;
        let msg: string;
        if (status === 400 || status === 422) {
          msg = detail || 'Ảnh không hợp lệ. Vui lòng chọn ảnh JPG, PNG hoặc WEBP dưới 10MB.';
        } else if (status === 429) {
          msg = 'Bạn đã gửi quá nhiều ảnh, vui lòng thử lại sau ít phút.';
        } else if (status === 401) {
          msg = detail || 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
        } else {
          msg = 'Chưa phân tích được ảnh (dịch vụ nhận diện đang bận). Vui lòng thử lại.';
        }
        // Không gọi agent; giữ nguyên ảnh và chữ đã gõ để người dùng gửi lại
        toast.error(msg);
        setIsAnalyzingImage(false);
      }
    } else {
      // TRƯỜNG HỢP CHAT TEXT BÌNH THƯỜNG
      const textToSend = inputMessage.trim();
      const turnAttachments = [...pendingAttachments];
      const turnPlanId = activePlan?.id || planAtt?.plan_id || null;
      const turnStepId = activeStep?.id || planAtt?.step_id || null;
      const turnDiseaseCode = diseaseAtt?.disease_code || null;
      const turnOverride = {
        current_disease_code: turnDiseaseCode,
        ...(activePlan && !activePlan.harvest_date ? { harvest_days_left: null } : {}),
      };
      sendMessage(
        textToSend,
        turnOverride,
        undefined,
        undefined,
        undefined,
        turnPlanId,
        turnStepId,
        turnAttachments
      );
      setInputMessage('');
      setPendingAttachments([]);
      setDiseaseNameVi(null);
      setMentionState({ open: false, query: '', startIndex: null, selectedIndex: 0 });
    }

    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.overflowY = 'hidden';
    }
    focusInput();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionState.open) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionState(prev => ({
          ...prev,
          selectedIndex: mentionOptions.length > 0 ? (prev.selectedIndex + 1) % mentionOptions.length : 0,
        }));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionState(prev => ({
          ...prev,
          selectedIndex:
            mentionOptions.length > 0
              ? (prev.selectedIndex - 1 + mentionOptions.length) % mentionOptions.length
              : 0,
        }));
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionState({ open: false, query: '', startIndex: null, selectedIndex: 0 });
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && mentionOptions.length > 0) {
        e.preventDefault();
        const chosen = mentionOptions[mentionState.selectedIndex] || mentionOptions[0];
        if (chosen) handleSelectMention(chosen.attachment);
        return;
      }
    }

    if (e.key === 'Backspace' && inputMessage === '' && pendingAttachments.length > 0) {
      e.preventDefault();
      const last = pendingAttachments[pendingAttachments.length - 1];
      handleRemoveAttachment(last.id);
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleQuickQuestion = (question: string) => {
    if (isStreaming || isAnalyzingImage) return;
    stickToBottomRef.current = true;
    const turnAttachments = [...pendingAttachments];
    const turnPlanId = activePlan?.id || planAtt?.plan_id || null;
    const turnStepId = activeStep?.id || planAtt?.step_id || null;
    const turnDiseaseCode = diseaseAtt?.disease_code || null;
    const turnOverride = {
      current_disease_code: turnDiseaseCode,
      ...(activePlan && !activePlan.harvest_date ? { harvest_days_left: null } : {}),
    };
    sendMessage(
      question,
      turnOverride,
      undefined,
      undefined,
      undefined,
      turnPlanId,
      turnStepId,
      turnAttachments
    );
    setPendingAttachments([]);
    setDiseaseNameVi(null);
    focusInput();
  };

  // Câu hỏi gợi ý không gắn địa danh hay tên thuốc cụ thể; câu thời tiết chỉ hiện khi người dùng đã nhập địa phương
  const location = (contextParams.location || '').trim();
  const weatherQuestion = location
    ? `Hôm nay ở ${location} có mưa không, tôi phun thuốc được không?`
    : 'Làm sao để thuốc không bị mưa rửa trôi sau khi phun?';
  const activeDiseaseLabel = diseaseAtt?.label || diseaseNameVi;
  // UAT2-23: tên bệnh thường đã có chữ "Bệnh" ở đầu, bỏ đi để không thành "Bệnh Bệnh gỉ sắt ngô"
  const diseaseTopic = activeDiseaseLabel ? activeDiseaseLabel.replace(/^bệnh\s+/i, '') : '';
  const quickQuestions = activeDiseaseLabel
    ? [
      `Bệnh ${diseaseTopic} do nấm hay vi khuẩn gây ra, lây lan thế nào?`,
      (contextParams.harvest_days_left ?? 0) >= 30
        ? `Bệnh ${diseaseTopic} thì cần làm gì trước, làm gì sau?`
        : `Xử lý bệnh ${diseaseTopic} thế nào khi còn ít ngày nữa là thu hoạch?`,
      `Có chế phẩm sinh học nào dùng được cho bệnh ${diseaseTopic} không?`,
      weatherQuestion,
    ]
    : [
      'Lá cà chua có đốm nâu, viền vàng là bị bệnh gì?',
      'Phân biệt bệnh sương mai và bệnh đốm vòng trên cà chua thế nào?',
      'Trước khi thu hoạch bao lâu thì phải ngưng phun thuốc?',
      weatherQuestion,
    ];

  const gardenSummary =
    contextParams.location.trim() ||
    (farmerProfile.is_vietgap ? 'VietGAP' : farmerProfile.is_organic ? 'Hữu cơ' : null);

  return (
    <div
      className="relative flex h-full w-full overflow-hidden bg-background"
      style={{
        fontFamily: CHAT_FONTS[chatDisplay.font].css,
        ['--chat-text' as string]: CHAT_TEXT_SIZES[chatDisplay.size].css,
      }}
    >
      {/* ========================================================================= */}
      {/* 1. SIDEBAR TRÁI: LỊCH SỬ CHAT & NÚT TẠO ĐOẠN CHAT MỚI (CHATGPT STYLE) */}
      {/* ========================================================================= */}
      {/* Màn hẹp (< lg): danh sách phủ lên khung chat thay vì đẩy, chạm ra ngoài để đóng (TASK-68 H) */}
      {isSidebarOpen && (
        <div
          className="absolute inset-0 z-20 bg-black/30 lg:hidden"
          aria-hidden="true"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}
      <aside
        className={cn(
          'h-full flex flex-col shrink-0 lg:shrink z-30 max-lg:absolute max-lg:inset-y-0 max-lg:left-0 max-lg:bg-card max-lg:shadow-xl lg:bg-card/60 lg:backdrop-blur-xs',
          isSidebarOpen
            ? 'w-72 max-w-[85vw] border-r border-border lg:w-(--history-width) lg:max-w-none lg:min-w-[180px] lg:border-r-0'
            : 'w-0 -translate-x-full overflow-hidden'
        )}
        style={{ ['--history-width' as string]: `${historyPanel.width}px` }}
      >
        {/* Header Sidebar: Nút New Chat + Ẩn Sidebar */}
        <div className="p-3 border-b border-border/70 flex items-center gap-2">
          <Button
            onClick={handleNewChat}
            className="flex-1 min-w-0 justify-start gap-2 h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-xl shadow-xs transition-colors"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span className="text-xs sm:text-sm font-semibold truncate">Đoạn chat mới</span>
          </Button>

          <Button
            variant="ghost"
            size="icon"
            onClick={() => setIsSidebarOpen(false)}
            className="h-10 w-10 text-muted-foreground hover:text-foreground shrink-0 rounded-xl"
            title="Đóng thanh lịch sử"
          >
            <PanelLeftClose className="w-4 h-4" />
          </Button>
        </div>

        {/* Danh sách các phiên trò chuyện */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          <div className="px-2.5 py-1.5 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider flex items-center justify-between">
            <span>Lịch sử trò chuyện</span>
            {sessions.length > 0 && (
              <span className="text-[10px] lowercase text-muted-foreground/80">
                {sessions.length} hội thoại
              </span>
            )}
          </div>

          {sessions.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-muted-foreground space-y-2">
              <MessageSquare className="w-8 h-8 mx-auto opacity-30 text-emerald-600" />
              <p>Chưa có cuộc trò chuyện nào.</p>
              <p className="text-[11px] text-muted-foreground/80">
                Gửi câu hỏi để bắt đầu phiên tư vấn cùng Lavi nhé!
              </p>
            </div>
          ) : (
            sessions.map(s => {
              const isActive = s.id === activeSessionId;
              const dateObj = new Date(s.updatedAt);
              const timeFormatted = dateObj.toLocaleTimeString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
              });
              const dateFormatted = dateObj.toLocaleDateString('vi-VN', {
                day: '2-digit',
                month: '2-digit',
              });

              return (
                <div
                  key={s.id}
                  onClick={() => handleSelectSession(s)}
                  className={cn(
                    'group relative flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl cursor-pointer text-xs transition-all border',
                    isActive
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100 font-medium border-emerald-300/80 dark:border-emerald-800 shadow-2xs'
                      : 'hover:bg-muted/70 text-foreground/80 border-transparent'
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <MessageSquare
                      className={cn(
                        'w-4 h-4 shrink-0',
                        isActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate leading-tight text-xs">{s.title || 'Cuộc trò chuyện'}</p>
                      <span className="text-[10px] text-muted-foreground/70 mt-0.5 block">
                        {dateFormatted} lúc {timeFormatted} ·{' '}
                        {s.messages.length > 0 ? s.messages.length : (s.turnCount || 0) * 2} tin
                      </span>
                    </div>
                  </div>

                  {/* Nút xóa session */}
                  <button
                    type="button"
                    onClick={e => handleDeleteSession(e, s.id)}
                    className="opacity-0 group-hover:opacity-100 hover:text-destructive p-1 rounded-md transition-opacity text-muted-foreground"
                    title="Xóa đoạn chat này"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Sidebar: Xóa tất cả */}
        {sessions.length > 0 && (
          <div className="p-2.5 border-t border-border/70">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleClearAllSessions}
              className="w-full justify-center text-xs text-muted-foreground hover:text-destructive h-8 gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Xóa toàn bộ lịch sử</span>
            </Button>
          </div>
        )}
      </aside>
      {isSidebarOpen && (
        <PanelResizer
          label="Chỉnh độ rộng khung lịch sử"
          side="left"
          panel={historyPanel}
          onCollapse={() => setIsSidebarOpen(false)}
        />
      )}

      {/* ========================================================================= */}
      {/* 2. KHU VỰC CHAT CHÍNH (FULL SCREEN CONTAINER) */}
      {/* ========================================================================= */}
      <section
        onDragEnter={handleChatDragEnter}
        onDragOver={handleChatDragOver}
        onDragLeave={handleChatDragLeave}
        onDrop={handleChatDrop}
        className="flex-1 flex flex-col h-full min-w-0 lg:min-w-[360px] bg-background relative @container"
      >
        {/* Vùng thả trực quan khi đang kéo kế hoạch / bước vào khung chat (TASK-39) */}
        {isDragOverChat && (
          <div className="pointer-events-none absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-primary bg-primary/10 backdrop-blur-[1px] flex flex-col items-center justify-center gap-2 text-center p-6 animate-in fade-in duration-150">
            <div className="w-12 h-12 rounded-2xl bg-primary/15 text-primary flex items-center justify-center">
              <CalendarCheck2 className="w-6 h-6" />
            </div>
            <p className="text-sm font-bold text-foreground">
              Thả vào đây để hỏi Lavi về kế hoạch / bước này
            </p>
            <p className="text-xs text-muted-foreground">
              Lavi sẽ tự đọc đúng lịch trình, ngày thu hoạch và hạn cuối phun thuốc an toàn.
            </p>
          </div>
        )}
        {/* Thanh Tiêu đề Trên cùng của Khung Chat */}
        <header className="border-b border-border bg-card/80 backdrop-blur-md px-3 py-1.5 flex items-center justify-between gap-2 shrink-0 z-20">
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            {/* Nút bật/tắt Sidebar lịch sử */}
            {!isSidebarOpen && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsSidebarOpen(true)}
                className="h-9 w-9 text-muted-foreground hover:text-foreground shrink-0 rounded-xl"
                title="Mở lịch sử trò chuyện"
              >
                <PanelLeft className="w-5 h-5 text-emerald-700" />
              </Button>
            )}
            {/* Sidebar đã có nút tạo chat mới; chỉ hiện nút gọn khi sidebar đang thu gọn */}
            {!isSidebarOpen && (
              <Button
                variant="ghost"
                size="icon"
                onClick={handleNewChat}
                className="h-9 w-9 text-muted-foreground hover:text-foreground shrink-0 rounded-xl"
                title="Tạo cuộc trò chuyện mới"
                aria-label="Tạo cuộc trò chuyện mới"
              >
                <Plus className="w-5 h-5 text-emerald-700" />
              </Button>
            )}

            <div className="relative shrink-0">
              <img
                src={laviAvatarImg}
                alt="Lavi"
                className="w-7 h-7 rounded-full bg-emerald-50 border border-emerald-200 dark:border-emerald-800 object-contain p-0.5 shadow-2xs"
              />
              <span
                role="status"
                title={LAVI_STATUS_TEXT[laviStatus]}
                aria-label={LAVI_STATUS_TEXT[laviStatus]}
                className={cn('absolute bottom-0 right-0 w-2 h-2 border border-card rounded-full', LAVI_STATUS_DOT[laviStatus])}
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h1 className="text-sm font-bold text-foreground truncate">
                  {/* Điện thoại hẹp: chỉ "Lavi", tránh tên cụt "Trợ lý Câ…" dính vào nút cỡ chữ */}
                  <span className="@max-[480px]:hidden">Trợ lý Cây trồng </span>Lavi
                </h1>
                <Badge className="@max-[560px]:hidden bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border-none text-[10px] px-1.5 py-0">
                  AI Khuyến nông
                </Badge>
                {laviStatus === 'offline' && (
                  <span className="text-[11px] font-medium text-destructive">Lavi đang tạm nghỉ</span>
                )}
              </div>
              <div
                role="navigation"
                aria-label="Chuyển đổi trợ lý"
                className="mt-1 inline-flex items-center rounded-lg border border-border bg-muted/60 p-0.5 text-[11px] whitespace-nowrap"
              >
                <span className="rounded-md bg-card px-1.5 sm:px-2 py-0.5 font-semibold text-foreground shadow-2xs whitespace-nowrap">
                  <span className="sm:hidden">Lavi</span>
                  <span className="hidden sm:inline">Lavi (AI)</span>
                </span>
                <Link
                  to="/consultations"
                  className="rounded-md px-1.5 sm:px-2 py-0.5 font-medium text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap"
                >
                  <span className="sm:hidden">Chuyên gia</span>
                  <span className="hidden sm:inline">Chuyên gia (người thật)</span>
                </Link>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ChatDisplaySettings
              value={chatDisplay}
              onChange={next => {
                setChatDisplay(next);
                saveChatDisplay(next);
              }}
            />
            {/* Nút bật/tắt Kế hoạch chăm vườn: desktop (lg+) mở khung phải, màn hình nhỏ mở bottom sheet */}
            <Button
              variant={isCarePlanPanelOpen ? 'secondary' : 'outline'}
              size="sm"
              onClick={() => setIsCarePlanPanelOpen(prev => !prev)}
              aria-label={isCarePlanPanelOpen ? 'Ẩn khung Vườn & Kế hoạch' : 'Mở khung Vườn & Kế hoạch'}
              className="hidden lg:inline-flex text-xs h-8 gap-1.5 border-border"
            >
              {isCarePlanPanelOpen ? (
                <PanelRightClose className="w-3.5 h-3.5 text-primary" />
              ) : (
                <PanelRight className="w-3.5 h-3.5 text-primary" />
              )}
              <span className="@max-[560px]:hidden">Vườn & Kế hoạch</span>
              {isAuthenticated && carePlans.plans.length > 0 && (
                <Badge variant="secondary" className="text-[10px] px-1 py-0 h-4">
                  {carePlans.plans.length}
                </Badge>
              )}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsMobilePlanSheetOpen(true)}
              aria-label="Mở khung Vườn & Kế hoạch"
              className="relative lg:hidden text-xs h-8 gap-1.5 border-border bg-card hover:bg-muted text-foreground"
            >
              <CalendarCheck2 className="w-3.5 h-3.5 text-primary" />
              <span className="hidden sm:inline">Vườn & Kế hoạch</span>
              {isAuthenticated && carePlans.plans.length > 0 && (
                <Badge variant="secondary" className="text-[10px] px-1 py-0 h-4 max-sm:absolute max-sm:-top-1.5 max-sm:-right-1.5">
                  {carePlans.plans.length}
                </Badge>
              )}
            </Button>

          </div>
        </header>

        {/* Khu vực Tin nhắn (Cuộn tự do, căn giữa tối ưu tầm nhìn như ChatGPT / Messenger) */}
        <div
          ref={scrollAreaRef}
          onScroll={handleScroll}
          className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 py-4"
        >
          <div className="max-w-3xl sm:max-w-4xl mx-auto w-full space-y-6">
            {messages.length === 0 ? (
              <div className="py-2 sm:py-6 flex flex-col items-center justify-center text-center space-y-4">
                <img
                  src={lavi3dImg}
                  alt=""
                  className="w-24 sm:w-28 drop-shadow-md motion-safe:animate-[lavi-float_5s_ease-in-out_infinite]"
                />

                <div className="max-w-md space-y-2">
                  <h2 className="text-xl sm:text-2xl font-bold text-foreground">
                    Chào bạn, mình là Lavi!
                  </h2>
                  <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                    Hỏi mình về bệnh cây, cách phòng trừ, liều lượng thuốc hoặc kiểm tra thời tiết xem có nên phun thuốc hôm nay không nhé.
                  </p>
                </div>

                {/* 4 Câu hỏi gợi ý nhanh — màu sắc Card sáng rõ, không bị khối đen cụt lủn */}
                <div className="w-full max-w-2xl space-y-2.5 text-left">
                  <div className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5 px-1">
                    <HelpCircle className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Bạn có thể bấm hỏi ngay:</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {quickQuestions.map((q, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleQuickQuestion(q)}
                        className="p-3.5 text-left rounded-2xl border border-border bg-card hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30 hover:border-emerald-300 dark:hover:border-emerald-700 text-xs sm:text-sm text-card-foreground transition-all shadow-2xs hover:shadow-xs leading-relaxed group flex items-start gap-2.5"
                      >
                        <span className="text-emerald-600 font-bold text-xs shrink-0 mt-0.5">
                          #{idx + 1}
                        </span>
                        <span className="flex-1">{q}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg, msgIdx) => {
                const realConvId =
                  msg.conversation_id ||
                  conversationId ||
                  (activeSessionId && !/^conv-\d{13}$/.test(activeSessionId) ? activeSessionId : null);
                const matchedApproval =
                  msg.role === 'assistant'
                    ? planApprovals.find(
                        a =>
                          (msg.trace_id && a.trace_id === msg.trace_id) ||
                          (a.draft_answer && msg.content && a.draft_answer.trim() === msg.content.trim())
                      ) || null
                    : null;
                return (
                  <div
                    key={msg.id}
                    data-trace={msg.role === 'assistant' ? msg.trace_id : undefined}
                    className={
                      highlightTrace && msg.trace_id === highlightTrace && msg.role === 'assistant'
                        ? 'rounded-2xl ring-2 ring-primary/60 ring-offset-2 ring-offset-background'
                        : undefined
                    }
                  >
                    <ChatMessageItem
                      message={msg}
                      diseaseCode={contextParams.current_disease_code || classCodeParam}
                      approval={matchedApproval}
                      canRequestApproval={isAuthenticated && Boolean(realConvId) && Boolean(msg.trace_id)}
                      onRequestApproval={handleRequestPlanApproval}
                      focusExpertThread={Boolean(msg.trace_id) && msg.trace_id === openThreadTrace}
                      carePlans={carePlans.plans}
                      carePlanProposals={carePlans.knownProposals}
                      onUndoPlanRevision={carePlans.handleUndoRevision}
                      onApplyPlanProposal={carePlans.handleApplyProposal}
                      onDismissPlanProposal={carePlans.handleDismissProposal}
                      onAskRepropose={handleAskRepropose}
                      isLatest={msgIdx === messages.length - 1}
                      isChatBusy={isStreaming || isAnalyzingImage}
                      onAskFollowUp={handleQuickQuestion}
                      bioFirst={isAuthenticated ? farmerProfile.is_organic : undefined}
                      gardenCrops={isAuthenticated ? farmerProfile.primary_crops : undefined}
                      onSaveMedicineHabit={handleSaveMedicineHabit}
                      askedQuestion={messages[msgIdx - 1]?.role === 'user' ? messages[msgIdx - 1].content : undefined}
                    />
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* ========================================================================= */}
        {/* 3. KHU VỰC NHẬP TIN NHẮN PHÍA DƯỚI (PINNED INPUT BAR) */}
        {/* ========================================================================= */}
        <div className="shrink-0 px-3 pt-2 pb-1.5 bg-background">
          <div className="max-w-3xl sm:max-w-4xl mx-auto w-full">
            <ChatMentionPopover
              open={mentionState.open}
              query={mentionState.query}
              options={mentionOptions}
              selectedIndex={mentionState.selectedIndex}
              onSelect={handleSelectMention}
              onClose={() => setMentionState({ open: false, query: '', startIndex: null, selectedIndex: 0 })}
            />

            <ChatAttachmentChips
              attachments={pendingAttachments}
              onRemove={handleRemoveAttachment}
            />

            {/* Ảnh đính kèm xem trước nếu người dùng vừa chọn ảnh */}
            {attachedImage && (
              <div className="mb-2 flex flex-wrap items-center gap-2.5 p-2 bg-card border border-emerald-300 dark:border-emerald-800 rounded-xl shadow-xs w-fit max-w-full animate-in fade-in zoom-in-95">
                <div className="relative w-12 h-12 rounded-lg overflow-hidden border border-border shrink-0 bg-muted">
                  <img
                    src={attachedImage.previewUrl}
                    alt="Xem trước ảnh đính kèm"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="text-xs truncate max-w-[180px] sm:max-w-xs">
                  <p className="font-medium text-foreground truncate">{attachedImage.file.name}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {(attachedImage.file.size / 1024).toFixed(0)} KB • Đã căn chỉnh cắt lá
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      setCropSourceFile(attachedImage.file);
                      setIsCropping(true);
                    }}
                    className="h-7 w-7 rounded-lg text-muted-foreground hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                    title="Cắt lại khung ảnh lá"
                  >
                    <Crop className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={handleRemoveImage}
                    className="h-7 w-7 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                    title="Gỡ ảnh"
                  >
                    <X className="w-4 h-4" />
                  </Button>
                </div>
                <PlantPicker
                  id="chat-plant-picker"
                  value={imagePlant || plantKeyFromText(inputMessage) || ''}
                  onChange={(v) => {
                    setImagePlant(v);
                    setPlantMissing(false);
                  }}
                  disabled={isAnalyzingImage}
                  missing={plantMissing && !imagePlant && !plantKeyFromText(inputMessage)}
                  className="w-full sm:w-60"
                />
              </div>
            )}

            {/* Thông báo đang phân tích ảnh lá trước khi gửi */}
            {isAnalyzingImage && (
              <div className="mb-2 flex items-center gap-2.5 p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 rounded-xl shadow-xs text-xs text-emerald-800 dark:text-emerald-200 animate-pulse">
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-emerald-600" />
                <span>Lavi đang phân tích và nhận diện lá cây qua mô hình AI Vision...</span>
              </div>
            )}

            <div className="bg-card border border-border rounded-2xl p-1.5 shadow-sm focus-within:border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-500/20 transition-all">
              <div className="relative flex items-end gap-1.5 sm:gap-2">
                {/* Nút đính kèm ảnh lá cây */}
                <input
                  type="file"
                  ref={fileInputRef}
                  accept="image/*"
                  onChange={handleImageFileChange}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={isStreaming || isAnalyzingImage}
                  onClick={() => fileInputRef.current?.click()}
                  className="h-8.5 w-8.5 rounded-xl shrink-0 text-muted-foreground hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-40"
                  title="Gửi kèm ảnh lá cây / sâu bệnh (Hỗ trợ cắt chỉnh trước khi gửi)"
                >
                  <ImageIcon className="w-4 h-4" />
                </Button>

                {/* Nút Microphone nhập bằng giọng nói */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={isRequestingPermission || isStreaming || isAnalyzingImage}
                  onClick={handleToggleListening}
                  className={cn(
                    "h-8.5 w-8.5 rounded-xl shrink-0 transition-all",
                    isListening
                      ? "text-red-600 bg-red-100 hover:bg-red-200 dark:bg-red-950/60 dark:text-red-400 animate-pulse ring-2 ring-red-400"
                      : "text-muted-foreground hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40",
                    isRequestingPermission && "opacity-80 cursor-wait text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40"
                  )}
                  title={
                    isRequestingPermission
                      ? "Vui lòng bấm 'Cho phép' trên thông báo của trình duyệt..."
                      : isListening
                        ? "Đang lắng nghe... Bấm để dừng"
                        : "Nói câu hỏi (Microphone tiếng Việt)"
                  }
                >
                  {isRequestingPermission ? (
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                  ) : isListening ? (
                    <MicOff className="w-4 h-4 text-red-600 animate-bounce" />
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                </Button>

                {/* Nút @ Đính kèm kế hoạch / công việc / bệnh cho câu hỏi này */}
                <Button
                  type="button"
                  variant={mentionState.open ? 'secondary' : 'ghost'}
                  size="icon"
                  disabled={isAnalyzingImage}
                  onClick={() =>
                    setMentionState(prev =>
                      prev.open
                        ? { open: false, query: '', startIndex: null, selectedIndex: 0 }
                        : { open: true, query: '', startIndex: null, selectedIndex: 0 }
                    )
                  }
                  className="h-8.5 w-8.5 rounded-xl shrink-0 text-muted-foreground hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-40 @max-[480px]:hidden"
                  title="Gắn @ Kế hoạch, việc hoặc bệnh từ Sổ tay cho câu hỏi này"
                  aria-label="Đính kèm ngữ cảnh bằng @"
                >
                  <AtSign className="w-4 h-4" />
                </Button>

                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={inputMessage}
                  onChange={e => {
                    const nextVal = e.target.value;
                    setInputMessage(nextVal);
                    const mention = findTrailingMentionQuery(nextVal, e.target.selectionStart);
                    if (mention) {
                      setMentionState(prev => ({
                        open: true,
                        query: mention.query,
                        startIndex: mention.startIndex,
                        selectedIndex: prev.query === mention.query ? prev.selectedIndex : 0,
                      }));
                    } else if (mentionState.startIndex !== null) {
                      setMentionState({ open: false, query: '', startIndex: null, selectedIndex: 0 });
                    }
                    const el = e.target;
                    el.style.height = 'auto';
                    const maxH = 160;
                    el.style.height = `${Math.min(el.scrollHeight, maxH)}px`;
                    el.style.overflowY = el.scrollHeight > maxH ? 'auto' : 'hidden';
                  }}
                  onKeyDown={handleKeyDown}
                  onPaste={handlePaste}
                  placeholder={
                    isStreaming
                      ? 'Lavi đang trả lời… bạn cứ gõ câu tiếp theo'
                      : isAnalyzingImage
                        ? 'Lavi đang phân tích ảnh lá cây…'
                        : isListening
                          ? 'Lavi đang nghe bạn nói... hãy nói câu hỏi...'
                          : narrowChat
                            ? 'Hỏi Lavi...'
                            : 'Hỏi Lavi (gõ @ để gắn ngữ cảnh)...'
                  }
                  maxLength={2000}
                  disabled={isAnalyzingImage}
                  aria-label="Câu hỏi cho Lavi"
                  className="w-full min-h-[44px] max-h-40 resize-none overflow-hidden bg-transparent text-[length:var(--chat-text,14px)] text-foreground placeholder:text-muted-foreground placeholder:truncate focus:outline-hidden px-1.5 py-[calc((44px-1.5em)/2)] leading-[1.5] disabled:opacity-50"
                />

                <div className="shrink-0 mr-0.5 h-11 flex items-center">
                  {isStreaming ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      onClick={stopGeneration}
                      className="h-8 px-3 text-xs gap-1 rounded-xl shadow-xs"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>Dừng</span>
                    </Button>
                  ) : isAnalyzingImage ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled
                      className="h-8.5 px-3.5 bg-emerald-600/80 text-white text-xs gap-1.5 rounded-xl shadow-xs cursor-wait"
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Đang khám...</span>
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleSend}
                      disabled={!inputMessage.trim() && !attachedImage}
                      className="h-8.5 px-3.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs gap-1.5 rounded-xl shadow-xs transition-colors"
                    >
                      <span>Gửi</span>
                      <Send className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {/* Disclaimer cố định ở giữa dưới giống ChatGPT / Claude */}
            <p className="text-center text-[10.5px] text-muted-foreground mt-1">
              Lavi có thể sai, hãy kiểm tra lại thông tin quan trọng.
              {inputMessage.length >= SHOW_COUNT_FROM && ` · ${inputMessage.length}/2000 ký tự`}
            </p>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 3. KHUNG KẾ HOẠCH CHĂM VƯỜN BÊN PHẢI (DESKTOP lg+, TOGGLEABLE) */}
      {/* ========================================================================= */}
      {isCarePlanPanelOpen && (
        <>
        <PanelResizer
          label="Chỉnh độ rộng khung Vườn & Kế hoạch"
          side="right"
          panel={planPanel}
          onCollapse={() => setIsCarePlanPanelOpen(false)}
        />
        <aside
          aria-label="Khung Vườn & Kế hoạch"
          className="hidden lg:flex flex-col min-w-[300px] h-full bg-card/95"
          style={{ width: planPanel.width }}
        >
          <CarePlanPanel
            isAuthenticated={isAuthenticated}
            plans={carePlans.plans}
            proposals={carePlans.proposals}
            loading={carePlans.loading}
            loaded={carePlans.loaded}
            activePlanId={activePlanId}
            activeStepId={activeStepId}
            plants={carePlans.plants}
            diseases={carePlans.diseases}
            medicines={carePlans.medicines}
            onRefresh={carePlans.refresh}
            onSelectPlanForChat={handleSelectPlanForChat}
            onSelectStepForChat={handleSelectStepForChat}
            onCreatePlan={carePlans.handleCreate}
            onUpdatePlan={carePlans.handleUpdate}
            onDeletePlan={carePlans.handleDelete}
            onAddStep={carePlans.handleAddStep}
            onToggleStep={(planId, step) =>
              carePlans.handleToggleStepStatus(planId, step.id, step.status)
            }
            onMoveStep={(planId, stepId, date, slot) => carePlans.handleUpdateStep(planId, stepId, { scheduled_date: date, ...slotPatch(slot) })}
            onDeleteStep={carePlans.handleDeleteStep}
            onApplyProposal={carePlans.handleApplyProposal}
            onDismissProposal={carePlans.handleDismissProposal}
            onUndoRevision={carePlans.handleUndoRevision}
            onAskRepropose={handleAskRepropose}
            gardenSummary={gardenSummary}
            onOpenGardenProfile={() => setIsGardenDialogOpen(true)}
          />
        </aside>
        </>
      )}

      {/* SHEET KẾ HOẠCH CHĂM VƯỜN CHO MÀN HÌNH NHỎ (< lg) */}
      <Sheet open={isMobilePlanSheetOpen} onOpenChange={setIsMobilePlanSheetOpen}>
        <SheetContent side="bottom" className="h-[82vh] p-0 flex flex-col">
          <SheetHeader className="sr-only">
            <SheetTitle>Kế hoạch chăm vườn</SheetTitle>
          </SheetHeader>
          <div className="flex-1 min-h-0">
            <CarePlanPanel
              headerClassName="pr-10"
              isAuthenticated={isAuthenticated}
              plans={carePlans.plans}
              proposals={carePlans.proposals}
              loading={carePlans.loading}
              loaded={carePlans.loaded}
              activePlanId={activePlanId}
              activeStepId={activeStepId}
              plants={carePlans.plants}
              diseases={carePlans.diseases}
              medicines={carePlans.medicines}
              onRefresh={carePlans.refresh}
              onSelectPlanForChat={plan => {
                handleSelectPlanForChat(plan);
                if (plan) setIsMobilePlanSheetOpen(false);
              }}
              onSelectStepForChat={handleSelectStepForChat}
              onCreatePlan={carePlans.handleCreate}
              onUpdatePlan={carePlans.handleUpdate}
              onDeletePlan={carePlans.handleDelete}
              onAddStep={carePlans.handleAddStep}
              onToggleStep={(planId, step) =>
                carePlans.handleToggleStepStatus(planId, step.id, step.status)
              }
              onMoveStep={(planId, stepId, date, slot) => carePlans.handleUpdateStep(planId, stepId, { scheduled_date: date, ...slotPatch(slot) })}
              onDeleteStep={carePlans.handleDeleteStep}
              onApplyProposal={carePlans.handleApplyProposal}
              onDismissProposal={carePlans.handleDismissProposal}
              onUndoRevision={carePlans.handleUndoRevision}
              onAskRepropose={handleAskRepropose}
              gardenSummary={gardenSummary}
              onOpenGardenProfile={() => {
                setIsMobilePlanSheetOpen(false);
                setIsGardenDialogOpen(true);
              }}
            />
          </div>
        </SheetContent>
      </Sheet>

      {/* DIALOG HỒ SƠ VƯỜN MẶC ĐỊNH (tách khỏi khung Kế hoạch cho thoáng) */}
      <Dialog open={isGardenDialogOpen} onOpenChange={setIsGardenDialogOpen}>
        <DialogContent className="max-w-lg max-h-[88vh] overflow-y-auto p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              <MapPin className="w-4 h-4 text-primary" />
              Hồ sơ vườn mặc định
            </DialogTitle>
            <DialogDescription className="text-xs">
              Cấu hình dùng chung cho các câu hỏi tự do (khi không gắn @Kế hoạch).
            </DialogDescription>
          </DialogHeader>
          <GardenProfilePanel
            isAuthenticated={isAuthenticated}
            contextParams={contextParams}
            onChangeContext={patch => setContextParams(prev => ({ ...prev, ...patch }))}
            profile={farmerProfile}
            onChangeProfile={patch => setFarmerProfile(prev => ({ ...prev, ...patch }))}
            plants={carePlans.plants}
            saving={isSavingProfile}
            onSave={handleSaveFarmerProfile}
            onReset={handleResetFarmerProfile}
          />
        </DialogContent>
      </Dialog>

      {/* POPUP CẮT & CĂN CHỈNH ẢNH LÁ (LeafCropper Modal) */}
      <Dialog
        open={isCropping && !!cropSourceFile}
        onOpenChange={(open) => {
          if (!open) {
            setIsCropping(false);
            setCropSourceFile(null);
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[92vh] flex flex-col p-4 sm:p-6 bg-card border-border shadow-2xl overflow-hidden">
          <DialogHeader className="pb-2">
            <DialogTitle className="text-base sm:text-lg font-bold flex items-center gap-2 text-foreground">
              <Crop className="h-4.5 w-4.5 text-emerald-600" />
              Cắt & Căn chỉnh khung hình lá cây
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Kéo các cạnh hoặc góc để thu phóng vừa vặn vết bệnh trên lá trước khi gửi cho Lavi.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto py-1">
            {cropSourceFile && (
              <LeafCropper
                file={cropSourceFile}
                onConfirm={handleCropConfirm}
                onChooseAnother={() => fileInputRef.current?.click()}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>

      <UnsupportedPlantDialog
        open={unsupportedOpen}
        onOpenChange={setUnsupportedOpen}
        image={attachedImage?.file ?? null}
        previewUrl={attachedImage?.previewUrl ?? null}
        isAuthenticated={isAuthenticated}
        initialNotes={inputMessage.trim()}
        onSent={() => {
          handleRemoveImage();
          setInputMessage('');
        }}
      />

      <ExpertPreviewDialog
        target={expertTarget}
        onClose={() => setExpertTarget(null)}
        onSent={created => setPlanApprovals(prev => [created, ...prev.filter(a => a.id !== created.id)])}
      />
    </div>
  );
};

export default ChatPage;