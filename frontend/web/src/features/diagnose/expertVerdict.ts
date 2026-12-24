import type { DiagnoseResponse } from './types.ts';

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
