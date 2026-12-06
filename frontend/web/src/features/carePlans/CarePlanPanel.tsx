import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarCheck2, LogIn, Plus, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CarePlanCard } from './CarePlanCard';
import { CarePlanEditor } from './CarePlanEditor';
import type {
  CarePlan,
  CarePlanDiseaseOption,
  CarePlanMedicineOption,
  CarePlanPlantOption,
  CarePlanStep,
  CreateCarePlanPayload,
  CreateCarePlanStepPayload,
  UpdateCarePlanPayload,
} from './types';

interface CarePlanPanelProps {
  isAuthenticated: boolean;
  plans: CarePlan[];
  loading: boolean;
  activePlanId: string | null;
  plants: CarePlanPlantOption[];
  diseases: CarePlanDiseaseOption[];
  medicines: CarePlanMedicineOption[];
  onRefresh: () => void;
  onSelectPlanForChat: (plan: CarePlan | null) => void;
  onClickMissingField: (plan: CarePlan, field: string) => void;
  onCreatePlan: (payload: CreateCarePlanPayload) => Promise<CarePlan>;
  onUpdatePlan: (id: string, payload: UpdateCarePlanPayload) => Promise<CarePlan>;
  onDeletePlan: (id: string) => Promise<void>;
  onAddStep: (planId: string, payload: CreateCarePlanStepPayload) => Promise<CarePlan>;
  onToggleStep: (planId: string, step: CarePlanStep) => Promise<void>;
  onDeleteStep: (planId: string, stepId: string) => Promise<CarePlan>;
}

export const CarePlanPanel: React.FC<CarePlanPanelProps> = ({
  isAuthenticated,
  plans,
  loading,
  activePlanId,
  plants,
  diseases,
  medicines,
  onRefresh,
  onSelectPlanForChat,
  onClickMissingField,
  onCreatePlan,
  onUpdatePlan,
  onDeletePlan,
  onAddStep,
  onToggleStep,
  onDeleteStep,
}) => {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<CarePlan | null>(null);

  if (!isAuthenticated) {
    return (
      <div className="p-4 flex flex-col items-center justify-center text-center h-full space-y-3">
        <div className="w-11 h-11 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
          <CalendarCheck2 className="w-5 h-5" />
        </div>
        <div className="space-y-1 max-w-xs">
          <h3 className="text-sm font-semibold text-foreground">Kế hoạch chăm vườn</h3>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Đăng nhập để lưu ngày thu hoạch cho từng lô cây, tự động tính ngày cuối được phun thuốc (PHI) và hỏi Lavi theo đúng kế hoạch.
          </p>
        </div>
        <Button asChild size="sm" className="gap-1.5 text-xs">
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
      <div className="px-3.5 py-2.5 border-b border-border flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <CalendarCheck2 className="w-4 h-4 text-primary shrink-0" />
          <h2 className="text-xs font-bold text-foreground truncate">
            Kế hoạch chăm vườn ({plans.length})
          </h2>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Làm mới danh sách kế hoạch chăm vườn"
            className="h-7 w-7 text-muted-foreground"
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
            className="h-7 px-2.5 text-[11px] gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tạo mới</span>
          </Button>
        </div>
      </div>

      {/* Danh sách kế hoạch */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {loading && plans.length === 0 ? (
          <div className="space-y-2.5">
            <div className="h-28 rounded-xl bg-muted/50 animate-pulse" />
            <div className="h-28 rounded-xl bg-muted/50 animate-pulse" />
          </div>
        ) : plans.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-5 text-center space-y-2.5">
            <p className="text-xs text-muted-foreground leading-relaxed">
              Chưa có kế hoạch chăm vườn nào. Tạo kế hoạch cho từng lô cây để theo dõi ngày thu hoạch và ngày cuối được phun thuốc an toàn.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setEditingPlan(null);
                setEditorOpen(true);
              }}
              className="text-xs gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tạo kế hoạch đầu tiên</span>
            </Button>
          </div>
        ) : (
          plans.map((plan) => (
            <CarePlanCard
              key={plan.id}
              plan={plan}
              isActive={activePlanId === plan.id}
              onAskLavi={(p) =>
                onSelectPlanForChat(activePlanId === p.id ? null : p)
              }
              onEdit={(p) => {
                setEditingPlan(p);
                setEditorOpen(true);
              }}
              onDelete={async (p) => {
                await onDeletePlan(p.id);
                if (activePlanId === p.id) {
                  onSelectPlanForChat(null);
                }
              }}
              onToggleStep={onToggleStep}
              onClickMissingField={onClickMissingField}
            />
          ))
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
    </div>
  );
};
