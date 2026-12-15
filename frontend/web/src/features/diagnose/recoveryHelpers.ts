export interface DiseaseSummaryItem {
  classCode: string;
  plantName: string;
  commonNameVi: string;
}

export interface PlanStepSummary {
  status: string;
  scheduled_date?: string | null;
}

export interface PlanSummaryForHelpers {
  plant_name?: string | null;
  steps?: PlanStepSummary[];
}

export const ALL_RECOVERY_STATUS_OPTIONS = [
  'Đang theo dõi',
  'Đã đỡ',
  'Đã khỏi',
  'Bị lại',
] as const;

/**
 * 73-1: Chỉ cho phép chọn "Đang theo dõi" khi ca khám đã gắn với một kế hoạch.
 */
export function filterRecoveryStatusOptions(hasActivePlan: boolean): string[] {
  return ALL_RECOVERY_STATUS_OPTIONS.filter(
    (opt) => opt !== 'Đang theo dõi' || hasActivePlan
  );
}

/**
 * 73-5: Đếm số việc TODO có ngày dự kiến < hôm nay trên toàn bộ kế hoạch.
 */
export function countOverdueSteps(
  plans: ReadonlyArray<PlanSummaryForHelpers>,
  todayIso: string
): number {
  let count = 0;
  for (const plan of plans) {
    for (const step of plan.steps ?? []) {
      if (
        step.status === 'TODO' &&
        typeof step.scheduled_date === 'string' &&
        step.scheduled_date.length > 0 &&
        step.scheduled_date < todayIso
      ) {
        count += 1;
      }
    }
  }
  return count;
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

