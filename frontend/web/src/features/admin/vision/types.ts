/** Kiểu dữ liệu tab "Nhận diện ảnh" (TASK-44), khớp `GET /api/v1/admin/stats/vision` và `/vision/alerts`. */
import type { BucketSize, MonitoringAlert } from '@/features/admin/monitoring/types';

export type VisionOutcomeKey =
  | 'confident'
  | 'uncertain'
  | 'ood'
  | 'invalid_image'
  | 'ai_unavailable'
  | 'storage_error'
  | 'internal_error';

export type VisionOutcomeCounts = Record<VisionOutcomeKey, number>;

export interface VisionKpis {
  requests: number;
  outcomes: VisionOutcomeCounts;
  confident_rate_pct: number | null;
  uncertain_rate_pct: number | null;
  /** CONFIDENT + UNCERTAIN: mẫu số của histogram, trung vị confidence, phân bố lớp. */
  recognized: number;
  /** UNCERTAIN / recognized: đúng bằng phần dưới ngưỡng của histogram. */
  uncertain_of_recognized_pct: number | null;
  ood_rate_pct: number | null;
  invalid_image_rate_pct: number | null;
  ai_unavailable_rate_pct: number | null;
  storage_error_rate_pct: number | null;
  internal_error_rate_pct: number | null;
  error_rate_pct: number | null;
  low_vegetation_rate_pct: number | null;
  inference_p50_ms: number | null;
  inference_p95_ms: number | null;
  total_p50_ms: number | null;
  total_p95_ms: number | null;
  total_p99_ms: number | null;
  median_confidence: number | null;
  guest_share_pct: number | null;
  model_versions: Array<{ model_version: string; requests: number }>;
}

export interface VisionTimeseriesPoint extends VisionOutcomeCounts {
  bucket_start: string;
  from_epoch: number;
  to_epoch: number;
  requests: number;
  errors: number;
  total_p95_ms: number | null;
  inference_p95_ms: number | null;
  median_confidence: number | null;
}

export interface VisionHistogramBin {
  from: number;
  to: number;
  count: number;
}

export interface VisionClassShare {
  class_code: string;
  disease_name: string | null;
  plant_name: string | null;
  count: number;
  pct: number;
  baseline_count: number;
  baseline_pct: number | null;
  delta_pct: number | null;
}

export interface VisionClassDistribution {
  total: number;
  baseline_total: number;
  baseline_from_epoch: number;
  baseline_to_epoch: number;
  classes: VisionClassShare[];
}

export interface VisionWeeklyMedian {
  weeks_ago: number;
  from_epoch: number;
  to_epoch: number;
  requests: number;
  median_confidence: number | null;
}

export interface VisionDrift {
  min_samples: number;
  week_requests: number;
  week_median_confidence: number | null;
  baseline_median_confidence: number | null;
  delta: number | null;
  baseline_band_min: number | null;
  baseline_band_max: number | null;
  weeks: VisionWeeklyMedian[];
  class_shift_score: number | null;
}

export interface VisionClassAccuracy {
  class_code: string;
  disease_name: string | null;
  cases: number;
  correct: number;
  incorrect: number;
  inconclusive: number;
  accuracy_pct: number | null;
}

export interface VisionConfusion {
  predicted_class_code: string;
  predicted_name: string | null;
  expert_disease_id: number;
  expert_class_code: string;
  expert_name: string | null;
  count: number;
}

/** Bệnh chuyên gia tự nhập vì danh mục chưa có. */
export interface VisionOtherDisease {
  plant_name: string;
  disease_name: string;
  count: number;
}

export interface VisionExpertAccuracy {
  reviewed: number;
  correct: number;
  incorrect: number;
  inconclusive: number;
  accuracy_pct: number | null;
  low_sample: boolean;
  min_sample: number;
  /** Cửa sổ tính (giờ) = max(hours, 720): ca chuyên gia ít nên luôn xét tối thiểu 30 ngày. */
  window_hours: number;
  per_class: VisionClassAccuracy[];
  confusions: VisionConfusion[];
  other_diseases?: VisionOtherDisease[];
}

export interface VisionHealth {
  reachable: boolean;
  model_loaded: boolean | null;
  model_version: string | null;
  ood_threshold: number | null;
  num_classes: number | null;
  latency_ms: number | null;
  checked_at: string;
}

export interface VisionStats {
  hours: number;
  bucket: BucketSize;
  bucket_seconds: number;
  timezone: string;
  from_epoch: number;
  to_epoch: number;
  slo_latency_ms: number;
  uncertainty_threshold: number;
  low_vegetation_threshold: number;
  kpis: VisionKpis;
  timeseries: VisionTimeseriesPoint[];
  confidence_histogram: VisionHistogramBin[];
  class_distribution: VisionClassDistribution;
  drift: VisionDrift;
  expert_accuracy: VisionExpertAccuracy;
  health: VisionHealth;
}

export interface VisionAlertsResponse {
  evaluated_at_epoch: number;
  health: VisionHealth;
  alerts: MonitoringAlert[];
}
