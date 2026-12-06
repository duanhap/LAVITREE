import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  addCarePlanStep,
  createCarePlan,
  deleteCarePlan,
  deleteCarePlanStep,
  extractCarePlanError,
  fetchAllowedMedicines,
  fetchCarePlanDiseases,
  fetchCarePlanPlants,
  fetchCarePlans,
  updateCarePlan,
  updateCarePlanStep,
} from './carePlanApi';
import type {
  CarePlan,
  CarePlanDiseaseOption,
  CarePlanMedicineOption,
  CarePlanPlantOption,
  CarePlanStepStatus,
  CreateCarePlanPayload,
  CreateCarePlanStepPayload,
  UpdateCarePlanPayload,
  UpdateCarePlanStepPayload,
} from './types';

export function useCarePlans(isAuthenticated: boolean) {
  const [plans, setPlans] = useState<CarePlan[]>([]);
  const [loading, setLoading] = useState(false);
  const [plants, setPlants] = useState<CarePlanPlantOption[]>([]);
  const [diseases, setDiseases] = useState<CarePlanDiseaseOption[]>([]);
  const [medicines, setMedicines] = useState<CarePlanMedicineOption[]>([]);

  const refresh = useCallback(async () => {
    if (!isAuthenticated) {
      setPlans([]);
      return;
    }
    setLoading(true);
    try {
      const list = await fetchCarePlans('ACTIVE');
      setPlans(list);
    } catch (err) {
      const parsed = extractCarePlanError(err);
      if (parsed.status !== 401) {
        toast.error(parsed.detail);
      }
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) {
      setPlans([]);
      return;
    }
    refresh();
    Promise.allSettled([fetchCarePlanPlants(), fetchCarePlanDiseases(), fetchAllowedMedicines()]).then(
      ([plantsRes, diseasesRes, medsRes]) => {
        if (plantsRes.status === 'fulfilled') setPlants(plantsRes.value);
        if (diseasesRes.status === 'fulfilled') setDiseases(diseasesRes.value);
        if (medsRes.status === 'fulfilled') setMedicines(medsRes.value);
      }
    );
  }, [isAuthenticated, refresh]);

  const handleCreate = useCallback(async (payload: CreateCarePlanPayload): Promise<CarePlan> => {
    const created = await createCarePlan(payload);
    setPlans((prev) => [created, ...prev]);
    toast.success('Đã tạo kế hoạch chăm vườn mới.');
    return created;
  }, []);

  const handleUpdate = useCallback(
    async (id: string, payload: UpdateCarePlanPayload): Promise<CarePlan> => {
      try {
        const updated = await updateCarePlan(id, payload);
        setPlans((prev) =>
          updated.status === 'ACTIVE'
            ? prev.map((p) => (p.id === updated.id ? updated : p))
            : prev.filter((p) => p.id !== updated.id)
        );
        toast.success('Đã cập nhật kế hoạch chăm vườn.');
        return updated;
      } catch (err) {
        const parsed = extractCarePlanError(err);
        if (parsed.status === 409) {
          toast.warning(parsed.detail);
          await refresh();
        }
        throw err;
      }
    },
    [refresh]
  );

  const handleDelete = useCallback(async (id: string) => {
    await deleteCarePlan(id);
    setPlans((prev) => prev.filter((p) => p.id !== id));
    toast.success('Đã xóa kế hoạch chăm vườn.');
  }, []);

  const handleAddStep = useCallback(async (planId: string, payload: CreateCarePlanStepPayload) => {
    const updated = await addCarePlanStep(planId, payload);
    setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    toast.success('Đã thêm bước vào kế hoạch.');
    return updated;
  }, []);

  const handleUpdateStep = useCallback(
    async (planId: string, stepId: string, payload: UpdateCarePlanStepPayload) => {
      const updated = await updateCarePlanStep(planId, stepId, payload);
      setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      return updated;
    },
    []
  );

  const handleToggleStepStatus = useCallback(
    async (planId: string, stepId: string, currentStatus: CarePlanStepStatus) => {
      const nextStatus: CarePlanStepStatus = currentStatus === 'DONE' ? 'TODO' : 'DONE';
      try {
        const updated = await updateCarePlanStep(planId, stepId, { status: nextStatus });
        setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      } catch (err) {
        toast.error(extractCarePlanError(err).detail);
      }
    },
    []
  );

  const handleDeleteStep = useCallback(async (planId: string, stepId: string) => {
    const updated = await deleteCarePlanStep(planId, stepId);
    setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    toast.success('Đã xóa bước khỏi kế hoạch.');
    return updated;
  }, []);

  return {
    plans,
    loading,
    plants,
    diseases,
    medicines,
    refresh,
    handleCreate,
    handleUpdate,
    handleDelete,
    handleAddStep,
    handleUpdateStep,
    handleToggleStepStatus,
    handleDeleteStep,
  };
}
