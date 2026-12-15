/** TASK-71: hỏi chuyên gia. Khớp với agent `expert_review` và Core `ExpertContextSnapshot`. */

export interface ExpertReason {
  code: string;
  text: string;
}

/** Câu trả lời này có được gửi chuyên gia không, Lavi có đề nghị không và vì sao. */
export interface ExpertReviewInfo {
  eligible: boolean;
  kinds?: string[];
  suggested: boolean;
  reasons: ExpertReason[];
}

export interface ExpertContextTurn {
  question: string;
  answer: string;
  at: string;
}

export interface ExpertContextImageCase {
  diagnosis_id: string;
  image_url: string;
  gradcam_url?: string | null;
  plant_name?: string | null;
  disease_name: string;
  class_code: string;
  confidence: number;
  is_uncertain: boolean;
  top3?: { class_code: string; disease_name: string; confidence: number }[];
  notes?: string | null;
  diagnosed_at?: string | null;
}

export interface ExpertContextCarePlan {
  id: string;
  title: string;
  plant_name?: string | null;
  location?: string | null;
  harvest_date?: string | null;
  steps: {
    title: string;
    step_type: string;
    status: string;
    scheduled_date?: string | null;
    product_name?: string | null;
  }[];
}

/** Bản chụp ngữ cảnh do Core tự dựng từ dữ liệu đã lưu. */
export interface ExpertContext {
  farmer_reason?: ExpertReason | null;
  lavi_reasons: ExpertReason[];
  plant_name?: string | null;
  previous_turns: ExpertContextTurn[];
  image_case?: ExpertContextImageCase | null;
  care_plan?: ExpertContextCarePlan | null;
}

export interface ExpertRequestPreview {
  farmer_name?: string | null;
  farmer_phone?: string | null;
  user_question: string;
  draft_answer: string;
  disease_name_vi?: string | null;
  harvest_days_left?: number | null;
  location?: string | null;
  context: ExpertContext;
  reason_options: ExpertReason[];
}
