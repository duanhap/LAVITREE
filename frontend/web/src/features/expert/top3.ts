/** Các khả năng khác lúc khám, lưu dạng JSON trong hồ sơ; dữ liệu hỏng thì coi như không có. */
export function parseTop3(json?: string | null): { class_code: string; disease_name: string; confidence: number }[] {
  if (!json) return [];
  try {
    const raw: unknown = JSON.parse(json);
    if (!Array.isArray(raw)) return [];
    return raw
      .map((t: Record<string, unknown>) => ({
        class_code: String(t?.class_code ?? t?.ClassCode ?? ''),
        disease_name: String(t?.disease_name ?? t?.DiseaseName ?? ''),
        confidence: Number(t?.confidence ?? t?.Confidence ?? 0),
      }))
      .filter((t) => t.class_code || t.disease_name);
  } catch {
    return [];
  }
}
