import apiClient from '@/lib/api-client';
import type { LocationWeather, PlanWeatherSlots } from './weather';
import type { RainRecheckRun } from './rainRecheck';
import type {
  ApplyCarePlanProposalResponse,
  CarePlan,
  CarePlanApiError,
  CarePlanDiseaseOption,
  CarePlanMedicineOption,
  CarePlanPlantOption,
  CarePlanProposal,
  CarePlanRevision,
  CareSchedulePreferences,
  CreateCarePlanPayload,
  ScheduleApplyResponse,
  SchedulePreview,
  CreateCarePlanStepPayload,
  UpdateCarePlanPayload,
  UpdateCarePlanStepPayload,
} from './types';

export function extractCarePlanError(err: unknown): CarePlanApiError {
  const response =
    typeof err === 'object' && err !== null && 'response' in err
      ? (err as { response?: { status?: number; data?: Record<string, unknown> } }).response
      : undefined;

  const status = response?.status ?? 0;
  const data = response?.data ?? {};
  const detail =
    typeof data.detail === 'string'
      ? data.detail
      : typeof data.message === 'string'
        ? data.message
        : 'Không thể lưu kế hoạch chăm vườn lúc này. Vui lòng thử lại.';

  return {
    status,
    detail,
    error_code: typeof data.error_code === 'string' ? data.error_code : null,
    field: typeof data.field === 'string' ? data.field : null,
    last_safe_spray_date:
      typeof data.last_safe_spray_date === 'string' ? data.last_safe_spray_date : null,
    conflicting_steps: Array.isArray(data.conflicting_steps)
      ? (data.conflicting_steps as CarePlanApiError['conflicting_steps'])
      : null,
    preview:
      typeof data.preview === 'object' && data.preview !== null
        ? (data.preview as SchedulePreview)
        : null,
  };
}

export async function fetchCarePlans(status: string = 'ACTIVE'): Promise<CarePlan[]> {
  const res = await apiClient.get<{ total: number; items: CarePlan[] }>('/care-plans', {
    params: status ? { status } : undefined,
  });
  return res.data?.items || [];
}

/** Dự báo mưa buổi sáng / chiều từng ngày theo địa điểm của kế hoạch (lịch tuần). */
export async function fetchPlanWeather(planId: string): Promise<PlanWeatherSlots> {
  const res = await apiClient.get<PlanWeatherSlots>(`/care-plans/${encodeURIComponent(planId)}/weather-slots`);
  return res.data;
}

/** TASK-69: kiểm tra lại mưa cho bước phun 3 ngày tới (chỉ tính, không ghi): cảnh báo bước không có ngày khô. */
export async function fetchRainRecheck(): Promise<RainRecheckRun> {
  const res = await apiClient.get<RainRecheckRun>('/care-plans/rain-recheck');
  return res.data;
}

/** TASK-70: lịch chung mọi kế hoạch đang chạy trong khoảng ngày, kèm dự báo theo buổi gom theo địa điểm. */
export interface CarePlanCalendarData {
  from: string;
  to: string;
  plans: CarePlan[];
  weather: LocationWeather[];
}

/** weatherLocation: chỉ lấy dự báo của một địa điểm (không bị giới hạn 5 địa điểm của lịch chung). */
/** Luôn lấy kèm việc chưa làm đã quá hạn, dù hạn nằm trước `from`. */
export async function fetchCareCalendar(from: string, to: string, weatherLocation?: string): Promise<CarePlanCalendarData> {
  const params: Record<string, string> = { from, to, include_overdue: 'true' };
  if (weatherLocation) params.weather_location = weatherLocation;
  const res = await apiClient.get<CarePlanCalendarData>('/care-plans/calendar', { params });
  return res.data;
}

export async function fetchCarePlanById(id: string): Promise<CarePlan> {
  const res = await apiClient.get<CarePlan>(`/care-plans/${encodeURIComponent(id)}`);
  return res.data;
}

export async function createCarePlan(payload: CreateCarePlanPayload): Promise<CarePlan> {
  const res = await apiClient.post<CarePlan>('/care-plans', payload);
  return res.data;
}

export async function updateCarePlan(
  id: string,
  payload: UpdateCarePlanPayload
): Promise<CarePlan> {
  const res = await apiClient.patch<CarePlan>(`/care-plans/${encodeURIComponent(id)}`, payload);
  return res.data;
}

export async function deleteCarePlan(id: string): Promise<void> {
  await apiClient.delete(`/care-plans/${encodeURIComponent(id)}`);
}

export async function addCarePlanStep(
  planId: string,
  payload: CreateCarePlanStepPayload
): Promise<CarePlan> {
  const res = await apiClient.post<CarePlan>(
    `/care-plans/${encodeURIComponent(planId)}/steps`,
    payload
  );
  return res.data;
}

