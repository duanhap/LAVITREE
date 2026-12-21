import type { ClassGuide, DiagnoseResponse } from './types.ts';

/**
 * Đổi kết quả trên trang sang bệnh của cây người dùng chọn (UAT 20/12 lỗi 5).
 * Giữ ảnh, độ tin cậy, top-3 của máy; ghi lại cây máy nhận ra lúc đầu để trang nói rõ.
 */
export function applyClassGuide(data: DiagnoseResponse, guide: ClassGuide): DiagnoseResponse {
  if (!data.result) return data;
  const original = data.plant_corrected_from ?? data.result.plant_name;
  return {
    ...data,
    plant_corrected_from: guide.plant_name === original ? null : original,
    result: {
      ...data.result,
      plant_name: guide.plant_name,
      disease_name: guide.disease_name,
      class_code: guide.class_code,
    },
    treatment_guidelines: guide.treatment_guidelines,
    recommended_products: guide.recommended_products,
    verified_sources: guide.verified_sources,
  };
}
