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
