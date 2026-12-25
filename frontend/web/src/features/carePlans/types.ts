import type { MedicineUsage } from './medicineOptions';
export type CarePlanStatus = 'ACTIVE' | 'DONE' | 'ARCHIVED';
export type CarePlanStepType = 'SPRAY' | 'FERTILIZE' | 'CULTURAL' | 'RECHECK' | 'HARVEST' | 'NOTE';
/** TASK-49: buổi làm gợi ý (sáng sớm / chiều mát). */
export type CareTimeOfDay = 'SANG_SOM' | 'CHIEU_MAT';
export const SUPPLY_MEDICINE_TYPE = 'Vật tư canh tác';
export type CarePlanStepStatus = 'TODO' | 'DONE' | 'SKIPPED';

export interface CarePlanStep {
  id: string;
  step_order: number;
  step_type: CarePlanStepType;
  title: string;
  scheduled_date: string | null;
  product_id: number | null;
  product_name: string | null;
  product_phi_days: number | null;
  product_is_allowed: boolean | null;
  dosage_text: string | null;
  status: CarePlanStepStatus;
  done_at: string | null;
  notes: string | null;
  time_of_day?: CareTimeOfDay | null;
}

/** TASK-49: cảnh báo quy tắc lịch (khoảng cách, số lần tối đa, ngày bận, trùng lịch phun) với bước người dùng tự sửa. */
export interface CarePlanScheduleWarning {
  code: 'INTERVAL_TOO_SHORT' | 'OVER_MAX' | 'BUSY_DAY' | 'SPRAY_CONFLICT' | string;
  step_id?: string | null;
  step_title?: string | null;
  detail?: string | null;
  message?: string;
}

export interface CarePlanPhiWarning {
  code: string;
  step_id?: string | null;
  step_title?: string | null;
  product_name?: string | null;
  scheduled_date?: string | null;
  phi_days?: number | null;
  last_safe_spray_date?: string | null;
  message: string;
}

export interface CarePlan {
  id: string;
  title: string;
  plant_id: number | null;
  plant_name: string | null;
  disease_code: string | null;
  disease_name_vi: string | null;
  location: string | null;
  harvest_date: string | null;
  status: CarePlanStatus;
  notes: string | null;
  last_conversation_id: string | null;
  row_version: number;
  days_to_harvest: number | null;
  max_phi_days: number | null;
  last_safe_spray_date: string | null;
  missing_fields: string[];
  phi_warnings: CarePlanPhiWarning[];
  schedule_warnings?: CarePlanScheduleWarning[];
  steps: CarePlanStep[];
  created_at: string;
  updated_at: string;
}

export interface CarePlanPlantOption {
  id: number;
  name: string;
}

export interface CarePlanDiseaseOption {
  classCode: string;
  plantName: string;
  commonNameVi: string;
}

export interface CarePlanMedicineOption {
  id: number;
  name: string;
  active_ingredient: string | null;
  medicine_type: string;
  phi_days: number | null;
  dosage_instruction: string | null;
  target_diseases?: string[] | null;
  usage_profile?: MedicineUsage | null;
}

export interface CarePlanConflictingStep {
  step_id: string;
  title: string;
  scheduled_date: string | null;
  product_name: string | null;
  phi_days: number;
  last_safe_spray_date: string;
}

export interface CarePlanApiError {
  status: number;
  detail: string;
  error_code?: string | null;
  field?: string | null;
  last_safe_spray_date?: string | null;
  conflicting_steps?: CarePlanConflictingStep[] | null;
  /** TASK-49: bản nháp mới khi lịch đã cũ (409 SCHEDULE_STALE). */
  preview?: SchedulePreview | null;
}

export interface CreateCarePlanPayload {
  title: string;
  plant_id?: number | null;
  disease_code?: string | null;
  location?: string | null;
  harvest_date?: string | null;
  notes?: string | null;
  steps?: CreateCarePlanStepPayload[];
}

export interface UpdateCarePlanPayload {
  title?: string;
  plant_id?: number | null;
  clear_plant_id?: boolean;
  disease_code?: string | null;
  clear_disease_code?: boolean;
  location?: string | null;
  clear_location?: boolean;
  harvest_date?: string | null;
  clear_harvest_date?: boolean;
  status?: CarePlanStatus;
  notes?: string | null;
  row_version?: number;
}

export interface CreateCarePlanStepPayload {
  step_order?: number;
  step_type: CarePlanStepType;
  title: string;
  scheduled_date?: string | null;
  product_id?: number | null;
  dosage_text?: string | null;
  status?: CarePlanStepStatus;
  notes?: string | null;
  time_of_day?: CareTimeOfDay | null;
  /** Phiên bản (xmin) của kế hoạch chứa bước; server trả 409 nếu kế hoạch đã đổi ở tab khác. */
  row_version?: number;
}

export interface UpdateCarePlanStepPayload {
  step_order?: number;
  step_type?: CarePlanStepType;
  title?: string;
  scheduled_date?: string | null;
  clear_scheduled_date?: boolean;
  product_id?: number | null;
  clear_product_id?: boolean;
  dosage_text?: string | null;
  time_of_day?: CareTimeOfDay | null;
  clear_time_of_day?: boolean;
  status?: CarePlanStepStatus;
  notes?: string | null;
  /** Phiên bản (xmin) của kế hoạch chứa bước; server trả 409 nếu kế hoạch đã đổi ở tab khác. */
  row_version?: number;
}

