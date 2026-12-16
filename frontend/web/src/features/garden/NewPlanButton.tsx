import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CarePlanEditor } from '@/features/carePlans/CarePlanEditor';
import {
  addCarePlanStep,
  createCarePlan,
  deleteCarePlanStep,
  updateCarePlan,
} from '@/features/carePlans/carePlanApi';
import { notifyCarePlansChanged } from '@/features/carePlans/carePlanEvents';
import type { CreateCarePlanPayload } from '@/features/carePlans/types';
import { usePlanOptions } from '@/features/carePlans/usePlanOptions';

/** TASK-75: tạo kế hoạch ngay trong "Vườn của tôi", dùng lại hộp soạn kế hoạch của khung chat. */
export const NewPlanButton: React.FC<{ variant?: 'default' | 'outline' }> = ({ variant = 'default' }) => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const options = usePlanOptions(open);

  const create = async (payload: CreateCarePlanPayload) => {
    const plan = await createCarePlan(payload);
    toast.success('Đã tạo kế hoạch. Thêm các bước cần làm nhé.');
    void queryClient.invalidateQueries({ queryKey: ['carePlans'] });
    notifyCarePlansChanged();
    navigate(`/garden/plans/${encodeURIComponent(plan.id)}`);
    return plan;
  };

  return (
    <>
      <Button type="button" size="sm" variant={variant} className="cursor-pointer" onClick={() => setOpen(true)}>
        <Plus className="mr-1 h-4 w-4" /> Tạo kế hoạch
      </Button>
      <CarePlanEditor
        open={open}
        editingPlan={null}
        plants={options.plants}
        diseases={options.diseases}
        medicines={options.medicines}
        onClose={() => setOpen(false)}
        onCreatePlan={create}
        onUpdatePlan={updateCarePlan}
        onAddStep={addCarePlanStep}
        onDeleteStep={deleteCarePlanStep}
      />
    </>
  );
};
