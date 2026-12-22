import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarCheck2,
  CalendarDays,
  GripVertical,
  LayoutGrid,
  LogIn,
  MapPin,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { CarePlanAgenda } from './CarePlanAgenda';
import { CarePlanCalendar } from './CarePlanCalendar';
import type { CalendarSlot } from './calendar';
import { CarePlanCard } from './CarePlanCard';
import { CarePlanEditor } from './CarePlanEditor';
import { CarePlanHistoryDialog } from './CarePlanHistoryDialog';
import { CareScheduleDialog } from './CareScheduleDialog';
import { CarePlanProposalCard } from './CarePlanActionCards';
import { RainRecheckList } from './RainRecheckList';
import { isRainRecheck } from './rainRecheck';
import { useHiddenPlans, usePlansWeather } from './panelHooks';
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
  loaded: boolean;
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
  onMoveStep: (planId: string, stepId: string, date: string, slot?: CalendarSlot) => Promise<unknown>;
  onDeleteStep: (planId: string, stepId: string) => Promise<CarePlan>;
  onApplyProposal: (proposalId: string) => Promise<ApplyCarePlanProposalResponse>;
  onDismissProposal: (proposalId: string) => Promise<unknown>;
  onUndoRevision: (planId: string, revisionId: string) => Promise<CarePlan | null>;
  onAskRepropose?: (planId: string | null, summary: string, errorDetail: string) => void;
  gardenSummary?: string | null;
  onOpenGardenProfile?: () => void;
  headerClassName?: string;
}

type PanelView = 'calendar' | 'cards';
const VIEW_STORAGE_KEY = 'lavitree_care_plan_view';
const VIEWS: Array<{ value: PanelView; label: string; icon: React.ElementType }> = [
  { value: 'calendar', label: 'Lịch sắp tới', icon: CalendarDays },
  { value: 'cards', label: 'Theo kế hoạch', icon: LayoutGrid },
];

function readSavedView(): PanelView {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === 'cards' ? 'cards' : 'calendar';
  } catch {
    return 'calendar';
  }
}

