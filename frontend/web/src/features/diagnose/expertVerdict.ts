import type { DiagnoseResponse } from './types.ts';
import type { HarvestChoice } from './harvestRule.ts';

/** Chuyên gia đã kết luận máy đoán đúng bệnh. */
export function expertConfirmed(data: Pick<DiagnoseResponse, 'expert_verdict'> | null | undefined): boolean {
  return (data?.expert_verdict ?? '').toUpperCase() === 'CORRECT';
}

/** Chuyên gia đã chọn bệnh khác với bệnh máy đoán: result trong dữ liệu là bệnh của chuyên gia. */
export function expertCorrected(data: Pick<DiagnoseResponse, 'expert_disease_name'> | null | undefined): boolean {
  return Boolean(data?.expert_disease_name);
}

/**
 * "Chưa chắc chắn" sau khi tính kết luận của chuyên gia: máy chưa chắc nhưng chuyên gia đã xác nhận đúng bệnh
 * thì thôi ẩn thuốc và thôi khuyên chụp lại (UAT 21/12: ca mốc sương khoai tây 56% đã có kết luận mà thuốc vẫn ẩn).
 * Chuyên gia chọn bệnh khác cũng vậy: hướng dẫn đã là của bệnh đó (24/12).
 */
export function effectiveUncertain(data: Pick<DiagnoseResponse, 'is_uncertain' | 'expert_verdict' | 'expert_disease_name'>): boolean {
  return data.is_uncertain && !expertConfirmed(data) && !expertCorrected(data);
}

/** Máy chủ có kết luận mà trang đang mở chưa có (lần đầu, hoặc chuyên gia vừa sửa kết luận). */
export function hasNewConclusion(data: Pick<DiagnoseResponse, 'expert_reviewed_at'>, shownAt: string | null | undefined): boolean {
  return Boolean(data.expert_reviewed_at) && data.expert_reviewed_at !== (shownAt ?? null);
}

export function conclusionHeadline(data: Pick<DiagnoseResponse, 'expert_verdict' | 'expert_disease_name' | 'result'>): string {
  if (expertCorrected(data)) return `Chuyên gia kết luận: ${data.expert_disease_name}`;
  if (expertConfirmed(data)) return `Chuyên gia xác nhận: ${data.result?.disease_name ?? 'Lavi đoán đúng'}`;
  if ((data.expert_verdict ?? '').toUpperCase() === 'INCONCLUSIVE') return 'Chuyên gia chưa kết luận được từ ảnh này';
  return 'Chuyên gia đã trả lời';
}

/**
 * Mở Lavi với bệnh chuyên gia kết luận và câu nhờ lập kế hoạch soạn sẵn (không tự gửi).
 * Bệnh chuyên gia tự ghi (chưa có mã) vẫn lập được: kế hoạch mang tên bệnh đó và làm theo lời dặn.
 * null khi chưa rõ bệnh, lá khỏe, hoặc ca đã gắn kế hoạch đúng bệnh.
 */
export function conclusionPlanUrl(
  data: Pick<DiagnoseResponse, 'expert_verdict' | 'expert_disease_name' | 'expert_notes' | 'result' | 'care_plan_id' | 'care_plan_outdated'>
): string | null {
  const classCode = data.result?.class_code ?? '';
  if ((!classCode && !expertCorrected(data)) || classCode.endsWith('___healthy') || !(expertConfirmed(data) || expertCorrected(data))) return null;
  if (data.care_plan_id && !data.care_plan_outdated) return null;
  return planRequestUrl(data.result, data.expert_notes?.trim() ? ' theo lời chuyên gia dặn' : '');
}

/**
 * Máy đã chắc bệnh: trang kết quả có sẵn cách chữa và thuốc, việc còn lại là xếp lịch. Nút chính mở Lavi với
 * câu nhờ lập kế hoạch soạn sẵn (không tự gửi). null khi chưa chắc, lá khỏe, chưa có mã bệnh hoặc ca đã gắn
 * kế hoạch: khi đó giữ nút hỏi Lavi để khỏi tạo kế hoạch trùng.
 */
export function diagnosisPlanUrl(
  data: Pick<DiagnoseResponse, 'is_uncertain' | 'is_ood' | 'expert_verdict' | 'expert_disease_name' | 'result' | 'care_plan_id' | 'care_plan_outdated'>,
  harvestDays?: number | null
): string | null {
  const classCode = data.result?.class_code ?? '';
  if (!classCode || classCode.endsWith('___healthy') || data.is_ood || effectiveUncertain(data)) return null;
  if (data.care_plan_id && !data.care_plan_outdated) return null;
  const url = planRequestUrl(data.result, '');
  return harvestDays === null || harvestDays === undefined ? url : `${url}&harvest_days=${harvestDays}`;
}

/** Mở Lavi hỏi về bệnh này, kèm kế hoạch hoặc số ngày tới lúc hái đã trả lời. */
export function laviAskUrl(classCode: string | undefined, harvest: HarvestChoice | null): string {
  const params = new URLSearchParams({ class_code: classCode || '' });
  if (harvest?.source === 'plan' && harvest.planId) params.set('plan', harvest.planId);
  else if (harvest && harvest.days !== null) params.set('harvest_days', String(harvest.days));
  return `/chat?${params.toString()}`;
}

function planRequestUrl(result: DiagnoseResponse['result'], byExpert: string): string {
  const classCode = result?.class_code ?? '';
  const disease = (result?.disease_name ?? 'bệnh này').replace(/^Bệnh /, 'bệnh ');
  const plant = (result?.plant_name ?? '').replace(/\s*\(.*\)\s*$/, '').toLowerCase();
  // Tên bệnh nhiều khi đã có tên cây ("Bệnh thối đen trên nho"), không lặp lại
  const onPlant = plant && !disease.toLowerCase().includes(plant) ? ` trên cây ${plant}` : '';
  const message = `Lập kế hoạch chữa ${disease}${onPlant}${byExpert} giúp tôi.`;
  return `/chat?${classCode ? `class_code=${encodeURIComponent(classCode)}&` : ''}message=${encodeURIComponent(message)}`;
}
