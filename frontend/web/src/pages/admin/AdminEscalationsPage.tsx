import { formatConfidence } from '@/features/diagnose/confidence';
import React, { useState, useEffect, useCallback } from 'react';
import { GLOSSARY } from '@/features/admin/glossary/glossary';
import { Link, useSearchParams } from 'react-router-dom';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { ArrowLeft, RefreshCw, CheckCircle2, ShieldCheck, ShieldAlert, Clock, FileCheck2, Calendar, MapPin, Filter, X } from 'lucide-react';
import { toast } from 'sonner';
import type { EscalationItem } from '@/features/admin/types';
import type { PlanApprovalItem, PlanApprovalStatus } from '@/features/chat/types';
import { fetchAdminPlanApprovals, reviewPlanApproval } from '@/features/chat/planApprovalApi';
import { assignedElsewhereName } from '@/features/expert/threadApi';
import { TakeoverDialog } from '@/features/expert/TakeoverDialog';
import { cn } from '@/lib/utils';
import { ClampedText, ExpertContextView, ImageCaseCard } from '@/features/expert/ExpertContextView';
import ExpertThreadPanel from '@/features/expert/ExpertThreadPanel';
import { assignmentView, type TimelineCase } from '@/features/expert/thread';
import { useAuth } from '@/context/AuthContext';
import { canHandleCases } from '@/lib/roles';
import { parseTop3 } from '@/features/expert/top3';
import { THREADS_CHANGED_EVENT } from '@/features/expert/useUnreadThreads';
import ExpertThreadsTab from '@/features/admin/escalations/ExpertThreadsTab';
import { hideMedicineUrls } from '@/features/expert/medicineLinks';
import { MedicinePicker } from '@/features/expert/MedicinePicker';
import { plainText } from '@/features/expert/plainText';
import ExpertVerdictPicker, { type ExpertVerdict, type OtherDisease } from '@/features/admin/escalations/ExpertVerdictPicker';

const VERDICT_BADGE: Record<ExpertVerdict, { label: string; className: string }> = {
  CORRECT: { label: 'Model đúng', className: 'border-status-ok/40 bg-status-ok-bg text-status-ok' },
  INCORRECT: { label: 'Model sai', className: 'border-destructive/40 bg-status-uncertain-bg text-status-uncertain' },
  INCONCLUSIVE: { label: 'Chưa kết luận', className: 'border-status-confusion/40 bg-status-confusion-bg text-status-confusion' },
};

type AdminEscalationsTab = 'threads' | 'diagnoses' | 'plan_approvals';
type PlanFilter = 'ALL' | 'PENDING' | 'APPROVED' | 'MODIFIED' | 'REJECTED';

