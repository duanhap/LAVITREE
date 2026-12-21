import type { ClassGuide, DiagnoseResponse } from './types.ts';

/**
 * Đổi kết quả trên trang sang cây hoặc bệnh người dùng chọn (UAT 20/12 lỗi 5, UAT 22/12).
 * Giữ ảnh, độ tin cậy, top-3 của máy; nhớ kết quả máy đưa ra lúc đầu để trang nói rõ và cho đổi lại.
 */
export function applyClassGuide(data: DiagnoseResponse, guide: ClassGuide): DiagnoseResponse {
  if (!data.result) return data;
  const machine = data.machine_pick ?? {
    class_code: data.result.class_code,
    plant_name: data.result.plant_name,
    disease_name: data.result.disease_name,
  };
  return {
    ...data,
    machine_pick: guide.class_code === machine.class_code ? null : machine,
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
