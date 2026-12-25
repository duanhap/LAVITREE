import type { UsageProfile } from './lib/usage-profile';

export interface DiseaseOption {
  /** Id bệnh (API `/diseases` luôn trả; dùng cho ô chọn bệnh đúng khi thẩm định, TASK-44). */
  id: number;
  classCode: string;
  plantName: string;
  commonNameVi: string;
}

export interface ParagraphItem {
  id: string;
  text: string;
  suggested_unit_type: string | null;
  /** Bệnh AI gợi ý cho riêng đoạn này; bài nhiều bệnh thì mỗi đoạn một khác */
  suggested_model_class?: string | null;
  mentions?: Array<{ text: string; kind: string }>;
}

export interface SuggestedMetadata {
  model_class?: string | null;
  source_title?: string | null;
  organization?: string | null;
  published_date?: string | null;
}

export interface IngestionResponse {
  ingestion_id: string;
  expires_at: string;
  article_length?: number;
  paragraphs: ParagraphItem[];
  suggested_metadata?: SuggestedMetadata | null;
  ai_suggestion_available: boolean;
  /** Số đoạn đã bỏ vì AI viết khác chữ trong bài */
  rewritten_dropped_count?: number;
}

export interface KnowledgeSourceItem {
  id: string;
  modelClass: string;
  plantName: string;
  diseaseName: string;
  sourceUrl: string;
  sourceTitle: string;
  organization: string;
  publishedDate?: string;
  sourceScope?: string;
  matchLevel?: string;
  evidenceText: string;
  contentType: string;
  hasCultivationTechnique?: boolean;
  unitType?: string;
  isVerbatim: boolean;
  isManualApproved: boolean;
  reviewerNotes?: string;
  createdAt: string;
}

export interface MedicineItem {
  id: number;
  name: string;
  active_ingredient?: string;
  medicine_type: string;
  price: number;
  unit?: string;
  dosage_instruction: string;
  phi_days?: number | null;
  is_allowed: boolean;
  rain_resistant: boolean;
  stock_quantity: number;
  availability?: string; // IN_STOCK | OUT_OF_STOCK | NOT_SOLD
  info_source_url?: string;
  image_url?: string;
  target_diseases?: string[]; // ClassCode các bệnh hại gắn với sản phẩm
  usage_profile?: UsageProfile | null; // Phiếu cách dùng (TASK-18)
}

export interface ProductSuggestionItem {
  id: number;
  knowledge_source_id: string;
  model_class: string;
  plant_name: string;
  disease_name: string;
  mention_text: string;
  kind: string; // CHEMICAL | BIOLOGICAL | SUPPLY | PRACTICE
  status: string; // PENDING | ADDED | LINKED | DISMISSED
  product_id?: number | null;
  product_name?: string | null;
  evidence_text?: string;
  source_url?: string;
  source_title?: string;
  created_at: string;
  resolved_at?: string | null;
}

export interface EscalationItem {
  id: string;
  userId?: string;
  userName: string;
  userPhone?: string;
  diseaseName: string;
  plantName: string;
  classCode: string;
  confidence: number;
  originalImageUrl?: string;
  gradCamImageUrl?: string;
  notes?: string;
  expertNotes?: string;
  expertReviewedAt?: string;
  /** TASK-44: kết luận của chuyên gia về kết quả model. */
  expertVerdict?: 'CORRECT' | 'INCORRECT' | 'INCONCLUSIVE' | null;
  expertDiseaseId?: number | null;
  expertDiseaseName?: string | null;
  expertClassCode?: string | null;
  /** Bệnh và cây chuyên gia tự nhập khi danh mục chưa có. */
  expertOtherDisease?: string | null;
  expertOtherPlant?: string | null;
  /** TASK-71: máy có chắc không và các khả năng khác (JSON đã lưu lúc khám) */
  isUncertain?: boolean;
  top3Json?: string | null;
  createdAt: string;
}

export interface KnowledgeImageItem {
  id: number;
  model_class: string;
  plant_name: string;
  disease_name: string;
  source_url: string;
  image_url: string;
  storage_key?: string | null;
  caption: string;
  plant_part: string; // LEAF | FRUIT | STEM | WHOLE_PLANT
  credit: string;
  license_note?: string | null;
  is_manual_approved: boolean;
  created_at: string;
}

export interface GroupedArticle {
  key: string;
  sourceTitle: string;
  sourceUrl: string;
  organization: string;
  sourceScope: 'Việt Nam' | 'Quốc tế';
  primaryPlantName: string;
  primaryDiseaseName: string;
  primaryModelClass: string;
  diseasesList: Array<{ plantName: string; diseaseName: string; modelClass: string }>;
  paragraphs: KnowledgeSourceItem[];
  approvedCount: number;
  totalCount: number;
}

export interface DuplicatePair {
  idA: string;
  idB: string;
  indexA: number;
  indexB: number;
  textA: string;
  textB: string;
  similarity: number;
}

export type AdminTabKey = 'ingestion' | 'curation' | 'images' | 'inventory' | 'escalations';

export interface AdminDashboardProps {
  defaultTab?: AdminTabKey;
}

