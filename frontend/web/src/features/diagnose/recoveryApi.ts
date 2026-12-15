import apiClient from '@/lib/api-client';

export const RECOVERY_STATUS_OPTIONS = [
  'Đang theo dõi',
  'Đã đỡ',
  'Đã khỏi',
  'Bị lại',
] as const;

export type RecoveryStatusValue = (typeof RECOVERY_STATUS_OPTIONS)[number];

export interface UpdateDiagnosisRecoveryPayload {
  care_plan_id?: string | null;
  clear_care_plan_id?: boolean;
  recovery_status?: string | null;
  clear_recovery_status?: boolean;
}

export interface UpdateDiagnosisRecoveryResponse {
  id: string;
  care_plan_id: string | null;
  care_plan_title: string | null;
  recovery_status: string | null;
}

export interface CarePlanTimelineDiagnosis {
  id: string;
  created_at: string;
  original_image_url: string;
  gradcam_image_url?: string | null;
  plant_name: string;
  disease_name: string;
  class_code: string;
  confidence: number;
  is_uncertain: boolean;
  recovery_status?: string | null;
  notes?: string | null;
  expert_notes?: string | null;
  expert_verdict?: string | null;
  expert_disease_name?: string | null;
}

export interface CarePlanTimelineStep {
  id: string;
  title: string;
  step_type: string;
  scheduled_date?: string | null;
  done_at?: string | null;
  product_name?: string | null;
}

export interface CarePlanTimelineEvent {
  kind: 'DIAGNOSIS' | 'STEP_DONE' | 'EXPERT_CONCLUSION' | 'HARVEST_MILESTONE';
  occurred_at: string;
  diagnosis_id?: string | null;
  title: string;
  subtitle?: string | null;
  image_url?: string | null;
  gradcam_url?: string | null;
  class_code?: string | null;
  recovery_status?: string | null;
}

export interface CarePlanTimelineResponse {
  plan_id: string;
  plan_title: string;
  plant_id?: number | null;
  plant_name?: string | null;
  harvest_date?: string | null;
  diagnoses: CarePlanTimelineDiagnosis[];
  completed_steps: CarePlanTimelineStep[];
  events: CarePlanTimelineEvent[];
}

export async function updateDiagnosisRecovery(
  diagnosisId: string,
  payload: UpdateDiagnosisRecoveryPayload
): Promise<UpdateDiagnosisRecoveryResponse> {
  const res = await apiClient.patch<UpdateDiagnosisRecoveryResponse>(
    `/diagnose/history/${encodeURIComponent(diagnosisId)}/recovery`,
    payload
  );
  return res.data;
}

export async function fetchCarePlanTimeline(
  planId: string
): Promise<CarePlanTimelineResponse> {
  const res = await apiClient.get<CarePlanTimelineResponse>(
    `/care-plans/${encodeURIComponent(planId)}/timeline`
  );
  return res.data;
}
