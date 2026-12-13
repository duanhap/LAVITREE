import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarCheck2,
  GripVertical,
  LogIn,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CarePlanCard } from './CarePlanCard';
import { CarePlanEditor } from './CarePlanEditor';
import { CarePlanHistoryDialog } from './CarePlanHistoryDialog';
import { CareScheduleDialog } from './CareScheduleDialog';
import { CarePlanProposalCard } from './CarePlanActionCards';
import type {
  ApplyCarePlanProposalResponse,
  CarePlan,
  CarePlanDiseaseOption,
  CarePlanMedicineOption,
  CarePlanPlantOption,
  CarePlanProposal,
  CarePlanStep,
  CreateCarePlanPayload,
  CreateCarePlanStepPayload,
  UpdateCarePlanPayload,
} from './types';

interface CarePlanPanelProps {
  isAuthenticated: boolean;
  plans: CarePlan[];
  proposals: CarePlanProposal[];
  loading: boolean;
  activePlanId: string | null;
  activeStepId?: string | null;
  plants: CarePlanPlantOption[];
  diseases: CarePlanDiseaseOption[];
  medicines: CarePlanMedicineOption[];
  onRefresh: () => void;
  onSelectPlanForChat: (plan: CarePlan | null) => void;
  onSelectStepForChat: (plan: CarePlan, step: CarePlanStep) => void;
  onCreatePlan: (payload: CreateCarePlanPayload) => Promise<CarePlan>;
  onUpdatePlan: (id: string, payload: UpdateCarePlanPayload) => Promise<CarePlan>;
  onDeletePlan: (id: string) => Promise<void>;
  onAddStep: (planId: string, payload: CreateCarePlanStepPayload) => Promise<CarePlan>;
  onToggleStep: (planId: string, step: CarePlanStep) => Promise<void>;
  onDeleteStep: (planId: string, stepId: string) => Promise<CarePlan>;
  onApplyProposal: (proposalId: string) => Promise<ApplyCarePlanProposalResponse>;
  onDismissProposal: (proposalId: string) => Promise<unknown>;
  onUndoRevision: (planId: string, revisionId: string) => Promise<CarePlan | null>;
  onAskRepropose?: (planId: string | null, summary: string, errorDetail: string) => void;
}