export const CarePlanPanel: React.FC<CarePlanPanelProps> = ({
  isAuthenticated,
  plans,
  proposals,
  loading,
  loaded,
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
  onMoveStep,
  onDeleteStep,
  onApplyProposal,
  onDismissProposal,
  onUndoRevision,
  onAskRepropose,
  gardenSummary,
  onOpenGardenProfile,
  headerClassName,
}) => {
  const [view, setView] = useState<PanelView>(readSavedView);
  const [fullCalendarOpen, setFullCalendarOpen] = useState(false);
  const changeView = (next: PanelView) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // Trình duyệt chặn lưu trữ: lần sau mở lại ở chế độ lịch
    }
  };
  // Ẩn / hiện dùng chung với trang Vườn của tôi: vườn đã ẩn không lên lịch, không báo thời tiết, không nhắc việc
  const { user } = useAuth();
  const { hidden, toggle: toggleHidden } = useHiddenPlans(user?.id ?? null);
  const shownPlans = useMemo(() => plans.filter((p) => !hidden.has(p.id)), [plans, hidden]);
  const hiddenPlans = plans.filter((p) => hidden.has(p.id));
  const shownProposals = useMemo(() => proposals.filter((p) => !(p.care_plan_id && hidden.has(p.care_plan_id))), [proposals, hidden]);
  const weatherByLocation = usePlansWeather(shownPlans);
  const [showAllProposals, setShowAllProposals] = useState(false);
  // TASK-69: thẻ dời vì mưa có khung riêng, không lặp lại trong danh sách đề xuất chung
  const otherProposals = shownProposals.filter((p) => !isRainRecheck(p));
  // Tải lại khung dời vì mưa khi thẻ đề xuất hoặc ngày các bước phun đổi
  const rainRefreshKey = [
    ...proposals.filter(isRainRecheck).map((p) => p.id),
    ...plans.flatMap((p) => p.steps.filter((s) => s.step_type === 'SPRAY').map((s) => `${s.id}:${s.scheduled_date}:${s.status}`)),
  ].join('|');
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
            Đăng nhập để lập kế hoạch theo từng lô cây, tự động tính ngày cuối được phun thuốc an toàn, và kéo thả kế hoạch vào chat để hỏi Lavi.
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

  const renderCard = (plan: CarePlan) => (
    <CarePlanCard
      key={plan.id}
      plan={plan}
      isActive={activePlanId === plan.id}
      isHidden={hidden.has(plan.id)}
      onToggleHidden={toggleHidden}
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
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Header khung kế hoạch */}
      <div className={cn('px-3 py-2.5 border-b border-border/80 flex items-center justify-between gap-1.5 shrink-0 bg-muted/20', headerClassName)}>
        <div className="flex items-center gap-1.5 shrink-0">
          <CalendarCheck2 className="w-4 h-4 text-primary shrink-0" />
          <h2 className="text-xs font-bold text-foreground whitespace-nowrap">
            Kế hoạch
          </h2>
          <Badge variant="secondary" title={hiddenPlans.length > 0 ? `Đang hiện ${shownPlans.length}, đang ẩn ${hiddenPlans.length}` : undefined} className="text-[10px] px-1.5 py-0 h-4 font-semibold shrink-0">
            {hiddenPlans.length > 0 ? `${shownPlans.length}/${plans.length}` : plans.length}
          </Badge>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onOpenGardenProfile && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onOpenGardenProfile}
              title="Thiết lập mặc định của vườn (địa điểm, cây trồng, VietGAP)"
              className="h-7 px-2 text-[11px] gap-1 rounded-lg font-medium max-w-[7rem]"
            >
              <MapPin className="w-3 h-3 text-primary shrink-0" />
              <span className="truncate">{gardenSummary || 'Vườn'}</span>
            </Button>
          )}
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
            title="Tạo kế hoạch chăm vườn mới"
            className="h-7 px-2 text-[11px] gap-1 rounded-lg font-medium whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tạo</span>
          </Button>
        </div>
      </div>

      {/* Nội dung cuộn: Đề xuất chờ duyệt + Danh sách kế hoạch */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {isAuthenticated && (
          <RainRecheckList refreshKey={rainRefreshKey} onChanged={onRefresh} hiddenPlanIds={hidden} />
        )}

        {/* Các đề xuất thay đổi đang chờ nông dân xác nhận (bền vững qua tải lại trang) */}
        {otherProposals.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-0.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                <Sparkles className="w-3 h-3" />
                Đề xuất chờ áp dụng ({otherProposals.length})
              </span>
            </div>
            {(showAllProposals ? otherProposals : otherProposals.slice(0, 1)).map((prop) => (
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
            {otherProposals.length > 1 && (
              <button
                type="button"
                onClick={() => setShowAllProposals((prev) => !prev)}
                className="w-full rounded-lg py-1 text-[11px] font-medium text-amber-800 hover:underline focus:outline-hidden focus:ring-2 focus:ring-ring"
              >
                {showAllProposals ? 'Thu gọn' : `Xem ${otherProposals.length - 1} đề xuất khác`}
              </button>
            )}
          </div>
        )}

        {(plans.length > 0 || proposals.length > 0) && (
          <div role="group" aria-label="Cách xem kế hoạch" className="grid grid-cols-2 gap-1 rounded-xl bg-muted/60 p-1">
            {VIEWS.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={view === value}
                onClick={() => changeView(value)}
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded-lg py-1 text-[11px] font-medium transition-colors focus:outline-hidden focus:ring-2 focus:ring-ring',
                  view === value ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Icon className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </div>
        )}

        {view === 'calendar' && plans.length > 0 && shownPlans.length === 0 && (
          <p className="rounded-xl border border-dashed border-border px-3 py-4 text-center text-[11px] text-muted-foreground">
            Bạn đang ẩn mọi kế hoạch.{' '}
            <button type="button" className="font-semibold text-primary hover:underline" onClick={() => changeView('cards')}>
              Chọn kế hoạch để hiện
            </button>
          </p>
        )}

        {view === 'calendar' && (shownPlans.length > 0 || shownProposals.length > 0) && (
          <CarePlanAgenda
            plans={shownPlans}
            proposals={shownProposals}
            weatherByLocation={weatherByLocation}
            loaded={loaded}
            activePlanId={activePlanId}
            activeStepId={activeStepId}
            onAskStep={onSelectStepForChat}
            onToggleStep={onToggleStep}
            onOpenFullCalendar={() => setFullCalendarOpen(true)}
          />
        )}

        {/* Mẹo kéo thả tinh gọn */}
        {view === 'cards' && plans.length > 0 && (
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
                Tạo kế hoạch cho từng lô cây để theo dõi ngày thu hoạch và hạn cuối phun thuốc an toàn, hoặc nhờ Lavi lập giúp ngay trong khung chat.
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
          view === 'cards' && (
            <div className="space-y-4">
              {[
                { key: 'shown', title: 'Đang hiện trên lịch', list: shownPlans },
                { key: 'hidden', title: 'Đang ẩn', list: hiddenPlans },
              ].map(({ key, title, list }) =>
                list.length === 0 ? null : (
                  <section key={key} aria-label={title} className="space-y-2">
                    <h3 className="px-0.5 text-[11px] font-semibold text-foreground">
                      {title} ({list.length})
                      {key === 'hidden' && (
                        <span className="block font-normal text-muted-foreground">Không báo lịch, thời tiết và nhắc việc. Bấm hình con mắt để hiện lại.</span>
                      )}
                    </h3>
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-2.5 items-stretch">{list.map(renderCard)}</div>
                  </section>
                )
              )}
            </div>
          )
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

      <Dialog open={fullCalendarOpen} onOpenChange={setFullCalendarOpen}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-primary" />
              Lịch tuần đầy đủ
            </DialogTitle>
            <DialogDescription className="text-xs">
              Bấm vào việc để đánh dấu xong hoặc đính kèm @ vào chat; kéo thả việc sang ngày khác để dời lịch.
            </DialogDescription>
          </DialogHeader>
          <CarePlanCalendar
            plans={shownPlans}
            proposals={shownProposals}
            weatherByLocation={weatherByLocation}
            loaded={loaded}
            onAskStep={(plan, step) => {
              setFullCalendarOpen(false);
              onSelectStepForChat(plan, step);
            }}
            onToggleStep={onToggleStep}
            onMoveStep={onMoveStep}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
};