function statusBadgeMeta(status: PlanApprovalStatus): { label: string; className: string } {
  switch (status) {
    case 'APPROVED':
      return { label: 'Đã phê duyệt', className: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800/60' };
    case 'MODIFIED':
      return { label: 'Đã điều chỉnh', className: 'bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border-sky-300 dark:border-sky-800/60' };
    case 'REJECTED':
      return { label: 'Đã từ chối', className: 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 border-red-300 dark:border-red-800/60' };
    default:
      return { label: 'Chờ Kỹ sư duyệt', className: 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-800/60' };
  }
}

export const AdminEscalationsPage: React.FC = () => {
  const [activeTabState, setActiveTab] = useState<AdminEscalationsTab | null>(null);
  // TASK-44: lọc theo cặp nhầm lẫn từ tab Nhận diện ảnh (?predicted_class=..&expert_disease_id=..&verdict=..)
  const [searchParams, setSearchParams] = useSearchParams();
  const filterPredicted = searchParams.get('predicted_class');
  const filterExpertDisease = searchParams.get('expert_disease_id');
  const filterVerdict = searchParams.get('verdict');
  const hasCaseFilter = !!(filterPredicted || filterExpertDisease || filterVerdict);
  // Mở từ tab Nhận diện ảnh kèm bộ lọc thì vào thẳng danh sách ca khám
  const activeTab = activeTabState ?? (hasCaseFilter ? 'diagnoses' : 'threads');

  // Tab 1: Ca khám ảnh cần thẩm định (DiagnosisRecords)
  const [escalations, setEscalations] = useState<EscalationItem[]>([]);
  const [loadingEscalations, setLoadingEscalations] = useState<boolean>(false);
  const [selectedEscalation, setSelectedEscalation] = useState<EscalationItem | null>(null);
  const [expertNoteInput, setExpertNoteInput] = useState<string>('');
  const [reviewSubmitting, setReviewSubmitting] = useState<boolean>(false);
  const [verdictInput, setVerdictInput] = useState<ExpertVerdict | null>(null);
  const [verdictDiseaseId, setVerdictDiseaseId] = useState<number | null>(null);
  const [verdictOther, setVerdictOther] = useState<OtherDisease | null>(null);
  const [verdictError, setVerdictError] = useState<string | null>(null);

  // Tab 2: Phác đồ AI Lavi chờ duyệt (TASK-36 / DAY27 HITL)
  const [planFilter, setPlanFilter] = useState<PlanFilter>('ALL');
  const [planApprovals, setPlanApprovals] = useState<PlanApprovalItem[]>([]);
  const [pendingPlanCount, setPendingPlanCount] = useState<number>(0);
  const [loadingPlans, setLoadingPlans] = useState<boolean>(false);
  const [selectedPlan, setSelectedPlan] = useState<PlanApprovalItem | null>(null);
  const [decisionStatus, setDecisionStatus] = useState<'APPROVED' | 'MODIFIED' | 'REJECTED'>('APPROVED');
  const [reviewerNotesInput, setReviewerNotesInput] = useState<string>('');
  const [revisedAnswerInput, setRevisedAnswerInput] = useState<string>('');
  const [planSubmitting, setPlanSubmitting] = useState<boolean>(false);

  const fetchEscalations = useCallback(async () => {
    try {
      setLoadingEscalations(true);
      const params: Record<string, string> = {};
      if (filterPredicted) params.predicted_class = filterPredicted;
      if (filterExpertDisease) params.expert_disease_id = filterExpertDisease;
      if (filterVerdict) params.verdict = filterVerdict;
      const res = await apiClient.get<EscalationItem[]>('/diagnose/escalations', { params });
      setEscalations(res.data || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoadingEscalations(false);
    }
  }, [filterPredicted, filterExpertDisease, filterVerdict]);

  const fetchPlanApprovals = useCallback(async (filter: PlanFilter = planFilter) => {
    try {
      setLoadingPlans(true);
      const res = await fetchAdminPlanApprovals(filter);
      setPlanApprovals(res.items || []);
      setPendingPlanCount(res.pending_count ?? 0);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoadingPlans(false);
    }
  }, [planFilter]);

  useEffect(() => {
    fetchEscalations();
    fetchPlanApprovals('ALL');
  }, [fetchEscalations]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fetchPlanApprovals(planFilter);
  }, [planFilter, fetchPlanApprovals]);

  // Ca đang do chuyên gia khác giữ: hỏi "nhận lại ca?" rồi gửi lại cùng nội dung với take_over
  const [reviewTakeover, setReviewTakeover] = useState<{ name: string; kind: 'diagnosis' | 'plan' } | null>(null);

  // Chỉ người đang giữ ca mới thấy ô kết luận / duyệt; khung chat trong hộp báo lên sau khi nhận ca
  const [canAct, setCanAct] = useState(false);
  const [hideChat, setHideChat] = useState(false);
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const onThreadStatus = useCallback((info: { canAct: boolean }) => setCanAct(info.canAct), []);

  const handleSaveExpertReview = async (takeOver = false) => {
    if (!selectedEscalation || !expertNoteInput.trim()) {
      toast.error('Vui lòng nhập kết luận và hướng dẫn điều trị của chuyên gia.');
      return;
    }
    const other = verdictInput === 'INCORRECT' ? verdictOther : null;
    if (other && !(other.plant.trim() && other.disease.trim())) {
      setVerdictError('Vui lòng nhập đủ tên cây và tên bệnh.');
      return;
    }
    if (verdictInput === 'INCORRECT' && !other && !verdictDiseaseId) {
      setVerdictError('Model sai: vui lòng chọn bệnh đúng.');
      return;
    }
    setVerdictError(null);

    try {
      setReviewSubmitting(true);
      const res = await apiClient.patch(`/diagnose/${selectedEscalation.id}/expert-review`, {
        expert_notes: expertNoteInput.trim(),
        // Không chọn kết luận thì không gửi: backend giữ kết luận cũ (client cũ vẫn chạy như trước).
        ...(verdictInput
          ? {
              expert_verdict: verdictInput,
              expert_disease_id: verdictInput === 'INCORRECT' && !other ? verdictDiseaseId : null,
              ...(other ? { expert_other_disease: other.disease.trim(), expert_other_plant: other.plant.trim() } : {}),
            }
          : {}),
        ...(takeOver ? { take_over: true } : {}),
      });

      setEscalations((prev) =>
        prev.map((e) =>
          e.id === selectedEscalation.id
            ? {
                ...e,
                expertNotes: res.data.expert_notes,
                expertReviewedAt: res.data.expert_reviewed_at,
                expertVerdict: res.data.expert_verdict ?? e.expertVerdict,
                expertDiseaseId: res.data.expert_disease_id ?? null,
              }
            : e
        )
      );

      // Tên bệnh chuyên gia vừa chọn hoặc tự nhập do máy chủ ghép, tải lại cho đúng
      void fetchEscalations();
      setSelectedEscalation(null);
      setExpertNoteInput('');
      window.dispatchEvent(new Event(THREADS_CHANGED_EVENT));
      toast.success('Đã gửi phản hồi phác đồ điều trị của chuyên gia tới nông dân.');
    } catch (err) {
      const holder = assignedElsewhereName(err);
      if (holder) setReviewTakeover({ name: holder, kind: 'diagnosis' });
      else toast.error(getErrorMessage(err));
    } finally {
      setReviewSubmitting(false);
    }
  };

  const openEscalation = (item: EscalationItem) => {
    setCanAct(false);
    setHideChat(false);
    setSelectedEscalation(item);
    setExpertNoteInput(item.expertNotes || '');
    setVerdictInput(item.expertVerdict ?? null);
    setVerdictDiseaseId(item.expertDiseaseId ?? null);
    setVerdictOther(item.expertOtherDisease ? { plant: item.expertOtherPlant ?? '', disease: item.expertOtherDisease } : null);
    setVerdictError(null);
  };

  /** Mở ca từ danh sách chung: tải lại đúng ca đó để chắc chắn là bản mới nhất. */
  const openThread = async (item: TimelineCase) => {
    // Mở từ trang chat: đoạn chat đã ở ngay phía sau, hộp chỉ còn phần xử lý. Ca người khác giữ thì chỉ xem.
    const mine = canHandleCases(user?.role) && assignmentView(item.assigned_expert_id, item.assigned_expert_name, user?.id).state !== 'other';
    try {
      if (item.diagnosis_id) {
        const res = await apiClient.get<EscalationItem[]>('/diagnose/escalations', { params: { id: item.diagnosis_id } });
        if (res.data[0]) openEscalation(res.data[0]);
      } else if (item.approval_id) {
        const res = await fetchAdminPlanApprovals(undefined, item.approval_id);
        if (res.items[0]) handleOpenPlanModal(res.items[0]);
      }
      if (mine) {
        setHideChat(true);
        setCanAct(true);
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleOpenPlanModal = (item: PlanApprovalItem) => {
    setCanAct(false);
    setHideChat(false);
    setSelectedPlan(item);
    setDecisionStatus(item.status === 'MODIFIED' || item.status === 'REJECTED' ? item.status : 'APPROVED');
    setReviewerNotesInput(item.reviewer_notes || '');
    setRevisedAnswerInput(
      item.revised_answer || item.draft_answer.replace(/^\[DRAFT_RECOMMENDATION\]\s*/i, '')
    );
  };

  const handleSubmitPlanDecision = async (takeOver = false) => {
    if (!selectedPlan) return;
    if (decisionStatus === 'MODIFIED' && !revisedAnswerInput.trim()) {
      toast.error('Vui lòng nhập nội dung phác đồ đã điều chỉnh.');
      return;
    }
    if (decisionStatus === 'REJECTED' && !reviewerNotesInput.trim()) {
      toast.error('Vui lòng ghi rõ lý do từ chối và khuyến cáo thay thế an toàn.');
      return;
    }

    try {
      setPlanSubmitting(true);
      const updated = await reviewPlanApproval(selectedPlan.id, {
        status: decisionStatus,
        reviewer_notes: reviewerNotesInput.trim() || null,
        revised_answer: decisionStatus === 'MODIFIED' ? revisedAnswerInput.trim() : null,
        ...(takeOver ? { take_over: true } : {}),
      });
      setPlanApprovals((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      if (selectedPlan.status === 'PENDING') {
        setPendingPlanCount((c) => Math.max(0, c - 1));
      }
      setSelectedPlan(null);
      window.dispatchEvent(new Event(THREADS_CHANGED_EVENT));
      toast.success('Đã lưu quyết định thẩm định HITL và cập nhật ngay tới nông dân.');
    } catch (err) {
      const holder = assignedElsewhereName(err);
      if (holder) {
        setReviewTakeover({ name: holder, kind: 'plan' });
        return;
      }
      toast.error(getErrorMessage(err));
      // Nếu 409 Conflict (phiếu vừa được kỹ sư khác duyệt đồng thời), tải lại danh sách mới nhất
      fetchPlanApprovals(planFilter);
    } finally {
      setPlanSubmitting(false);
    }
  };

  return (
    <div className={cn('space-y-4', activeTab !== 'threads' && 'mx-auto max-w-7xl p-3 sm:p-5 lg:p-6')}>
      {/* Trang chat không có tiêu đề hay bảng kê (UAT 21/12: cho gọn). Bảng kê chỉ còn cho link lọc từ trang Nhận diện ảnh. */}
      {activeTab !== 'threads' && (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          {activeTab === 'diagnoses' ? 'Bảng kê ca khám ảnh' : 'Bảng kê câu trả lời của Lavi chờ duyệt'}
        </h1>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5" onClick={() => setActiveTab('threads')}>
              <ArrowLeft className="h-4 w-4" /> Về danh sách nông dân
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-9 w-9"
              aria-label="Tải lại"
              title="Tải lại"
              disabled={loadingEscalations || loadingPlans}
              onClick={() => {
                fetchEscalations();
                fetchPlanApprovals(planFilter);
              }}
            >
              <RefreshCw className={cn('h-4 w-4', (loadingEscalations || loadingPlans) && 'animate-spin')} />
            </Button>
          </div>
      </div>
      )}

      {activeTab === 'threads' && <ExpertThreadsTab onConclude={(item) => void openThread(item)} />}

      {/* TAB 1: CA KHÁM ẢNH */}
      {activeTab === 'diagnoses' && (
        <div className="space-y-4">
          {hasCaseFilter && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
              <Filter className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span>
                Đang lọc các ca chuyên gia đã kết luận
                {filterPredicted && (
                  <>
                    {' '}· model đoán <strong className="font-mono">{filterPredicted}</strong>
                  </>
                )}
                {filterExpertDisease && (
                  <>
                    {' '}· bệnh đúng{' '}
                    <strong>{escalations[0]?.expertDiseaseName ?? `#${filterExpertDisease}`}</strong>
                  </>
                )}
                {filterVerdict && <> · kết luận <strong>{filterVerdict}</strong></>}
              </span>
              <button
                type="button"
                onClick={() => setSearchParams({})}
                className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-semibold text-primary hover:underline"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" /> Bỏ lọc
              </button>
            </div>
          )}

          <div className="pb-2">
            <h3 className="text-base font-bold text-foreground">
              Ca bệnh có yêu cầu Bác sĩ Cây trồng thẩm định
            </h3>
            <p className="text-xs text-muted-foreground">
              Các ca chẩn đoán có độ bất định cao (IsUncertain = true) hoặc nông dân bấm nút &quot;Nhờ chuyên gia&quot;.
            </p>
          </div>

          {loadingEscalations ? (
            <div className="space-y-3">
              {[1, 2].map((i) => (
                <div key={i} className="h-36 rounded-xl bg-card border border-border p-4 animate-pulse" />
              ))}
            </div>
          ) : escalations.length === 0 ? (
            <div className="p-12 text-center bg-card border border-border rounded-xl">
              <CheckCircle2 className="w-12 h-12 mx-auto text-emerald-600 dark:text-emerald-400 mb-2" />
              <h4 className="text-base font-bold text-foreground">Không có ca bệnh nào tồn đọng</h4>
              <p className="text-xs text-muted-foreground mt-1">
                Tất cả các ca khám lá của nông dân đều đã được AI nhận diện ổn định hoặc chuyên gia đã xử lý xong.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {escalations.map((item) => (
                <Card key={item.id} className="border-border bg-card shadow-xs flex flex-col justify-between">
                  <CardHeader className="p-4 pb-2 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <Badge variant="outline" className="bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-800/60 text-xs">
                        {item.plantName} – {item.diseaseName}
                      </Badge>
                      <span className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 text-[11px] text-muted-foreground">
                        {item.expertVerdict && VERDICT_BADGE[item.expertVerdict] && (
                          <span className={cn('rounded-full border px-1.5 py-px text-[10px] font-semibold', VERDICT_BADGE[item.expertVerdict].className)}>
                            {VERDICT_BADGE[item.expertVerdict].label}
                            {item.expertVerdict === 'INCORRECT' && item.expertDiseaseName ? ` → ${item.expertDiseaseName}` : ''}
                          </span>
                        )}
                        {new Date(item.createdAt).toLocaleDateString('vi-VN')}
                      </span>
                    </div>

                    <CardTitle className="text-sm font-bold text-foreground pt-1">
                      Nông dân: {item.userName} {item.userPhone ? `(${item.userPhone})` : ''}
                    </CardTitle>
                  </CardHeader>

                  <CardContent className="p-4 pt-1 space-y-3 text-xs">
                    {item.notes && (
                      <div className="bg-muted/30 p-2.5 rounded-lg border border-border/60">
                        <span className="font-semibold text-foreground block mb-0.5">Mô tả từ nông dân:</span>
                        <p className="text-muted-foreground italic">&quot;{item.notes}&quot;</p>
                      </div>
                    )}

                    <div className="flex gap-2">
                      {item.originalImageUrl && (
                        <div className="w-20 h-20 rounded-md border border-border overflow-hidden shrink-0">
                          <img
                            src={item.originalImageUrl}
                            alt="Ảnh lá"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      {item.gradCamImageUrl && (
                        <div className="w-20 h-20 rounded-md border border-border overflow-hidden shrink-0">
                          <img
                            src={item.gradCamImageUrl}
                            alt="Grad-CAM"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div className="flex-1 text-[11px] space-y-1">
                        <div>Độ tin cậy AI: <strong>{formatConfidence(item.confidence)}</strong></div>
                        {item.expertNotes ? (
                          <div className="text-emerald-800 dark:text-emerald-300 font-medium bg-emerald-50 dark:bg-emerald-950/40 p-1.5 rounded border border-emerald-200 dark:border-emerald-800/60 line-clamp-2">
                            BS: {hideMedicineUrls(item.expertNotes)}
                          </div>
                        ) : (
                          <div className="text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 p-1.5 rounded border border-amber-200 dark:border-amber-800/60">
                            Chờ bác sĩ phản hồi phác đồ...
                          </div>
                        )}
                      </div>
                    </div>

                    <Button
                      size="sm"
                      className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-xs mt-2"
                      onClick={() => openEscalation(item)}
                    >
                      {!canHandleCases(user?.role) ? 'Xem ca' : item.expertNotes ? 'Cập nhật phác đồ điều trị' : 'Thẩm định & Viết phác đồ'}
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PHÁC ĐỒ AI LAVI CHỜ DUYỆT (HITL AUDIT WORKFLOW — TASK-36 / DAY27) */}
      {activeTab === 'plan_approvals' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-foreground">
                Hàng đợi phê duyệt phác đồ dự kiến của AI Lavi (Human-in-the-Loop)
              </h3>
              <p className="text-xs text-muted-foreground">
                Nông dân bấm &quot;Hỏi chuyên gia&quot; ngay trên câu trả lời của Lavi. Mọi thao tác đều ghi nhật ký kiểm toán.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(['ALL', 'PENDING', 'APPROVED', 'MODIFIED', 'REJECTED'] as PlanFilter[]).map((st) => (
                <Button
                  key={st}
                  size="sm"
                  variant={planFilter === st ? 'default' : 'outline'}
                  onClick={() => setPlanFilter(st)}
                  className="h-7 px-2.5 text-[11px]"
                >
                  {st === 'ALL'
                    ? 'Tất cả'
                    : st === 'PENDING'
                    ? 'Chờ duyệt'
                    : st === 'APPROVED'
                    ? 'Đã duyệt'
                    : st === 'MODIFIED'
                    ? 'Đã chỉnh sửa'
                    : 'Đã từ chối'}
                </Button>
              ))}
            </div>
          </div>

          {loadingPlans ? (
            <div className="space-y-3">
              {[1, 2].map((i) => (
                <div key={i} className="h-40 rounded-xl bg-card border border-border p-4 animate-pulse" />
              ))}
            </div>
          ) : planApprovals.length === 0 ? (
            <div className="p-12 text-center bg-card border border-border rounded-xl">
              <ShieldCheck className="w-12 h-12 mx-auto text-emerald-600 dark:text-emerald-400 mb-2" />
              <h4 className="text-base font-bold text-foreground">Chưa có phiếu phác đồ nào trong bộ lọc này</h4>
              <p className="text-xs text-muted-foreground mt-1">
                Khi nông dân yêu cầu xác nhận phác đồ từ khung chat Lavi, phiếu sẽ xuất hiện tại đây.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {planApprovals.map((plan) => {
                const badge = statusBadgeMeta(plan.status);
                return (
                  <Card key={plan.id} className="border-border bg-card shadow-xs flex flex-col">
                    <CardHeader className="p-4 pb-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <Badge variant="outline" className={cn('text-xs', badge.className)}>
                          {badge.label}
                        </Badge>
                        <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {new Date(plan.created_at).toLocaleString('vi-VN')}
                        </span>
                      </div>
                      <CardTitle className="text-sm font-bold text-foreground pt-0.5">
                        Nông dân: {plan.farmer_name || 'Tài khoản Lavitree'}
                        {plan.farmer_phone ? ` (${plan.farmer_phone})` : ''}
                      </CardTitle>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        {plan.disease_name_vi && (
                          <Badge variant="secondary" className="text-[10px]">
                            {plan.disease_name_vi}
                          </Badge>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          Thu hoạch:{' '}
                          <strong>
                            {plan.harvest_days_left === null || plan.harvest_days_left === undefined
                              ? 'Chưa rõ (PHI nghiêm ngặt)'
                              : `${plan.harvest_days_left} ngày`}
                          </strong>
                        </span>
                        {plan.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                            {plan.location}
                          </span>
                        )}
                      </div>
                    </CardHeader>

                    <CardContent className="flex flex-1 flex-col gap-3 p-4 pt-1 text-xs">
                      <div className="bg-muted/30 p-2.5 rounded-lg border border-border/60">
                        <span className="font-semibold text-foreground block mb-0.5">Câu hỏi nông dân:</span>
                        <p className="text-foreground/90">{plan.user_question}</p>
                      </div>

                      <div className="bg-amber-50/50 dark:bg-amber-950/20 p-2.5 rounded-lg border border-amber-200/70 dark:border-amber-900">
                        <span className="font-semibold text-amber-900 dark:text-amber-300 block mb-0.5">
                          Phác đồ dự kiến của AI Lavi:
                        </span>
                        <p className="text-foreground/85 whitespace-pre-wrap line-clamp-5">
                          {plan.draft_answer.replace(/^\[DRAFT_RECOMMENDATION\]\s*/i, '')}
                        </p>
                      </div>

                      {plan.reviewer_notes && (
                        <div className="bg-emerald-50/70 dark:bg-emerald-950/20 p-2.5 rounded-lg border border-emerald-200/70 dark:border-emerald-800/60">
                          <span className="font-semibold text-emerald-900 dark:text-emerald-300 block mb-0.5">
                            Phản hồi của {plan.reviewed_by_name || 'Kỹ sư'}:
                          </span>
                          <p className="text-foreground/90">{plan.reviewer_notes}</p>
                        </div>
                      )}

                      <Button
                        size="sm"
                        variant={plan.status === 'PENDING' ? 'default' : 'outline'}
                        className={cn(
                          'mt-auto w-full font-semibold text-xs',
                          plan.status === 'PENDING' && 'bg-emerald-700 hover:bg-emerald-800 text-white'
                        )}
                        onClick={() => handleOpenPlanModal(plan)}
                      >
                        {plan.status === 'PENDING' && canHandleCases(user?.role) ? 'Xem & Phê duyệt phác đồ (HITL)' : 'Xem chi tiết & Audit Trail'}
                      </Button>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* DIALOG THẨM ĐỊNH CA BỆNH KHÓ (TAB 1) */}
      <Dialog
        open={!!selectedEscalation}
        onOpenChange={(open) => {
          if (open || reviewTakeover || reviewSubmitting) return;
          // Đang viết dở thì hỏi trước khi đóng, tránh mất kết luận vì lỡ bấm ra ngoài hoặc Esc
          const dirty =
            expertNoteInput.trim() !== (selectedEscalation?.expertNotes ?? '').trim() ||
            (verdictInput ?? null) !== (selectedEscalation?.expertVerdict ?? null) ||
            (verdictOther?.disease ?? '') !== (selectedEscalation?.expertOtherDisease ?? '') ||
            (verdictOther?.plant ?? '') !== (selectedEscalation?.expertOtherPlant ?? '');
          if (dirty && !window.confirm('Bỏ phần kết luận đang viết dở?')) return;
          setSelectedEscalation(null);
        }}
      >
        <DialogContent className="max-h-[94vh] w-[96vw] overflow-y-auto sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold">
              {canHandleCases(user?.role) ? 'Kết luận ca khám' : 'Xem ca khám'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Ca bệnh: {selectedEscalation?.plantName} – {selectedEscalation?.diseaseName}
            </DialogDescription>
          </DialogHeader>

          {selectedEscalation && (
            <div className="grid gap-5 py-2 text-sm md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
              {/* Trái: ảnh và thông tin ca, đứng yên khi cuộn. Phải: kết luận rồi tới trao đổi */}
              <div className="min-w-0 space-y-3.5 md:sticky md:top-0 md:self-start">
              <div className="bg-muted/40 p-3 rounded-lg border border-border space-y-1">
                <div>Nông dân: <strong>{selectedEscalation.userName}</strong> ({selectedEscalation.userPhone || 'Không có SĐT'})</div>
              </div>
              <ImageCaseCard
                image={{
                  diagnosis_id: selectedEscalation.id,
                  image_url: selectedEscalation.originalImageUrl ?? '',
                  plant_name: selectedEscalation.plantName,
                  disease_name: selectedEscalation.diseaseName,
                  class_code: selectedEscalation.classCode,
                  confidence: selectedEscalation.confidence,
                  is_uncertain: Boolean(selectedEscalation.isUncertain),
                  top3: parseTop3(selectedEscalation.top3Json),
                  notes: selectedEscalation.notes,
                  diagnosed_at: selectedEscalation.createdAt,
                }}
              />
              </div>

              <div className="min-w-0 space-y-3.5">
              {canAct && <><ExpertVerdictPicker
                predictedClassCode={selectedEscalation.classCode}
                predictedLabel={`${selectedEscalation.diseaseName} · ${formatConfidence(selectedEscalation.confidence)}`}
                verdict={verdictInput}
                diseaseId={verdictDiseaseId}
                onVerdictChange={(v) => {
                  setVerdictInput(v);
                  setVerdictError(null);
                  if (v !== 'INCORRECT') {
                    setVerdictDiseaseId(null);
                    setVerdictOther(null);
                  }
                }}
                other={verdictOther}
                onOtherChange={(next) => {
                  setVerdictOther(next);
                  if (next) setVerdictDiseaseId(null);
                  setVerdictError(null);
                }}
                onDiseaseChange={(id) => {
                  setVerdictDiseaseId(id);
                  setVerdictError(null);
                }}
                diseaseError={verdictError}
              />

              <div>
                <label className="font-semibold block mb-1">
                  Kết luận và cách xử lý gửi nông dân *
                </label>
                <Textarea
                  rows={7}
                  placeholder="Ghi rõ phác đồ xử lý: cách ly, tỉa cành tiêu hủy, loại thuốc sinh học/hóa học nên dùng kèm liều lượng và thời gian phun..."
                  value={expertNoteInput}
                  onChange={(e) => setExpertNoteInput(e.target.value)}
                  className="mb-2 text-sm"
                />
                <MedicinePicker value={expertNoteInput} onChange={setExpertNoteInput} />
              </div></>}
              {!hideChat && <ExpertThreadPanel target={{ diagnosisId: selectedEscalation.id }} onStatusChange={onThreadStatus} />}
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setSelectedEscalation(null)}>
              Đóng
            </Button>
            {canAct && (
              <Button
                size="sm"
                disabled={reviewSubmitting}
                onClick={() => void handleSaveExpertReview()}
                className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold"
              >
                {reviewSubmitting ? 'Đang gửi...' : 'Gửi kết luận'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIALOG PHÊ DUYỆT PHÁC ĐỒ AI LAVI (TAB 2 - HITL + AUDIT TRAIL) */}
      <Dialog
        open={!!selectedPlan}
        onOpenChange={(open) => {
          if (open || reviewTakeover || planSubmitting) return;
          const original = selectedPlan?.revised_answer || selectedPlan?.draft_answer.replace(/^\[DRAFT_RECOMMENDATION\]\s*/i, '') || '';
          const dirty =
            reviewerNotesInput.trim() !== (selectedPlan?.reviewer_notes ?? '').trim() ||
            revisedAnswerInput.trim() !== original.trim();
          if (dirty && !window.confirm('Bỏ phần duyệt đang viết dở?')) return;
          setSelectedPlan(null);
        }}
      >
        <DialogContent className="max-h-[94vh] w-[96vw] overflow-y-auto sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <FileCheck2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <span>{canHandleCases(user?.role) ? 'Phê duyệt Phác đồ AI Lavi (Human-in-the-Loop)' : 'Xem câu trả lời của Lavi chờ duyệt'}</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Nông dân: {selectedPlan?.farmer_name || 'Nông dân'} · Thu hoạch còn:{' '}
              {selectedPlan?.harvest_days_left === null || selectedPlan?.harvest_days_left === undefined
                ? 'Chưa rõ'
                : `${selectedPlan.harvest_days_left} ngày`}
              {isAdmin && selectedPlan?.trace_id && (
                <>
                  {' · Trace: '}
                  <Link
                    to={`/admin/traces/${encodeURIComponent(selectedPlan.trace_id)}`}
                    className="font-mono text-primary hover:underline"
                  >
                    {selectedPlan.trace_id}
                  </Link>
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {selectedPlan && (
            <div className="grid gap-5 py-2 text-sm md:grid-cols-2">
              <div className="min-w-0 space-y-4">
              {selectedPlan.context &&
                (selectedPlan.context.farmer_reason || selectedPlan.context.lavi_reasons.length > 0 || selectedPlan.farmer_notes) && (
                  <div className="space-y-1 rounded-lg border border-primary/30 bg-primary/5 p-3">
                    <div className="font-semibold text-foreground">Vì sao gửi</div>
                    {selectedPlan.context.farmer_reason && <p>Nông dân: {selectedPlan.context.farmer_reason.text}</p>}
                    {selectedPlan.context.lavi_reasons.map((r) => (
                      <p key={r.code}>{r.text}</p>
                    ))}
                    {selectedPlan.farmer_notes && <p className="break-words">Nói thêm: {selectedPlan.farmer_notes}</p>}
                  </div>
                )}

              <div className="bg-muted/40 p-3 rounded-lg border border-border space-y-1.5">
                <div className="font-semibold text-foreground">Câu hỏi của nông dân:</div>
                <p className="break-words">{selectedPlan.user_question}</p>
              </div>

              {selectedPlan.context && <ExpertContextView context={selectedPlan.context} />}

              <div className="bg-amber-50/60 dark:bg-amber-950/20 p-3 rounded-lg border border-amber-200/80 dark:border-amber-800/60 space-y-1.5">
                <div className="font-semibold text-amber-900 dark:text-amber-300">Phác đồ nháp AI Lavi đề xuất:</div>
                <ClampedText text={plainText(selectedPlan.draft_answer)} />
              </div>

              {selectedPlan.status !== 'PENDING' && (
                <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">Quyết định đầu tiên:</span>
                    <Badge variant="outline" className={cn('text-[11px]', statusBadgeMeta(selectedPlan.status).className)}>
                      {statusBadgeMeta(selectedPlan.status).label}
                    </Badge>
                    <span className="text-muted-foreground">{canHandleCases(user?.role) && 'Muốn đổi thì gửi kết luận mới ở khung trao đổi.'}</span>
                  </div>
                  {selectedPlan.revised_answer && (
                    <div className="rounded-md border border-border bg-card p-2.5">
                      <span className="mb-1 block font-semibold">Phác đồ chính thức sau điều chỉnh:</span>
                      <ClampedText text={plainText(selectedPlan.revised_answer)} />
                    </div>
                  )}
                  {selectedPlan.reviewer_notes && (
                    <p className="text-foreground/90">
                      <strong>Ghi chú của {selectedPlan.reviewed_by_name || 'Kỹ sư'}:</strong> {selectedPlan.reviewer_notes}
                    </p>
                  )}
                </div>
              )}

              {/* Nhật ký kiểm toán Audit Trail */}
              {selectedPlan.audit_log && selectedPlan.audit_log.length > 0 && (
                <details className="rounded-lg border border-border p-3 text-xs">
                  <summary className="cursor-pointer font-semibold text-foreground">Nhật ký duyệt ({selectedPlan.audit_log.length})</summary>
                  <div className="mt-2 space-y-1.5">
                    {selectedPlan.audit_log.map((entry, idx) => (
                      <div key={idx} className="flex items-start justify-between gap-2 bg-muted/30 px-2.5 py-1.5 rounded border border-border/60 text-[11px]">
                        <div>
                          <span className="font-semibold">{entry.action}</span> · {entry.actor_name} ({entry.actor_role})
                          {entry.note && <p className="text-muted-foreground mt-0.5">{entry.note}</p>}
                        </div>
                        <span className="text-muted-foreground shrink-0">
                          {new Date(entry.at).toLocaleString('vi-VN')}
                        </span>
                      </div>
                    ))}
                  </div>
                </details>
              )}

              </div>
              <div className="min-w-0 space-y-4">
              {!(hideChat && selectedPlan.status === 'PENDING') && (
                <ExpertThreadPanel target={{ approvalId: selectedPlan.id }} allowConclusion={selectedPlan.status !== 'PENDING'} onStatusChange={onThreadStatus} />
              )}

              {selectedPlan.status === 'PENDING' ? canAct && (
                <>
                  {/* Chọn hành động HITL */}
                  <div className="space-y-1.5">
                    <label className="font-semibold block">Quyết định của Kỹ sư BVTV:</label>
                    <div className="grid grid-cols-3 gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={decisionStatus === 'APPROVED' ? 'default' : 'outline'}
                        onClick={() => setDecisionStatus('APPROVED')}
                        className={cn(
                          'text-xs gap-1',
                          decisionStatus === 'APPROVED' && 'bg-emerald-700 hover:bg-emerald-800 text-white'
                        )}
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Phê duyệt</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={decisionStatus === 'MODIFIED' ? 'default' : 'outline'}
                        onClick={() => setDecisionStatus('MODIFIED')}
                        className={cn(
                          'text-xs gap-1',
                          decisionStatus === 'MODIFIED' && 'bg-sky-700 hover:bg-sky-800 text-white'
                        )}
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                        <span>Điều chỉnh</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={decisionStatus === 'REJECTED' ? 'default' : 'outline'}
                        onClick={() => setDecisionStatus('REJECTED')}
                        className={cn(
                          'text-xs gap-1',
                          decisionStatus === 'REJECTED' && 'bg-red-700 hover:bg-red-800 text-white'
                        )}
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>Từ chối</span>
                      </Button>
                    </div>
                  </div>

                  {decisionStatus === 'MODIFIED' && (
                    <div>
                      <label className="font-semibold block mb-1">
                        Nội dung phác đồ chính thức sau khi Kỹ sư chỉnh sửa *
                      </label>
                      <Textarea
                        rows={5}
                        value={revisedAnswerInput}
                        onChange={(e) => setRevisedAnswerInput(e.target.value)}
                        placeholder="Nhập phác đồ điều trị chuẩn đã chỉnh sửa liều lượng / thời gian cách ly PHI..."
                        className="text-xs"
                      />
                    </div>
                  )}

                  <div>
                    <label className="font-semibold block mb-1">
                      Ghi chú / Khuyến cáo của Kỹ sư {decisionStatus === 'REJECTED' ? '*' : '(tùy chọn)'}
                    </label>
                    <Textarea
                      rows={3}
                      value={reviewerNotesInput}
                      onChange={(e) => setReviewerNotesInput(e.target.value)}
                      placeholder="Ghi chú kiểm tra PHI, thời tiết, hướng dẫn theo dõi sau 3-5 ngày..."
                      className="text-xs"
                    />
                  </div>
                </>
              ) : null}

              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setSelectedPlan(null)}>
              Đóng
            </Button>
            {selectedPlan?.status === 'PENDING' && canAct && (
              <Button
                size="sm"
                disabled={planSubmitting}
                onClick={() => void handleSubmitPlanDecision()}
                className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold"
              >
                {planSubmitting ? 'Đang lưu...' : 'Xác nhận & Lưu Audit Trail'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <TakeoverDialog
        holder={reviewTakeover?.name ?? null}
        confirmLabel="Nhận lại ca và gửi"
        busy={reviewSubmitting || planSubmitting}
        onCancel={() => setReviewTakeover(null)}
        onConfirm={() => {
          const kind = reviewTakeover?.kind;
          setReviewTakeover(null);
          if (kind === 'diagnosis') void handleSaveExpertReview(true);
          else if (kind === 'plan') void handleSubmitPlanDecision(true);
        }}
      />
    </div>
  );
};

export default AdminEscalationsPage;