export const CarePlanPanel: React.FC<CarePlanPanelProps> = ({
  isAuthenticated,
  plans,
  proposals,
  loading,
  activePlanId,
  activeStepId,
  plants,
  diseases,
  medicines,
  onRefresh,
  onSelectPlanForChat,
  onSelectStepForChat,
  onCreatePlan,
  onUpdatePlan,
  onDeletePlan,
  onAddStep,
  onToggleStep,
  onDeleteStep,
  onApplyProposal,
  onDismissProposal,
  onUndoRevision,
  onAskRepropose,
}) => {
  const [showAllProposals, setShowAllProposals] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<CarePlan | null>(null);
  const [historyPlan, setHistoryPlan] = useState<CarePlan | null>(null);
  const [schedulePlan, setSchedulePlan] = useState<CarePlan | null>(null);

  if (!isAuthenticated) {
    return (
      <div className="p-5 flex flex-col items-center justify-center text-center h-full space-y-3.5">
        <div className="w-12 h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center border border-primary/20">
          <CalendarCheck2 className="w-6 h-6" />
        </div>
        <div className="space-y-1.5 max-w-xs">
          <h3 className="text-sm font-bold text-foreground">Kế hoạch chăm vườn</h3>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Đăng nhập để lập kế hoạch theo từng lô cây, tự động tính ngày cuối được phun thuốc an toàn (PHI), và kéo thả kế hoạch vào chat để hỏi Lavi.
          </p>
        </div>
        <Button asChild size="sm" className="gap-1.5 text-xs rounded-xl">
          <Link to="/login">
            <LogIn className="w-3.5 h-3.5" />
            <span>Đăng nhập ngay</span>
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Header khung kế hoạch */}
      <div className="px-3.5 py-2.5 border-b border-border/80 flex items-center justify-between gap-2 shrink-0 bg-muted/20">
        <div className="flex items-center gap-1.5 min-w-0">
          <CalendarCheck2 className="w-4 h-4 text-primary shrink-0" />
          <h2 className="text-xs font-bold text-foreground truncate">
            Kế hoạch
          </h2>
          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4 font-semibold">
            {plans.length}
          </Badge>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Làm mới danh sách kế hoạch chăm vườn"
            className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setEditingPlan(null);
              setEditorOpen(true);
            }}
            aria-label="Tạo kế hoạch chăm vườn mới"
            className="h-7 px-2.5 text-[11px] gap-1 rounded-lg font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tạo mới</span>
          </Button>
        </div>
      </div>

      {/* Nội dung cuộn: Đề xuất chờ duyệt + Danh sách kế hoạch */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* Các đề xuất thay đổi đang chờ nông dân xác nhận (bền vững qua tải lại trang) */}
        {proposals.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-0.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                <Sparkles className="w-3 h-3" />
                Đề xuất chờ áp dụng ({proposals.length})
              </span>
            </div>
            {(showAllProposals ? proposals : proposals.slice(0, 1)).map((prop) => (
              <CarePlanProposalCard
                key={prop.id}
                proposalId={prop.id}
                carePlanId={prop.care_plan_id}
                carePlanTitle={prop.care_plan_title}
                summary={prop.summary}
                operations={prop.operations}
                previewLastSafeSprayDate={prop.preview_last_safe_spray_date}
                liveProposal={prop}
                currentPlan={plans.find((p) => p.id === prop.care_plan_id) || null}
                compact
                onApply={onApplyProposal}
                onDismiss={onDismissProposal}
                onAskRepropose={onAskRepropose}
              />
            ))}
            {proposals.length > 1 && (
              <button
                type="button"
                onClick={() => setShowAllProposals((prev) => !prev)}
                className="w-full rounded-lg py-1 text-[11px] font-medium text-amber-800 hover:underline focus:outline-hidden focus:ring-2 focus:ring-ring"
              >
                {showAllProposals ? 'Thu gọn' : `Xem ${proposals.length - 1} đề xuất khác`}
              </button>
            )}
          </div>
        )}

        {/* Mẹo kéo thả tinh gọn */}
        {plans.length > 0 && (
          <div className="flex items-center gap-1.5 rounded-xl bg-muted/45 border border-border/60 px-2.5 py-1.5 text-[10.5px] text-muted-foreground">
            <GripVertical className="w-3.5 h-3.5 shrink-0 text-primary/70" />
            <span>Bấm thẻ để xem các bước. Kéo thẻ vào chat để hỏi Lavi.</span>
          </div>
        )}

        {loading && plans.length === 0 ? (
          <div className="space-y-2.5">
            <div className="h-32 rounded-2xl bg-muted/50 animate-pulse" />
            <div className="h-32 rounded-2xl bg-muted/50 animate-pulse" />
          </div>
        ) : plans.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-muted/20 p-5 text-center space-y-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary mx-auto flex items-center justify-center">
              <CalendarCheck2 className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold text-foreground">Chưa có kế hoạch chăm vườn</p>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Tạo kế hoạch cho từng lô cây để theo dõi ngày thu hoạch và hạn cuối phun thuốc an toàn (PHI), hoặc nhờ Lavi lập giúp ngay trong khung chat.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setEditingPlan(null);
                setEditorOpen(true);
              }}
              className="text-xs gap-1 rounded-xl"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tạo kế hoạch đầu tiên</span>
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 items-stretch">
          {plans.map((plan) => (
            <CarePlanCard
              key={plan.id}
              plan={plan}
              isActive={activePlanId === plan.id}
              activeStepId={activePlanId === plan.id ? activeStepId : null}
              onAskLavi={(p) =>
                onSelectPlanForChat(activePlanId === p.id ? null : p)
              }
              onAskStep={(p, step) => onSelectStepForChat(p, step)}
              onEdit={(p) => {
                setEditingPlan(p);
                setEditorOpen(true);
              }}
              onViewHistory={(p) => setHistoryPlan(p)}
              onSuggestSchedule={(p) => setSchedulePlan(p)}
              onDelete={async (p) => {
                await onDeletePlan(p.id);
                if (activePlanId === p.id) {
                  onSelectPlanForChat(null);
                }
              }}
              onToggleStep={onToggleStep}
            />
          ))}
          </div>
        )}
      </div>

      <CarePlanEditor
        open={editorOpen}
        editingPlan={editingPlan}
        plants={plants}
        diseases={diseases}
        medicines={medicines}
        onClose={() => setEditorOpen(false)}
        onCreatePlan={onCreatePlan}
        onUpdatePlan={onUpdatePlan}
        onAddStep={onAddStep}
        onDeleteStep={onDeleteStep}
      />

      <CareScheduleDialog
        open={Boolean(schedulePlan)}
        plan={schedulePlan}
        medicines={medicines}
        onClose={() => setSchedulePlan(null)}
        onApplied={() => onRefresh()}
      />

      <CarePlanHistoryDialog
        open={Boolean(historyPlan)}
        plan={historyPlan}
        onClose={() => setHistoryPlan(null)}
        onUndoRevision={onUndoRevision}
      />
    </div>
  );
};
