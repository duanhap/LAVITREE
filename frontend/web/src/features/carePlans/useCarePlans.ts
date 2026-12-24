import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  addCarePlanStep,
  applyCarePlanProposal,
  createCarePlan,
  deleteCarePlan,
  deleteCarePlanStep,
  dismissCarePlanProposal,
  extractCarePlanError,
  fetchAllowedMedicines,
  fetchCarePlanDiseases,
  fetchCarePlanPlants,
  fetchCarePlanProposals,
  fetchCarePlans,
  undoCarePlanRevision,
  updateCarePlan,
  updateCarePlanStep,
} from './carePlanApi';
import type {
  ApplyCarePlanProposalResponse,
  CarePlan,
  CarePlanDiseaseOption,
  CarePlanMedicineOption,
  CarePlanPlantOption,
  CarePlanProposal,
  CarePlanStepStatus,
  CreateCarePlanPayload,
  CreateCarePlanStepPayload,
  PlanProposalEvent,
  UpdateCarePlanPayload,
  UpdateCarePlanStepPayload,
} from './types';
import { CARE_PLANS_CHANGED_EVENT } from './carePlanEvents';
import { withNewProposal } from './hubFilter';

export function useCarePlans(isAuthenticated: boolean) {
  const [plans, setPlans] = useState<CarePlan[]>([]);
  const [proposals, setProposals] = useState<CarePlanProposal[]>([]);
  // Lỗi 19: đề xuất đã áp dụng / bỏ qua / hết hạn, để thẻ trong khung chat hiện đúng trạng thái sau khi tải lại
  const [resolvedProposals, setResolvedProposals] = useState<CarePlanProposal[]>([]);
  const markResolved = useCallback((proposalId: string, status: CarePlanProposal['status'], fallback?: CarePlanProposal) => {
    setResolvedProposals((prev) => {
      const base = prev.find((p) => p.id === proposalId) || fallback;
      if (!base) return prev;
      return [{ ...base, status }, ...prev.filter((p) => p.id !== proposalId)];
    });
  }, []);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [plants, setPlants] = useState<CarePlanPlantOption[]>([]);
  const [diseases, setDiseases] = useState<CarePlanDiseaseOption[]>([]);
  const [medicines, setMedicines] = useState<CarePlanMedicineOption[]>([]);
  // Giữ bản kế hoạch mới nhất để gửi row_version (xmin) kèm mọi thao tác ghi bước
  const plansRef = useRef<CarePlan[]>([]);
  plansRef.current = plans;
  const rowVersionOf = (planId: string) => plansRef.current.find((p) => p.id === planId)?.row_version;

  const refresh = useCallback(async () => {
    if (!isAuthenticated) {
      setPlans([]);
      setProposals([]);
      setResolvedProposals([]);
      return;
    }
    setLoading(true);
    try {
      const [listRes, proposalsRes, allProposalsRes] = await Promise.allSettled([
        fetchCarePlans('ACTIVE'),
        fetchCarePlanProposals('PENDING'),
        fetchCarePlanProposals('ALL'),
      ]);
      if (listRes.status === 'fulfilled') {
        setPlans(listRes.value);
      } else {
        const parsed = extractCarePlanError(listRes.reason);
        if (parsed.status !== 401) {
          toast.error(parsed.detail);
        }
      }
      if (proposalsRes.status === 'fulfilled') {
        setProposals(proposalsRes.value);
      }
      if (allProposalsRes.status === 'fulfilled') {
        setResolvedProposals(allProposalsRes.value.filter((p) => p.status !== 'PENDING'));
      }
      setLoaded(true);
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) {
      setPlans([]);
      setProposals([]);
      setResolvedProposals([]);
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

  // TASK-70: trang khác (vd. Tài khoản) vừa áp dụng / bỏ qua đề xuất thì tải lại, không cần F5
  useEffect(() => {
    if (!isAuthenticated) return;
    const onChanged = () => void refresh();
    window.addEventListener(CARE_PLANS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(CARE_PLANS_CHANGED_EVENT, onChanged);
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

  /** Kế hoạch đã đổi ở tab khác (409): báo người dùng và tải lại để có row_version mới. */
  const handleStepConflict = useCallback(
    async (err: unknown) => {
      const parsed = extractCarePlanError(err);
      if (parsed.status === 409) {
        toast.warning(parsed.detail);
        await refresh();
      }
      return parsed;
    },
    [refresh]
  );

  const handleAddStep = useCallback(
    async (planId: string, payload: CreateCarePlanStepPayload) => {
      try {
        const updated = await addCarePlanStep(planId, { ...payload, row_version: rowVersionOf(planId) });
        setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        toast.success('Đã thêm bước vào kế hoạch.');
        return updated;
      } catch (err) {
        await handleStepConflict(err);
        throw err;
      }
    },
    [handleStepConflict]
  );

  const handleUpdateStep = useCallback(
    async (planId: string, stepId: string, payload: UpdateCarePlanStepPayload) => {
      try {
        const updated = await updateCarePlanStep(planId, stepId, { ...payload, row_version: rowVersionOf(planId) });
        setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        return updated;
      } catch (err) {
        await handleStepConflict(err);
        throw err;
      }
    },
    [handleStepConflict]
  );

  const handleToggleStepStatus = useCallback(
    async (planId: string, stepId: string, currentStatus: CarePlanStepStatus) => {
      const nextStatus: CarePlanStepStatus = currentStatus === 'DONE' ? 'TODO' : 'DONE';
      try {
        const updated = await updateCarePlanStep(planId, stepId, {
          status: nextStatus,
          row_version: rowVersionOf(planId),
        });
        setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      } catch (err) {
        const parsed = await handleStepConflict(err);
        if (parsed.status !== 409) {
          toast.error(parsed.detail);
        }
      }
    },
    [handleStepConflict]
  );

  const handleDeleteStep = useCallback(async (planId: string, stepId: string) => {
    const updated = await deleteCarePlanStep(planId, stepId);
    setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    toast.success('Đã xóa bước khỏi kế hoạch.');
    return updated;
  }, []);

  const upsertProposalFromSse = useCallback((evt: PlanProposalEvent) => {
    if (!evt.proposal_id) return;
    setProposals((prev) => {
      const superseded = evt.superseded_proposal_ids ?? [];
      superseded.forEach((id) => markResolved(id, 'DISMISSED', prev.find((p) => p.id === id)));
      const item: CarePlanProposal = {
        id: evt.proposal_id,
        care_plan_id: evt.care_plan_id ?? null,
        care_plan_title: evt.care_plan_title ?? null,
        operations: evt.operations || [],
        summary: evt.summary,
        status: 'PENDING',
        expires_at: evt.expires_at || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        created_at: new Date().toISOString(),
        preview_last_safe_spray_date: evt.preview_last_safe_spray_date ?? null,
      };
      return withNewProposal(prev, item, superseded);
    });
  }, [markResolved]);

  const handleApplyProposal = useCallback(
    async (proposalId: string): Promise<ApplyCarePlanProposalResponse> => {
      const res = await applyCarePlanProposal(proposalId);
      setProposals((prev) => {
        markResolved(proposalId, 'APPLIED', prev.find((p) => p.id === proposalId));
        return prev.filter((p) => p.id !== proposalId);
      });
      if (res.plan) {
        const updatedPlan = res.plan;
        setPlans((prev) => {
          if (updatedPlan.status !== 'ACTIVE') {
            return prev.filter((p) => p.id !== updatedPlan.id);
          }
          const exists = prev.some((p) => p.id === updatedPlan.id);
          return exists
            ? prev.map((p) => (p.id === updatedPlan.id ? updatedPlan : p))
            : [updatedPlan, ...prev];
        });
      } else {
        await refresh();
      }
      toast.success('Đã áp dụng đề xuất vào kế hoạch chăm vườn.');
      return res;
    },
    [refresh, markResolved]
  );

  const handleDismissProposal = useCallback(async (proposalId: string) => {
    const dismissed = await dismissCarePlanProposal(proposalId);
    setProposals((prev) => {
      markResolved(proposalId, 'DISMISSED', dismissed || prev.find((p) => p.id === proposalId));
      return prev.filter((p) => p.id !== proposalId);
    });
    toast.info('Đã bỏ qua đề xuất thay đổi kế hoạch.');
    return dismissed;
  }, [markResolved]);

  const handleUndoRevision = useCallback(
    async (planId: string, revisionId: string): Promise<CarePlan | null> => {
      const restored = await undoCarePlanRevision(planId, revisionId);
      if (!restored || restored.status !== 'ACTIVE') {
        setPlans((prev) => prev.filter((p) => p.id !== planId));
      } else {
        setPlans((prev) => {
          const exists = prev.some((p) => p.id === restored.id);
          return exists
            ? prev.map((p) => (p.id === restored.id ? restored : p))
            : [restored, ...prev];
        });
      }
      toast.success('Đã hoàn tác thay đổi kế hoạch chăm vườn.');
      return restored;
    },
    []
  );

  // Đề xuất đang chờ + đã xử lý: dùng cho thẻ đề xuất trong khung chat
  const knownProposals = useMemo(() => [...proposals, ...resolvedProposals], [proposals, resolvedProposals]);

  return {
    plans,
    proposals,
    knownProposals,
    loading,
    loaded,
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
    upsertProposalFromSse,
    handleApplyProposal,
    handleDismissProposal,
    handleUndoRevision,
  };
}
