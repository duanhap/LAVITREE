export interface DiseaseSummaryItem {
  classCode: string;
  plantName: string;
  commonNameVi: string;
}

export interface PlanStepSummary {
  id?: string;
  title?: string;
  status: string;
  scheduled_date?: string | null;
}

export interface PlanSummaryForHelpers {
  id?: string;
  title?: string;
  plant_name?: string | null;
  steps?: PlanStepSummary[];
}

export interface OverdueStepItem {
  planId: string;
  planTitle: string;
  stepId: string;
  stepTitle: string;
  scheduledDate: string;
}

export const ALL_RECOVERY_STATUS_OPTIONS = [
  'Đang theo dõi',
  'Đã đỡ',
  'Đã khỏi',
  'Bị lại',
] as const;

/**
 * 73-11: Nhận diện bệnh do virus (ToMV, TYLCV) không thể chữa khỏi hoàn toàn.
 */
export function isViralDisease(classCode?: string | null): boolean {
  return (classCode ?? '').toLowerCase().includes('virus');
}

/** Bệnh chưa có thuốc chữa khỏi cây đã nhiễm: do virus, và vàng lá gân xanh trên cam (UAT 23/12). */
export function isIncurableDisease(classCode?: string | null): boolean {
  return isViralDisease(classCode) || (classCode ?? '').includes('Haunglongbing');
}

/**
 * 73-1 & 73-11: Chỉ cho phép chọn "Đang theo dõi" khi ca khám đã gắn với một kế hoạch.
 * Bệnh do virus không cho chọn "Đã khỏi".
 */
export function filterRecoveryStatusOptions(
  hasActivePlan: boolean,
  isViral = false
): string[] {
  return ALL_RECOVERY_STATUS_OPTIONS.filter((opt) => {
    if (opt === 'Đang theo dõi' && !hasActivePlan) return false;
    if (opt === 'Đã khỏi' && isViral) return false;
    return true;
  });
}

/**
 * 73-5 & 73-14: Trích xuất danh sách việc TODO có ngày dự kiến < hôm nay.
 */
export function findOverdueSteps(
  plans: ReadonlyArray<PlanSummaryForHelpers>,
  todayIso: string
): OverdueStepItem[] {
  const overdue: OverdueStepItem[] = [];
  for (const plan of plans) {
    for (const step of plan.steps ?? []) {
      if (
        step.status === 'TODO' &&
        typeof step.scheduled_date === 'string' &&
        step.scheduled_date.length > 0 &&
        step.scheduled_date < todayIso
      ) {
        overdue.push({
          planId: plan.id ?? '',
          planTitle: plan.title ?? '',
          stepId: step.id ?? '',
          stepTitle: step.title ?? 'Việc cần làm',
          scheduledDate: step.scheduled_date,
        });
      }
    }
  }
  return overdue.sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
}

/**
 * 73-5: Đếm số việc TODO có ngày dự kiến < hôm nay trên toàn bộ kế hoạch.
 */
export function countOverdueSteps(
  plans: ReadonlyArray<PlanSummaryForHelpers>,
  todayIso: string
): number {
  return findOverdueSteps(plans, todayIso).length;
}

/**
 * 73-6: Lọc Sổ tay bệnh theo đúng cây đang trồng (không trộn thêm cây khác nếu ít hơn 3).
 * Nếu người dùng chưa trồng cây nào thì trả về 3 bệnh phổ biến với hasOwnedPlants = false.
 */
export function selectHandbookDiseases(
  allDiseases: ReadonlyArray<DiseaseSummaryItem>,
  planPlantNames: ReadonlyArray<string | null | undefined>
): { hasOwnedPlants: boolean; items: DiseaseSummaryItem[] } {
  if (allDiseases.length === 0) {
    return { hasOwnedPlants: false, items: [] };
  }

  const ownedSet = new Set(
    planPlantNames
      .map((name) => (name ?? '').trim().toLowerCase())
      .filter((name) => name.length > 0)
  );

  if (ownedSet.size > 0) {
    const matching = allDiseases.filter((d) =>
      ownedSet.has(d.plantName.trim().toLowerCase())
    );
    return {
      hasOwnedPlants: true,
      items: matching.slice(0, 3),
    };
  }

  return {
    hasOwnedPlants: false,
    items: allDiseases.slice(0, 3),
  };
}