// ============================================================================
// TASK-39: Agent Read/Write, Proposals, Revisions & Drag-and-Drop
// ============================================================================

export type CarePlanOperationKind =
  | 'create_plan'
  | 'update_plan'
  | 'delete_plan'
  | 'add_step'
  | 'update_step'
  | 'delete_step';

export interface CarePlanOperation {
  op: CarePlanOperationKind;
  step_id?: string | null;
  title?: string | null;
  plant_name?: string | null;
  plant_id?: number | null;
  clear_plant_id?: boolean | null;
  disease_code?: string | null;
  disease_name_vi?: string | null;
  clear_disease_code?: boolean | null;
  location?: string | null;
  clear_location?: boolean | null;
  harvest_date?: string | null;
  clear_harvest_date?: boolean | null;
  status?: string | null;
  notes?: string | null;
  step_order?: number | null;
  step_type?: CarePlanStepType | null;
  scheduled_date?: string | null;
  clear_scheduled_date?: boolean | null;
  product_id?: number | null;
  clear_product_id?: boolean | null;
  dosage_text?: string | null;
  time_of_day?: CareTimeOfDay | null;
  steps?: CreateCarePlanStepPayload[] | null;
}

export type CarePlanProposalStatus = 'PENDING' | 'APPLIED' | 'DISMISSED' | 'EXPIRED' | 'FAILED';

export interface CarePlanProposal {
  id: string;
  care_plan_id: string | null;
  care_plan_title?: string | null;
  conversation_id?: string | null;
  trace_id?: string | null;
  operations: CarePlanOperation[];
  summary: string;
  status: CarePlanProposalStatus;
  failure_reason?: string | null;
  base_plan_xmin?: number | null;
  expires_at: string;
  resolved_at?: string | null;
  created_at: string;
  preview_last_safe_spray_date?: string | null;
  idempotent_replay?: boolean;
}

export interface ApplyCarePlanProposalResponse {
  proposal: CarePlanProposal;
  plan?: CarePlan | null;
  revision_ids: string[];
}

export type CarePlanActorType = 'USER' | 'LAVI' | 'EXPERT';

export interface CarePlanRevision {
  id: string;
  care_plan_id: string;
  step_id?: string | null;
  actor_type: CarePlanActorType;
  action: string;
  before_json?: string | null;
  after_json?: string | null;
  summary: string;
  trace_id?: string | null;
  conversation_id?: string | null;
  proposal_id?: string | null;
  undone_by_revision_id?: string | null;
  can_undo: boolean;
  created_at: string;
}

export interface PlanUpdateEvent {
  plan_id: string;
  plan_title: string;
  revision_ids: string[];
  summary: string;
  idempotent_replay?: boolean;
}

export interface PlanProposalEvent {
  proposal_id: string;
  care_plan_id?: string | null;
  care_plan_title?: string | null;
  summary: string;
  operations: CarePlanOperation[];
  expires_at?: string | null;
  preview_last_safe_spray_date?: string | null;
  idempotent_replay?: boolean;
  /** Các thẻ cũ bị thẻ này thay: máy chủ đã bỏ, màn hình cũng phải bỏ */
  superseded_proposal_ids?: string[];
}

export const CARE_PLAN_DRAG_MIME = 'application/x-lavitree-care-plan';

export interface CarePlanDragPayload {
  kind: 'plan' | 'step';
  planId: string;
  planTitle: string;
  stepId?: string;
  stepTitle?: string;
}

// ============================================================================
// TASK-49: Bộ lập lịch (gợi ý lịch phun / bón, ngày bận)
// ============================================================================

export interface CareScheduleBusyDate {
  date: string;
  note?: string | null;
}

export interface CareSchedulePreferences {
  /** 1 = Thứ Hai … 7 = Chủ nhật */
  busy_weekdays: number[];
  busy_dates: CareScheduleBusyDate[];
  max_sprays_per_day: number;
  preferred_time_of_day: CareTimeOfDay | null;
}

export interface ScheduleStep {
  step_type: CarePlanStepType;
  scheduled_date: string;
  time_of_day: CareTimeOfDay | null;
  product_id: number | null;
  product_name: string | null;
  dosage_text: string | null;
  title: string;
  /** Mã lý do: MOVED_RAIN:yyyy-MM-dd→yyyy-MM-dd, MOVED_BUSY…, LATE_INTERVAL, NO_ROTATION, SAME_DAY_SPRAY, SIMULATED_WEATHER */
  reasons: string[];
  forecast_available: boolean;
}

export interface ScheduleWarning {
  code: string;
  product_id: number | null;
  product_name: string | null;
  detail: string | null;
}

export interface ScheduleWeatherInfo {
  available: boolean;
  is_simulated: boolean;
  missing_location: boolean;
  forecast_until: string | null;
  /** TASK-69: openweather | openmeteo | simulated */
  provider?: string | null;
}

export interface SchedulePreview {
  plan_id: string;
  start_date: string;
  harvest_date: string | null;
  steps: ScheduleStep[];
  warnings: ScheduleWarning[];
  last_safe_spray_date: string | null;
  weather: ScheduleWeatherInfo;
  fingerprint: string;
  row_version: number;
}

export interface ScheduleApplyResponse {
  added_step_count: number;
  plan: CarePlan;
}
