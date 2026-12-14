export type ResultStatusType = 'ood' | 'uncertain' | 'confusion' | 'reference';

/**
 * Suy ra trạng thái chẩn đoán duy nhất theo thứ tự ưu tiên:
 * 1. is_ood = true -> 'ood'
 * 2. is_uncertain = true -> 'uncertain'
 * 3. có confusion_group -> 'confusion'
 * 4. còn lại -> 'reference'
 *
 * Tham chiếu SSOT: docs/spec/classes.md mục 3-4 và docs/architecture/ui-ux.md mục 4
 */
export function getResultStatus(
  isOod?: boolean | null,
  isUncertain?: boolean | null,
  confusionGroup?: string | null
): ResultStatusType {
  if (isOod) {
    return 'ood';
  }
  if (isUncertain) {
    return 'uncertain';
  }
  if (confusionGroup && confusionGroup.trim().length > 0) {
    return 'confusion';
  }
  return 'reference';
}

export type HealthyBannerType = 'healthy' | 'maybe_healthy' | null;

/**
 * loi-code/18: khung "cây hoàn toàn khỏe mạnh" chỉ hiện khi model chắc chắn.
 * Lớp khỏe nhưng is_uncertain -> 'maybe_healthy' (nhắc chụp lại); OOD hoặc lớp bệnh -> null.
 */
export function getHealthyBanner(
  classCode?: string | null,
  diseaseName?: string | null,
  isOod?: boolean | null,
  isUncertain?: boolean | null
): HealthyBannerType {
  const healthy =
    (classCode ?? '').toLowerCase().endsWith('___healthy') ||
    (diseaseName ?? '').toLowerCase().includes('khỏe mạnh');
  if (!healthy || isOod) return null;
  return isUncertain ? 'maybe_healthy' : 'healthy';
}

/**
 * TASK-68 đợt 2: dòng mức độ cạnh tên cây. Kết quả chưa chắc chắn hoặc ảnh không phải lá thì không dọa
 * "Nghiêm trọng / Khẩn cấp / 24-48h" (Core đã đổi ở gốc; đây giữ an toàn cho bản ghi cũ trong lịch sử).
 */
export function severityLabel(
  severityLevel?: string | null,
  isOod?: boolean | null,
  isUncertain?: boolean | null,
  healthyBanner?: HealthyBannerType
): string | null {
  if (isOod) return null;
  if (isUncertain) return healthyBanner === 'maybe_healthy' ? 'Có thể khỏe mạnh (chưa chắc chắn)' : 'Chưa chắc chắn (nên chụp lại để kiểm tra)';
  return severityLevel?.trim() || null;
}
