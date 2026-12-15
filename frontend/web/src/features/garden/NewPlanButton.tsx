import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CarePlanEditor } from '@/features/carePlans/CarePlanEditor';
import {
  addCarePlanStep,
  createCarePlan,
  deleteCarePlanStep,
  fetchAllowedMedicines,
  fetchCarePlanDiseases,
  fetchCarePlanPlants,
  updateCarePlan,
} from '@/features/carePlans/carePlanApi';
import { notifyCarePlansChanged } from '@/features/carePlans/carePlanEvents';
import type { CreateCarePlanPayload } from '@/features/carePlans/types';

const HALF_HOUR = 30 * 60_000;

/** TASK-75: tạo kế hoạch ngay trong "Vườn của tôi", dùng lại hộp soạn kế hoạch của khung chat. */
export const NewPlanButton: React.FC<{ variant?: 'default' | 'outline' }> = ({ variant = 'default' }) => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const plants = useQuery({ queryKey: ['planOptions', 'plants'], queryFn: fetchCarePlanPlants, enabled: open, staleTime: HALF_HOUR });
  const diseases = useQuery({ queryKey: ['planOptions', 'diseases'], queryFn: fetchCarePlanDiseases, enabled: open, staleTime: HALF_HOUR });
  const medicines = useQuery({ queryKey: ['planOptions', 'medicines'], queryFn: fetchAllowedMedicines, enabled: open, staleTime: HALF_HOUR });

  const create = async (payload: CreateCarePlanPayload) => {
    const plan = await createCarePlan(payload);
    toast.success('Đã tạo kế hoạch.');
    void queryClient.invalidateQueries({ queryKey: ['carePlans'] });
    notifyCarePlansChanged();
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
        plants={plants.data ?? []}
        diseases={diseases.data ?? []}
        medicines={medicines.data ?? []}
        onClose={() => setOpen(false)}
        onCreatePlan={create}
        onUpdatePlan={updateCarePlan}
        onAddStep={addCarePlanStep}
        onDeleteStep={deleteCarePlanStep}
      />
    </>
  );
};
