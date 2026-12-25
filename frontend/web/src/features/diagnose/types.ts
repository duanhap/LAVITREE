/**
 * Types cho phân hệ Khám lá (Diagnose) - Khớp 100% với api-contracts.md mục 3.1
 */

export interface Top3Item {
  class_code: string;
  disease_name: string;
  confidence: number;
}

/** Mức giống của ảnh với một cây; plant là phần trước "___" của mã lớp. */
export interface PlantScore {
  plant: string;
  confidence: number;
}

export interface DiagnoseResultData {
  plant_name: string;
  disease_name: string;
  class_code: string;
  confidence: number;
  severity_level: string;
  is_uncertain: boolean;
  confusion_group?: string | null;
  warning?: string | null;
  top3: Top3Item[];
}

export interface VisualEvidence {
  original_image_url: string;
  gradcam_image_url?: string | null;
}

export interface TreatmentStep {
  step_order: number;
  action_title: string;
  instructions: string;
  isolation_days?: string | null;
  /** B3: Core tính theo số ngày tới lúc hái (always | usable | blocked | needs_date) */
  harvest_status?: string;
}

export interface ProductItem {
  id: number;
  name: string;
  active_ingredient: string;
  price: number;
  unit: string;
  image_url?: string | null;
  dosage_instruction?: string | null;
  /** Thời gian cách ly trước khi hái (ngày), từ Products.PhiDays */
  phi_days?: number | null;
  /** "Hóa học", "Sinh học" hoặc "Vật tư canh tác" */
  medicine_type?: string | null;
  harvest_status?: string;
}

export interface VerifiedSource {
  organization: string;
  title: string;
  url: string;
}

export interface CarePlanMismatch {
  plan_id: string;
  plan_title: string;
  plan_plant_name: string;
  detected_plant_name: string;
}

export interface DiagnoseResponse {
  success: boolean;
  diagnosis_id?: string | null;
  is_ood: boolean;
  is_uncertain: boolean;
  warning?: string | null;
  notes?: string | null;
  care_plan_id?: string | null;
  care_plan_title?: string | null;
  care_plan_warning?: string | null;
  care_plan_mismatch?: CarePlanMismatch | null;
  recovery_status?: string | null;
  requires_expert?: boolean;
  expert_notes?: string | null;
  expert_reviewed_at?: string | null;
  /** loi-code 13.3: bệnh đúng chuyên gia chọn khi kết luận Lavi đoán sai */
  expert_disease_name?: string | null;
  expert_class_code?: string | null;
  /** Bệnh Lavi đoán lúc đầu; result là bệnh đang áp dụng (theo chuyên gia nếu đã sửa) */
  predicted_disease_name?: string | null;
  /** Lavi tự báo chưa chắc; is_uncertain về false khi chuyên gia đã kết luận */
  predicted_uncertain?: boolean;
  /** Kế hoạch đang gắn được lập cho bệnh Lavi đoán sai */
  care_plan_outdated?: boolean;
  /** CORRECT | INCORRECT | INCONCLUSIVE, có sau khi chuyên gia kết luận */
  expert_verdict?: string | null;
  /** UAT 22/12: cây người dùng chọn trước khi khám (chỉ có ở lượt khám, không lưu vào lịch sử). */
  plant_hint?: string | null;
  /** Cây máy tự nhận, chỉ khi khác cây người dùng chọn. */
  auto_plant_name?: string | null;
  /** Lượt xem lại cây thấy cây khác kết quả của máy: mã cây hoặc "other". */
  plant_doubt?: string | null;
  /** Máy phân vân giữa các cây nào, chỉ khi khác cây người dùng chọn. */
  plant_scores?: PlantScore[] | null;
  result?: DiagnoseResultData | null;
  visual_evidence?: VisualEvidence | null;
  treatment_guidelines: TreatmentStep[];
  recommended_products: ProductItem[];
  verified_sources: VerifiedSource[];
}

/** UAT 20/12 lỗi 5: cùng bệnh trên cây khác, để người dùng chọn lại cây ở trang kết quả. */
export interface ClassOption {
  class_code: string;
  plant_name: string;
  disease_name: string;
}

/** GET /diagnose/class-guide/{code}: cách chữa của một mã bệnh. */
export interface ClassGuide extends ClassOption {
  treatment_guidelines: TreatmentStep[];
  recommended_products: ProductItem[];
  verified_sources: VerifiedSource[];
  other_plants: ClassOption[];
}
