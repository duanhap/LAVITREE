import type { DiagnoseResponse } from './types.ts';

/** Chuyên gia đã kết luận máy đoán đúng bệnh. */
export function expertConfirmed(data: Pick<DiagnoseResponse, 'expert_verdict'> | null | undefined): boolean {
  return (data?.expert_verdict ?? '').toUpperCase() === 'CORRECT';
}

/**
 * "Chưa chắc chắn" sau khi tính kết luận của chuyên gia: máy chưa chắc nhưng chuyên gia đã xác nhận đúng bệnh
 * thì thôi ẩn thuốc và thôi khuyên chụp lại (UAT 21/12: ca mốc sương khoai tây 56% đã có kết luận mà thuốc vẫn ẩn).
 */
export function effectiveUncertain(data: Pick<DiagnoseResponse, 'is_uncertain' | 'expert_verdict'>): boolean {
  return data.is_uncertain && !expertConfirmed(data);
}