export async function updateCarePlanStep(
  planId: string,
  stepId: string,
  payload: UpdateCarePlanStepPayload
): Promise<CarePlan> {
  const res = await apiClient.patch<CarePlan>(
    `/care-plans/${encodeURIComponent(planId)}/steps/${encodeURIComponent(stepId)}`,
    payload
  );
  return res.data;
}

export async function deleteCarePlanStep(planId: string, stepId: string): Promise<CarePlan> {
  const res = await apiClient.delete<CarePlan>(
    `/care-plans/${encodeURIComponent(planId)}/steps/${encodeURIComponent(stepId)}`
  );
  return res.data;
}

export async function fetchCarePlanPlants(): Promise<CarePlanPlantOption[]> {
  const res = await apiClient.get<{ total: number; items: CarePlanPlantOption[] }>(
    '/care-plans/plants'
  );
  return res.data?.items || [];
}

export async function fetchCarePlanDiseases(): Promise<CarePlanDiseaseOption[]> {
  const res = await apiClient.get<Array<{ classCode?: string; plantName?: string; commonNameVi?: string }>>('/diseases');
  return (res.data || [])
    .filter((d) => Boolean(d.classCode))
    .map((d) => ({
      classCode: d.classCode!,
      plantName: d.plantName || '',
      commonNameVi: d.commonNameVi || d.classCode!,
    }));
}

export async function fetchAllowedMedicines(): Promise<CarePlanMedicineOption[]> {
  const res = await apiClient.get<{ items?: CarePlanMedicineOption[] }>('/medicines/search', {
    params: { allowedOnly: true },
  });
  return res.data?.items || [];
}

// ============================================================================
// TASK-39: Proposals & Revision History APIs
// ============================================================================

export async function fetchCarePlanProposals(status: string = 'PENDING'): Promise<CarePlanProposal[]> {
  const res = await apiClient.get<{ total: number; items: CarePlanProposal[] }>(
    '/care-plans/proposals',
    { params: status ? { status } : undefined }
  );
  return res.data?.items || [];
}

export async function applyCarePlanProposal(
  proposalId: string
): Promise<ApplyCarePlanProposalResponse> {
  const res = await apiClient.post<ApplyCarePlanProposalResponse>(
    `/care-plan-proposals/${encodeURIComponent(proposalId)}/apply`
  );
  return res.data;
}

export async function dismissCarePlanProposal(proposalId: string): Promise<CarePlanProposal> {
  const res = await apiClient.post<CarePlanProposal>(
    `/care-plan-proposals/${encodeURIComponent(proposalId)}/dismiss`
  );
  return res.data;
}

export async function fetchCarePlanRevisions(
  planId: string,
  limit: number = 30
): Promise<CarePlanRevision[]> {
  const res = await apiClient.get<{ total: number; items: CarePlanRevision[] }>(
    `/care-plans/${encodeURIComponent(planId)}/revisions`,
    { params: { limit } }
  );
  return res.data?.items || [];
}

export async function undoCarePlanRevision(
  planId: string,
  revisionId: string
): Promise<CarePlan | null> {
  const res = await apiClient.post<{ undone: boolean; plan?: CarePlan | null }>(
    `/care-plans/${encodeURIComponent(planId)}/revisions/${encodeURIComponent(revisionId)}/undo`
  );
  return res.data?.plan ?? null;
}

// ============================================================================
// TASK-49: Bộ lập lịch
// ============================================================================

export async function fetchSchedulePreferences(): Promise<CareSchedulePreferences> {
  const res = await apiClient.get<CareSchedulePreferences>('/care-schedule/preferences');
  return res.data;
}

export async function saveSchedulePreferences(
  payload: CareSchedulePreferences
): Promise<CareSchedulePreferences> {
  const res = await apiClient.put<CareSchedulePreferences>('/care-schedule/preferences', payload);
  return res.data;
}

/** Bản nháp lịch: server tính, không ghi DB. */
export async function previewCareSchedule(
  planId: string,
  productIds: number[],
  startDate?: string | null
): Promise<SchedulePreview> {
  const res = await apiClient.post<SchedulePreview>(
    `/care-plans/${encodeURIComponent(planId)}/schedule-preview`,
    { product_ids: productIds, start_date: startDate || null }
  );
  return res.data;
}

/** Áp dụng: server tính lại; khác bản đã xem → 409 SCHEDULE_STALE kèm preview mới. */
export async function applyCareSchedule(
  planId: string,
  productIds: number[],
  startDate: string | null,
  fingerprint: string,
  rowVersion: number
): Promise<ScheduleApplyResponse> {
  const res = await apiClient.post<ScheduleApplyResponse>(
    `/care-plans/${encodeURIComponent(planId)}/schedule-apply`,
    {
      product_ids: productIds,
      start_date: startDate || null,
      fingerprint,
      row_version: rowVersion,
    }
  );
  return res.data;
}
