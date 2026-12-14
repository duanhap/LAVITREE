import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Send,
  Square,
  Plus,
  MessageSquare,
  Trash2,
  MapPin,
  Calendar,
  Sprout,
  X,
  PanelLeftClose,
  PanelLeft,
  PanelRight,
  PanelRightClose,
  CalendarCheck2,
  HelpCircle,
  ShieldCheck,
  RotateCcw,
  Mic,
  MicOff,
  Image as ImageIcon,
  Loader2,
  Crop,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CarePlanPanel } from '@/features/carePlans/CarePlanPanel';
import { useCarePlans } from '@/features/carePlans/useCarePlans';
import {
  CARE_PLAN_DRAG_MIME,
  type CarePlan,
  type CarePlanDragPayload,
  type CarePlanStep,
} from '@/features/carePlans/types';
import LeafCropper from '@/features/diagnose/components/LeafCropper';
import { prepareImageForUpload } from '@/features/diagnose/prepare-image';
import { getResultStatus } from '@/features/diagnose/status';
import type { DiagnoseResponse } from '@/features/diagnose/types';
import { useAgentChat } from '@/features/chat/useAgentChat';
import { ChatMessageItem } from '@/features/chat/ChatMessageItem';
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
} from '@/features/chat/chatStorage';
import {
  fetchMyPlanApprovals,
  submitPlanApproval,
} from '@/features/chat/planApprovalApi';
import { ChatSession, ChatMessage, FarmerProfile, ImageContext, ImageDiagnosisInfo, PlanApprovalItem } from '@/features/chat/types';
import { useAuth } from '@/context/AuthContext';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import laviAvatarImg from '@/assets/brand/lavi-avatar-192.webp';
import lavi3dImg from '@/assets/brand/lavi-3d-happy-720.webp';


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
  const [cropsInput, setCropsInput] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [planApprovals, setPlanApprovals] = useState<PlanApprovalItem[]>([]);

  // Ngữ cảnh bệnh từ URL query (?class_code=...)
  const rawClassCode = searchParams.get('class_code');
  const classCodeParam =
    rawClassCode && /^[A-Za-z0-9_(),. -]{1,100}$/.test(rawClassCode) ? rawClassCode : null;
  const [diseaseNameVi, setDiseaseNameVi] = useState<string | null>(null);

  // Giao diện: Thu gọn / mở rộng sidebar lịch sử, bảng cài đặt vườn & khung Kế hoạch chăm vườn (TASK-38)
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  // Khung phải gồm 2 tab: Kế hoạch chăm vườn & Ngữ cảnh vườn (thay cho bảng xổ xuống ở header)
  const [rightPanelTab, setRightPanelTab] = useState<'plans' | 'garden'>('plans');
  const [isCarePlanPanelOpen, setIsCarePlanPanelOpen] = useState<boolean>(() => readSavedCarePlanPanelOpen());
  const [isMobilePlanSheetOpen, setIsMobilePlanSheetOpen] = useState(false);
  const [activePlanId, setActivePlanId] = useState<string | null>(null);
  const [activeStepId, setActiveStepId] = useState<string | null>(null);
  const [isDragOverChat, setIsDragOverChat] = useState(false);
  const dragDepthRef = useRef(0);

  const carePlans = useCarePlans(isAuthenticated);
  const activePlan = carePlans.plans.find(p => p.id === activePlanId) || null;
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

  // Nếu kế hoạch đang chọn bị xóa (từ tab khác hoặc sau khi refresh), tự xóa chip đang chọn
  useEffect(() => {
    if (activePlanId && !carePlans.loading && !carePlans.plans.some(p => p.id === activePlanId)) {
      setActivePlanId(null);
      setActiveStepId(null);
    }
  }, [activePlanId, carePlans.loading, carePlans.plans]);

  useEffect(() => {
    if (activeStepId && activePlan && !activePlan.steps.some(s => s.id === activeStepId)) {
      setActiveStepId(null);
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
    initialDiseaseCode: classCodeParam,
    initialLocation: readSavedLocation(),
    onPlanUpdate: () => {
      carePlans.refresh();
    },
    onPlanProposal: evt => {
      carePlans.upsertProposalFromSse(evt);
    },
  });

  const [inputMessage, setInputMessage] = useState('');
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
        messages: s.messages.map(m => {
          if (m.image_url?.startsWith('data:') || m.image_url?.startsWith('blob:')) {
            const { image_url, ...rest } = m;
            return rest;
          }
          return m;
        }),
      }));
      // Hết dung lượng: bỏ dần phiên cũ nhất (giữ ít nhất phiên mới nhất) rồi thử lại, báo người dùng 1 lần
      let toSave = cleaned;
      let droppedOldSessions = false;
      for (; ;) {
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

    setSessions(prevSessions => {
      // Nếu đã có activeSessionId, cập nhật session đó
      const existingIdx = prevSessions.findIndex(
        s => s.id === activeSessionId || (conversationId && s.id === conversationId)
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

  // Tra cứu tên bệnh tiếng Việt khi có class_code từ URL (BUG-81)
  useEffect(() => {
    if (classCodeParam) {
      apiClient
        .get(`/diseases/by-class/${encodeURIComponent(classCodeParam)}`)
        .then(res => {
          if (res.data?.common_name_vi) {
            setDiseaseNameVi(res.data.common_name_vi);
          } else {
            setDiseaseNameVi(classCodeParam.replace(/___/g, ' - ').replace(/_/g, ' '));
          }
        })
        .catch(err => {
          if (err?.response?.status === 404) {
            setContextParams(prev => ({ ...prev, current_disease_code: null }));
            setDiseaseNameVi(null);
            return;
          }
          setDiseaseNameVi(classCodeParam.replace(/___/g, ' - ').replace(/_/g, ' '));
        });
    } else {
      setDiseaseNameVi(null);
    }
  }, [classCodeParam, setContextParams]);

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
    if (el && stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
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
    clearMessages();
    setActiveSessionId(null);
    setActivePlanId(null);
    setActiveStepId(null);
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
        setSessions(prev => {
          const byId = new Map<string, ChatSession>();
          for (const srv of serverList) {
            const localMatch = prev.find(p => p.id === srv.id);
            byId.set(srv.id, {
              ...srv,
              messages: localMatch?.messages?.length ? localMatch.messages : srv.messages,
            });
          }
          for (const local of prev) {
            if (!byId.has(local.id)) {
              byId.set(local.id, local);
            }
          }
          return Array.from(byId.values()).sort(
            (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
          );
        });
      })
      .catch(err => {
        console.warn('[ChatPage] Không thể nạp danh sách phiên chat từ server (dùng bộ nhớ cục bộ):', err);
      });

    fetchFarmerProfile()
      .then(profile => {
        if (cancelled) return;
        setFarmerProfile(profile);
        setCropsInput((profile.primary_crops || []).join(', '));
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
      if (session.id === activeSessionId) return;
      setActiveSessionId(session.id);
      setActivePlanId(session.activePlanId ?? null);
      setActiveStepId(null);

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

  // TASK-38 / TASK-39: Bấm chip "Thiếu: ..." trên kế hoạch -> chọn kế hoạch và điền sẵn câu hỏi (không tự gửi)
  const handleClickMissingPlanField = useCallback((plan: CarePlan, field: string) => {
    setActivePlanId(plan.id);
    setActiveStepId(null);
    const promptMap: Record<string, string> = {
      harvest_date: `Giúp mình cập nhật ngày thu hoạch cho ${plan.title}`,
      location: `Giúp mình cập nhật địa điểm canh tác cho ${plan.title}`,
      plant: `Giúp mình xác định và cập nhật loài cây trồng cho ${plan.title}`,
    };
    setInputMessage(promptMap[field] || `Giúp mình bổ sung thông tin còn thiếu cho ${plan.title}`);
    setIsMobilePlanSheetOpen(false);
    focusInput();
  }, []);

  // TASK-39: Chọn bước cụ thể từ nút "Hỏi về bước này" hoặc kéo thả
  const handleSelectStepForChat = useCallback((plan: CarePlan, step: CarePlanStep) => {
    setActivePlanId(plan.id);
    setActiveStepId(prev => (prev === step.id && activePlanId === plan.id ? null : step.id));
    setIsMobilePlanSheetOpen(false);
    focusInput();
  }, [activePlanId]);

  const handleAskRepropose = useCallback(
    (planId: string | null, summary: string, errorDetail: string) => {
      if (planId) {
        setActivePlanId(planId);
        setActiveStepId(null);
      }
      setInputMessage(
        `Đề xuất trước ("${summary}") không áp dụng được vì: ${errorDetail}. Nhờ Lavi kiểm tra kế hoạch hiện tại và đề xuất lại giúp mình nhé.`
      );
      setIsMobilePlanSheetOpen(false);
      focusInput();
    },
    []
  );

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
      setActivePlanId(payload.planId);
      if (payload.kind === 'step' && payload.stepId) {
        setActiveStepId(payload.stepId);
        toast.info(`Đã gắn bước "${payload.stepTitle || 'đã chọn'}" vào khung chat.`);
      } else {
        setActiveStepId(null);
        toast.info(`Đã gắn kế hoạch "${payload.planTitle}" vào khung chat.`);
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
      const crops = cropsInput
        .split(',')
        .map(c => c.trim())
        .filter(Boolean)
        .slice(0, 20);
      const saved = await updateFarmerProfile({
        default_location: contextParams.location.trim() || null,
        primary_crops: crops,
        is_vietgap: farmerProfile.is_vietgap,
        is_organic: farmerProfile.is_organic,
        farm_notes: farmerProfile.farm_notes,
      });
      setFarmerProfile(saved);
      setCropsInput((saved.primary_crops || []).join(', '));
      toast.success('Đã lưu hồ sơ vườn để Lavi tự động nhớ cho các phiên tư vấn sau.');
    } catch {
      toast.error('Không lưu được hồ sơ vườn lúc này. Vui lòng thử lại.');
    } finally {
      setIsSavingProfile(false);
    }
  }, [contextParams.location, cropsInput, farmerProfile, isAuthenticated, isSavingProfile]);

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
  }, [isAuthenticated, conversationId, activeSessionId]);

  const handleRequestPlanApproval = useCallback(
    async (assistantMsg: ChatMessage) => {
      if (!isAuthenticated) {
        toast.error('Vui lòng đăng nhập để gửi phác đồ tới Kỹ sư nông nghiệp.');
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

      try {
        const created = await submitPlanApproval({
          conversation_id: realConvId,
          trace_id: traceId,
        });
        setPlanApprovals(prev => [created, ...prev.filter(a => a.id !== created.id)]);
        toast.success('Đã gửi phác đồ dự kiến tới Kỹ sư nông nghiệp để xác nhận.');
      } catch (err: unknown) {
        const detail =
          typeof err === 'object' &&
            err !== null &&
            'response' in err &&
            typeof (err as { response?: { data?: { detail?: string } } }).response?.data?.detail === 'string'
            ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
            : null;
        toast.error(detail || 'Không gửi được yêu cầu xác nhận phác đồ lúc này. Vui lòng thử lại.');
      }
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

  // Xóa ngữ cảnh bệnh khi bấm nút X
  const handleClearDiseaseContext = () => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete('class_code');
      return next;
    });
    setContextParams(prev => ({ ...prev, current_disease_code: null }));
    setDiseaseNameVi(null);
  };

  // Nhận diện giọng nói (Speech-to-Text qua Web Speech API & getUserMedia Permission)
  const [isListening, setIsListening] = useState(false);
  const [isRequestingPermission, setIsRequestingPermission] = useState(false);
  const recognitionRef = useRef<any>(null);

  // Đính kèm ảnh lá cây / cây trồng & Modal cắt ảnh LeafCropper
  const [attachedImage, setAttachedImage] = useState<{ file: File; previewUrl: string } | null>(null);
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
      toast.error('Micro đang bị chặn: Bạn bấm vào biểu tượng ⚙️ hoặc 🔒 ở đầu thanh URL (trước chữ localhost) rồi gạt BẬT Micro nhé!', {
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
          toast.error('Micro đang bị chặn: Bạn bấm vào biểu tượng ⚙️ hoặc 🔒 ở đầu thanh URL (trước chữ localhost) rồi gạt BẬT Micro nhé!', {
            duration: 7000,
          });
        } else if (event.error !== 'no-speech') {
          toast.error('Lỗi nhận diện giọng nói: ' + event.error);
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
      setIsAnalyzingImage(true);
      const currentAttached = attachedImage;
      const typedText = inputMessage.trim();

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
              ? `⚠️ ${warningText || 'Ảnh bạn gửi có vẻ không phải lá của các cây trồng Lavi hỗ trợ nhận diện.'}\n\nBạn vui lòng chụp lại cận cảnh một phiến lá bị bệnh (cách 15–20cm, đủ ánh sáng, lá chiếm phần lớn khung hình) nhé!`
              : '⚠️ Lavi chưa nhận diện được bệnh từ ảnh này. Bạn vui lòng chụp lại rõ nét hơn nhé!',
            timestamp: nowStr,
            receivedFinal: true,
            image_diagnosis: {
              status: 'ood',
              disease_name: 'Không xác định',
              plant_name: 'Không rõ',
              class_code: 'OOD',
              confidence: 0,
              warning: warningText,
            },
          };
          setMessages(prev => [...prev, userMsg, assistantMsg]);
          setAttachedImage(null);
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
        };

        const imageDiagnosis: ImageDiagnosisInfo = {
          status: resultStatus,
          disease_name: result.disease_name,
          plant_name: result.plant_name,
          class_code: result.class_code,
          confidence: result.confidence,
          warning: warningText,
          diagnosis_id: diagData.diagnosis_id,
        };

        setContextParams(prev => ({
          ...prev,
          current_disease_code: result.class_code || null,
        }));

        // TASK-25 A0: câu mặc định trung tính, không khẳng định bệnh thay cho kết quả nhận diện
        const textToSend =
          typedText || 'Mình vừa gửi ảnh lá cây, Lavi tư vấn giúp mình theo kết quả nhận diện nhé.';

        setAttachedImage(null);
        setInputMessage('');
        setIsAnalyzingImage(false);
        sendMessage(
          textToSend,
          {
            current_disease_code: result.class_code,
            ...(activePlan && !activePlan.harvest_date ? { harvest_days_left: null } : {}),
          },
          storedImageUrl,
          imageContext,
          imageDiagnosis,
          activePlan?.id || null,
          activeStep?.id || null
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
      const planOverride =
        activePlan && !activePlan.harvest_date ? { harvest_days_left: null } : undefined;
      sendMessage(
        textToSend,
        planOverride,
        undefined,
        undefined,
        undefined,
        activePlan?.id || null,
        activeStep?.id || null
      );
      setInputMessage('');
    }

    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.overflowY = 'hidden';
    }
    focusInput();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleQuickQuestion = (question: string) => {
    if (isStreaming) return;
    stickToBottomRef.current = true;
    const planOverride =
      activePlan && !activePlan.harvest_date ? { harvest_days_left: null } : undefined;
    sendMessage(
      question,
      planOverride,
      undefined,
      undefined,
      undefined,
      activePlan?.id || null,
      activeStep?.id || null
    );
    focusInput();
  };

  // Câu hỏi gợi ý không gắn địa danh hay tên thuốc cụ thể; câu thời tiết chỉ hiện khi người dùng đã nhập địa phương
  const location = (contextParams.location || '').trim();
  const weatherQuestion = location
    ? `Hôm nay ở ${location} có mưa không, tôi phun thuốc được không?`
    : 'Làm sao để thuốc không bị mưa rửa trôi sau khi phun?';
  const quickQuestions = diseaseNameVi
    ? [
      `Bệnh ${diseaseNameVi} do nấm hay vi khuẩn gây ra, lây lan thế nào?`,
      `Xử lý ${diseaseNameVi} thế nào khi còn ít ngày nữa là thu hoạch?`,
      `Có chế phẩm sinh học nào dùng được cho bệnh ${diseaseNameVi} không?`,
      weatherQuestion,
    ]
    : [
      'Lá cà chua có đốm nâu, viền vàng là bị bệnh gì?',
      'Phân biệt bệnh sương mai và bệnh đốm vòng trên cà chua thế nào?',
      'Trước khi thu hoạch bao lâu thì phải ngưng phun thuốc?',
      weatherQuestion,
    ];

  // Ngữ cảnh vườn (địa phương, số ngày đến thu hoạch, hồ sơ vườn dài hạn): hiển thị trong tab của khung phải.
  // Khi đang chọn một kế hoạch, Agent chỉ dùng ngày thu hoạch & địa điểm của kế hoạch (TASK-38) nên 2 ô nhanh bị khóa.
  const gardenContextSection = (
    <div className="p-4 text-xs space-y-3 overflow-y-auto">
      {activePlan && (
        <p className="rounded-lg border border-border bg-muted/60 px-3 py-2 text-[11px] text-muted-foreground">
          Đang hỏi theo kế hoạch <strong className="text-foreground">{activePlan.title}</strong>: Lavi dùng ngày thu hoạch
          và địa điểm của kế hoạch. Bỏ chọn kế hoạch để dùng 2 ô bên dưới.
        </p>
      )}
      <div className="grid grid-cols-1 gap-4">
        <div>
          <Label className="text-[11px] text-muted-foreground flex items-center gap-1.5 mb-1.5 font-medium">
            <MapPin className="w-3.5 h-3.5 text-emerald-600" />
            Địa phương canh tác (để kiểm tra dự báo mưa rửa trôi thuốc):
          </Label>
          <Input
            value={contextParams.location}
            maxLength={120}
            onChange={e =>
              setContextParams(prev => ({ ...prev, location: e.target.value.slice(0, 120) }))
            }
            placeholder="VD: Đức Trọng, Lâm Đồng"
            disabled={Boolean(activePlan)}
            className="h-8 text-xs bg-background"
          />
        </div>

        <div>
          <Label className="text-[11px] text-muted-foreground flex items-center gap-1.5 mb-1.5 font-medium">
            <Calendar className="w-3.5 h-3.5 text-emerald-600" />
            Số ngày dự kiến đến kỳ thu hoạch (để kiểm tra PHI):
          </Label>
          <div className="flex gap-2">
            <Input
              type="number"
              min="0"
              max="3650"
              value={
                contextParams.harvest_days_left === null
                  ? ''
                  : contextParams.harvest_days_left
              }
              onChange={e => {
                const parsed = e.target.value === '' ? NaN : parseInt(e.target.value, 10);
                const val = Number.isNaN(parsed) ? null : Math.min(3650, Math.max(0, parsed));
                setContextParams(prev => ({ ...prev, harvest_days_left: val }));
              }}
              placeholder="Chưa rõ (áp dụng an toàn nhất)"
              disabled={Boolean(activePlan)}
              className="h-8 text-xs bg-background"
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => setContextParams(prev => ({ ...prev, harvest_days_left: 3 }))}
              disabled={Boolean(activePlan)}
              className="h-8 text-xs shrink-0 bg-background"
            >
              Gần hái (3 ngày)
            </Button>
          </div>
        </div>

        {isAuthenticated && (
          <div className="pt-3 border-t border-border/70 flex flex-col gap-3">
            <div className="flex-1 space-y-2">
              <Label className="text-[11px] text-muted-foreground font-medium block">
                Hồ sơ vườn dài hạn (cây trồng chính, cách nhau bởi dấu phẩy):
              </Label>
              <Input
                value={cropsInput}
                maxLength={200}
                onChange={e => setCropsInput(e.target.value)}
                placeholder="VD: Cà chua, Khoai tây, Ớt chuông"
                className="h-8 text-xs bg-background"
              />
              <div className="flex flex-wrap items-center gap-4 pt-0.5">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-foreground/90">
                  <input
                    type="checkbox"
                    checked={farmerProfile.is_vietgap}
                    onChange={e =>
                      setFarmerProfile(prev => ({ ...prev, is_vietgap: e.target.checked }))
                    }
                    className="rounded border-border accent-emerald-600"
                  />
                  <span>Canh tác theo VietGAP</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-foreground/90">
                  <input
                    type="checkbox"
                    checked={farmerProfile.is_organic}
                    onChange={e =>
                      setFarmerProfile(prev => ({ ...prev, is_organic: e.target.checked }))
                    }
                    className="rounded border-border accent-emerald-600"
                  />
                  <span>Ưu tiên Hữu cơ / Sinh học</span>
                </label>
              </div>
            </div>
            <Button
              size="sm"
              onClick={handleSaveFarmerProfile}
              disabled={isSavingProfile}
              className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white self-end"
            >
              {isSavingProfile ? 'Đang lưu...' : 'Lưu hồ sơ vườn'}
            </Button>
          </div>
        )}
      </div>
    </div>
  );

  // Khung phải (desktop) và Sheet (mobile) dùng chung bố cục 2 tab
  const renderRightPanelTabs = (planPanel: React.ReactNode, tabsListClassName = '') => (
    <Tabs
      value={rightPanelTab}
      onValueChange={value => setRightPanelTab(value as 'plans' | 'garden')}
      className="flex flex-col h-full min-h-0"
    >
      <TabsList className={`grid grid-cols-2 m-2.5 mb-0 h-9 shrink-0 rounded-xl ${tabsListClassName}`}>
        <TabsTrigger value="plans" className="text-xs gap-1.5 rounded-lg">
          <CalendarCheck2 className="w-3.5 h-3.5" />
          <span>Kế hoạch</span>
          {carePlans.proposals.length > 0 && (
            <span
              className="ml-0.5 inline-flex items-center justify-center min-w-4 h-4 px-1 rounded-full bg-amber-500 text-[10px] font-bold text-white"
              title={`${carePlans.proposals.length} đề xuất chờ áp dụng`}
            >
              {carePlans.proposals.length}
            </span>
          )}
        </TabsTrigger>
        <TabsTrigger value="garden" className="text-xs gap-1.5 rounded-lg">
          <MapPin className="w-3.5 h-3.5" />
          Ngữ cảnh vườn
        </TabsTrigger>
      </TabsList>
      <TabsContent value="plans" className="flex-1 min-h-0 mt-2 data-[state=inactive]:hidden">
        {planPanel}
      </TabsContent>
      <TabsContent value="garden" className="flex-1 min-h-0 mt-0 overflow-y-auto data-[state=inactive]:hidden">
        {gardenContextSection}
      </TabsContent>
    </Tabs>
  );

  return (
    <div className="flex h-full w-full overflow-hidden bg-background">
      {/* ========================================================================= */}
      {/* 1. SIDEBAR TRÁI: LỊCH SỬ CHAT & NÚT TẠO ĐOẠN CHAT MỚI (CHATGPT STYLE) */}
      {/* ========================================================================= */}
      <aside
        className={cn(
          'h-full border-r border-border bg-card/60 backdrop-blur-xs flex flex-col shrink-0 transition-all duration-300 z-30',
          isSidebarOpen ? 'w-72 sm:w-80' : 'w-0 -translate-x-full border-r-0 overflow-hidden'
        )}
      >
        {/* Header Sidebar: Nút New Chat + Ẩn Sidebar */}
        <div className="p-3 border-b border-border/70 flex items-center gap-2">
          <Button
            onClick={handleNewChat}
            className="flex-1 justify-start gap-2 h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-xl shadow-xs transition-colors"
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

      {/* ========================================================================= */}
      {/* 2. KHU VỰC CHAT CHÍNH (FULL SCREEN CONTAINER) */}
      {/* ========================================================================= */}
      <section
        onDragEnter={handleChatDragEnter}
        onDragOver={handleChatDragOver}
        onDragLeave={handleChatDragLeave}
        onDrop={handleChatDrop}
        className="flex-1 flex flex-col h-full min-w-0 bg-background relative"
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
              Lavi sẽ tự đọc đúng lịch trình, ngày thu hoạch và hạn cuối phun thuốc an toàn (PHI).
            </p>
          </div>
        )}
        {/* Thanh Tiêu đề Trên cùng của Khung Chat */}
        <header className="border-b border-border bg-card/80 backdrop-blur-md px-4 py-2.5 flex items-center justify-between shrink-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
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
                className="w-9 h-9 rounded-full bg-emerald-50 border border-emerald-200 dark:border-emerald-800 object-contain p-0.5 shadow-2xs"
              />
              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-emerald-500 border-2 border-card rounded-full" />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h1 className="text-sm sm:text-base font-bold text-foreground truncate">
                  Trợ lý Cây trồng Lavi
                </h1>
                <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border-none text-[10px] px-1.5 py-0">
                  AI Khuyến nông
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground truncate hidden sm:block">
                Tư vấn chuẩn tri thức khuyến nông · Cảnh báo mưa & An toàn PHI thuốc BVTV
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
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
              <span>Vườn & Kế hoạch</span>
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
              className="lg:hidden text-xs h-8 gap-1.5 border-border bg-card hover:bg-muted text-foreground"
            >
              <CalendarCheck2 className="w-3.5 h-3.5 text-primary" />
              <span className="hidden sm:inline">Vườn & Kế hoạch</span>
              {isAuthenticated && carePlans.plans.length > 0 && (
                <Badge variant="secondary" className="text-[10px] px-1 py-0 h-4">
                  {carePlans.plans.length}
                </Badge>
              )}
            </Button>

          </div>
        </header>

        {/* Thanh Ngữ cảnh bệnh đang chọn từ chẩn đoán (nếu có) */}
        {diseaseNameVi && (
          <div className="bg-emerald-50/80 dark:bg-emerald-950/30 border-b border-emerald-200/70 dark:border-emerald-800/60 px-4 py-2 flex items-center justify-between text-xs text-emerald-950 dark:text-emerald-200 shrink-0">
            <div className="flex items-center gap-2 truncate">
              <Sprout className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="truncate">
                Ngữ cảnh bệnh đang hỏi: <strong className="font-semibold">{diseaseNameVi}</strong>
              </span>
            </div>
            <button
              onClick={handleClearDiseaseContext}
              className="text-muted-foreground hover:text-foreground p-1 shrink-0 ml-2"
              title="Xóa ngữ cảnh bệnh"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Khu vực Tin nhắn (Cuộn tự do, căn giữa tối ưu tầm nhìn như ChatGPT / Messenger) */}
        <div
          ref={scrollAreaRef}
          onScroll={handleScroll}
          className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 sm:py-6"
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
                    <span>Câu hỏi gợi ý bà con có thể hỏi ngay:</span>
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
              messages.map(msg => {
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
                  <ChatMessageItem
                    key={msg.id}
                    message={msg}
                    diseaseCode={contextParams.current_disease_code || classCodeParam}
                    approval={matchedApproval}
                    canRequestApproval={isAuthenticated && Boolean(realConvId) && Boolean(msg.trace_id)}
                    onRequestApproval={handleRequestPlanApproval}
                    carePlans={carePlans.plans}
                    carePlanProposals={carePlans.proposals}
                    onUndoPlanRevision={carePlans.handleUndoRevision}
                    onApplyPlanProposal={carePlans.handleApplyProposal}
                    onDismissPlanProposal={carePlans.handleDismissProposal}
                    onAskRepropose={handleAskRepropose}
                  />
                );
              })
            )}
          </div>
        </div>

        {/* ========================================================================= */}
        {/* 3. KHU VỰC NHẬP TIN NHẮN PHÍA DƯỚI (PINNED INPUT BAR) */}
        {/* ========================================================================= */}
        <div className="shrink-0 p-3 sm:p-4 bg-background border-t border-border/80">
          <div className="max-w-3xl sm:max-w-4xl mx-auto w-full">
            {/* Chip Kế hoạch / Bước chăm vườn đang hỏi (TASK-38 & TASK-39) */}
            {activePlan && (
              <div className="mb-2 flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border border-primary/35 bg-primary/8 text-xs text-foreground">
                <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                  <CalendarCheck2 className="w-3.5 h-3.5 text-primary shrink-0" />
                  <span className="truncate">
                    Đang hỏi về: <strong>{activePlan.title}</strong>
                  </span>
                  {activeStep ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 text-primary px-2 py-0.5 text-[11px] font-medium max-w-xs truncate">
                      <span className="truncate">› Bước: {activeStep.title}</span>
                      <button
                        type="button"
                        onClick={() => setActiveStepId(null)}
                        aria-label="Bỏ chọn bước đang hỏi"
                        className="hover:text-foreground focus:outline-hidden"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ) : (
                    activePlan.last_safe_spray_date && (
                      <span className="text-[11px] text-muted-foreground">
                        · Hạn cuối phun: {activePlan.last_safe_spray_date}
                      </span>
                    )
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setActivePlanId(null);
                    setActiveStepId(null);
                  }}
                  aria-label="Bỏ chọn kế hoạch đang hỏi"
                  className="p-0.5 rounded text-muted-foreground hover:text-foreground focus:outline-hidden focus:ring-2 focus:ring-ring shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Ảnh đính kèm xem trước nếu người dùng vừa chọn ảnh */}
            {attachedImage && (
              <div className="mb-2 flex items-center gap-2.5 p-2 bg-card border border-emerald-300 dark:border-emerald-800 rounded-xl shadow-xs w-fit max-w-full animate-in fade-in zoom-in-95">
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
              </div>
            )}

            {/* Thông báo đang phân tích ảnh lá trước khi gửi */}
            {isAnalyzingImage && (
              <div className="mb-2 flex items-center gap-2.5 p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 rounded-xl shadow-xs text-xs text-emerald-800 dark:text-emerald-200 animate-pulse">
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-emerald-600" />
                <span>Lavi đang phân tích và nhận diện lá cây qua mô hình AI Vision...</span>
              </div>
            )}

            <div className="bg-card border border-border rounded-2xl p-2 sm:p-2.5 shadow-sm focus-within:border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-500/20 transition-all space-y-1.5">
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

                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={inputMessage}
                  onChange={e => {
                    setInputMessage(e.target.value);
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
                          : 'Hỏi Lavi về bệnh cây, thời tiết hoặc kế hoạch chăm vườn...'
                  }
                  maxLength={2000}
                  disabled={isAnalyzingImage}
                  aria-label="Câu hỏi cho Lavi"
                  className="w-full min-h-[34px] max-h-40 resize-none overflow-hidden bg-transparent text-[length:var(--chat-text,14px)] text-foreground placeholder:text-muted-foreground placeholder:truncate focus:outline-hidden px-1.5 py-[6px] leading-[22px] disabled:opacity-50"
                />

                <div className="shrink-0 mr-0.5">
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

              <div className="flex items-center justify-between text-[11px] text-muted-foreground px-2 pt-0.5 border-t border-border/40">
                <span className="flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  Bảo vệ cách ly PHI & thuốc cấm tự động
                </span>
                <span>{inputMessage.length}/2000 ký tự</span>
              </div>
            </div>

            {/* Disclaimer cố định ở giữa dưới giống ChatGPT / Claude */}
            <p className="text-center text-[11px] text-muted-foreground mt-2 pb-0.5">
              Lavi có thể mắc sai lầm. Hãy kiểm tra lại thông tin quan trọng hoặc tham khảo ý kiến chuyên gia bảo vệ thực vật.
            </p>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 3. KHUNG KẾ HOẠCH CHĂM VƯỜN BÊN PHẢI (DESKTOP lg+ 360-385px, TOGGLEABLE) */}
      {/* ========================================================================= */}
      {isCarePlanPanelOpen && (
        <aside
          aria-label="Khung Vườn & Kế hoạch"
          className="hidden lg:flex flex-col w-[360px] xl:w-[385px] shrink-0 h-full border-l border-border bg-card/95"
        >
          {renderRightPanelTabs(
            <CarePlanPanel
              isAuthenticated={isAuthenticated}
              plans={carePlans.plans}
              proposals={carePlans.proposals}
              loading={carePlans.loading}
              activePlanId={activePlanId}
              activeStepId={activeStepId}
              plants={carePlans.plants}
              diseases={carePlans.diseases}
              medicines={carePlans.medicines}
              onRefresh={carePlans.refresh}
              onSelectPlanForChat={plan => {
                setActivePlanId(plan ? plan.id : null);
                setActiveStepId(null);
              }}
              onSelectStepForChat={handleSelectStepForChat}
              onClickMissingField={handleClickMissingPlanField}
              onCreatePlan={carePlans.handleCreate}
              onUpdatePlan={carePlans.handleUpdate}
              onDeletePlan={carePlans.handleDelete}
              onAddStep={carePlans.handleAddStep}
              onToggleStep={(planId, step) =>
                carePlans.handleToggleStepStatus(planId, step.id, step.status)
              }
              onDeleteStep={carePlans.handleDeleteStep}
              onApplyProposal={carePlans.handleApplyProposal}
              onDismissProposal={carePlans.handleDismissProposal}
              onUndoRevision={carePlans.handleUndoRevision}
              onAskRepropose={handleAskRepropose}
            />
          )}
        </aside>
      )}

      {/* SHEET KẾ HOẠCH CHĂM VƯỜN CHO MÀN HÌNH NHỎ (< lg) */}
      <Sheet open={isMobilePlanSheetOpen} onOpenChange={setIsMobilePlanSheetOpen}>
        <SheetContent side="bottom" className="h-[82vh] p-0 flex flex-col">
          <SheetHeader className="sr-only">
            <SheetTitle>Vườn & Kế hoạch</SheetTitle>
          </SheetHeader>
          {renderRightPanelTabs(
            <CarePlanPanel
              isAuthenticated={isAuthenticated}
              plans={carePlans.plans}
              proposals={carePlans.proposals}
              loading={carePlans.loading}
              activePlanId={activePlanId}
              activeStepId={activeStepId}
              plants={carePlans.plants}
              diseases={carePlans.diseases}
              medicines={carePlans.medicines}
              onRefresh={carePlans.refresh}
              onSelectPlanForChat={plan => {
                setActivePlanId(plan ? plan.id : null);
                setActiveStepId(null);
                if (plan) setIsMobilePlanSheetOpen(false);
              }}
              onSelectStepForChat={handleSelectStepForChat}
              onClickMissingField={handleClickMissingPlanField}
              onCreatePlan={carePlans.handleCreate}
              onUpdatePlan={carePlans.handleUpdate}
              onDeletePlan={carePlans.handleDelete}
              onAddStep={carePlans.handleAddStep}
              onToggleStep={(planId, step) =>
                carePlans.handleToggleStepStatus(planId, step.id, step.status)
              }
              onDeleteStep={carePlans.handleDeleteStep}
              onApplyProposal={carePlans.handleApplyProposal}
              onDismissProposal={carePlans.handleDismissProposal}
              onUndoRevision={carePlans.handleUndoRevision}
              onAskRepropose={handleAskRepropose}
            />,
            'mr-12' // chừa chỗ cho nút đóng (X) của Sheet
          )}
        </SheetContent>
      </Sheet>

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
    </div>
  );
};

export default ChatPage;