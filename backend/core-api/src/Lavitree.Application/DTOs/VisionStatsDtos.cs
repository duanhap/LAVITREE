using System.Collections.Generic;

namespace Lavitree.Application.DTOs;

// TASK-44: GET /api/v1/admin/stats/vision và /vision/alerts.
// Controller tuần tự hoá bằng snake_case (khớp phiếu và tab Giám sát agent TASK-43).
// KHÔNG chứa PII: không UserId, email, SĐT, IP; chỉ số đếm, tỷ lệ, mã lớp, tên bệnh, phiên bản model.

public class VisionStatsDto
{
    public int Hours { get; set; }
    public string Bucket { get; set; } = "1h";
    public int BucketSeconds { get; set; }
    public string Timezone { get; set; } = "Asia/Ho_Chi_Minh";
    public double FromEpoch { get; set; }
    public double ToEpoch { get; set; }
    public int SloLatencyMs { get; set; }
    public double UncertaintyThreshold { get; set; } = 0.90;
    public double LowVegetationThreshold { get; set; } = 0.05;
    public VisionKpisDto Kpis { get; set; } = new();
    public List<VisionTimeseriesPointDto> Timeseries { get; set; } = new();
    public List<VisionHistogramBinDto> ConfidenceHistogram { get; set; } = new();
    public VisionClassDistributionDto ClassDistribution { get; set; } = new();
    public VisionDriftDto Drift { get; set; } = new();
    public VisionExpertAccuracyDto ExpertAccuracy { get; set; } = new();
    public VisionHealthDto Health { get; set; } = new();
}

public class VisionKpisDto
{
    public int Requests { get; set; }
    public VisionOutcomeCountsDto Outcomes { get; set; } = new();
    public double? ConfidentRatePct { get; set; }
    public double? UncertainRatePct { get; set; }
    /// <summary>Số lượt nhận diện được = CONFIDENT + UNCERTAIN (mẫu số của histogram, trung vị confidence, phân bố lớp).</summary>
    public int Recognized { get; set; }
    /// <summary>UNCERTAIN / (CONFIDENT + UNCERTAIN): đúng bằng tỷ lệ phần dưới ngưỡng của histogram.</summary>
    public double? UncertainOfRecognizedPct { get; set; }
    public double? OodRatePct { get; set; }
    public double? InvalidImageRatePct { get; set; }
    public double? AiUnavailableRatePct { get; set; }
    public double? StorageErrorRatePct { get; set; }
    public double? InternalErrorRatePct { get; set; }
    /// <summary>AI_UNAVAILABLE + STORAGE_ERROR + INTERNAL_ERROR (lỗi phía hệ thống).</summary>
    public double? ErrorRatePct { get; set; }
    /// <summary>VegetationRatio &lt; 0,05 trên số ảnh có VegetationRatio (đã tới model).</summary>
    public double? LowVegetationRatePct { get; set; }
    public double? InferenceP50Ms { get; set; }
    public double? InferenceP95Ms { get; set; }
    public double? TotalP50Ms { get; set; }
    public double? TotalP95Ms { get; set; }
    public double? TotalP99Ms { get; set; }
    public double? MedianConfidence { get; set; }
    public double? GuestSharePct { get; set; }
    public List<VisionModelVersionDto> ModelVersions { get; set; } = new();
}

public class VisionOutcomeCountsDto
{
    public int Confident { get; set; }
    public int Uncertain { get; set; }
    public int Ood { get; set; }
    public int InvalidImage { get; set; }
    public int AiUnavailable { get; set; }
    public int StorageError { get; set; }
    public int InternalError { get; set; }
}

public class VisionModelVersionDto
{
    public string ModelVersion { get; set; } = string.Empty;
    public int Requests { get; set; }
}

public class VisionTimeseriesPointDto
{
    public string BucketStart { get; set; } = string.Empty;
    public double FromEpoch { get; set; }
    public double ToEpoch { get; set; }
    public int Requests { get; set; }
    public int Confident { get; set; }
    public int Uncertain { get; set; }
    public int Ood { get; set; }
    public int InvalidImage { get; set; }
    public int AiUnavailable { get; set; }
    public int StorageError { get; set; }
    public int InternalError { get; set; }
    /// <summary>Tổng 3 outcome lỗi hệ thống.</summary>
    public int Errors { get; set; }
    public double? TotalP95Ms { get; set; }
    public double? InferenceP95Ms { get; set; }
    public double? MedianConfidence { get; set; }
}

public class VisionHistogramBinDto
{
    public double From { get; set; }
    public double To { get; set; }
    public int Count { get; set; }
}

public class VisionClassDistributionDto
{
    public int Total { get; set; }
    public int BaselineTotal { get; set; }
    public double BaselineFromEpoch { get; set; }
    public double BaselineToEpoch { get; set; }
    public List<VisionClassShareDto> Classes { get; set; } = new();
}

public class VisionClassShareDto
{
    public string ClassCode { get; set; } = string.Empty;
    public string? DiseaseName { get; set; }
    public string? PlantName { get; set; }
    public int Count { get; set; }
    public double Pct { get; set; }
    public int BaselineCount { get; set; }
    public double? BaselinePct { get; set; }
    /// <summary>Pct − BaselinePct (điểm %), null nếu chưa có baseline.</summary>
    public double? DeltaPct { get; set; }
}

public class VisionDriftDto
{
    public int MinSamples { get; set; }
    public int WeekRequests { get; set; }
    public double? WeekMedianConfidence { get; set; }
    public double? BaselineMedianConfidence { get; set; }
    public double? Delta { get; set; }
    public double? BaselineBandMin { get; set; }
    public double? BaselineBandMax { get; set; }
    public List<VisionWeeklyMedianDto> Weeks { get; set; } = new();
    /// <summary>Khoảng cách Jensen–Shannon (log2, 0..1) giữa phân bố lớp 7 ngày qua và 4 tuần trước đó.</summary>
    public double? ClassShiftScore { get; set; }
}

public class VisionWeeklyMedianDto
{
    /// <summary>0 = 7 ngày gần nhất, 1..4 = các tuần baseline.</summary>
    public int WeeksAgo { get; set; }
    public double FromEpoch { get; set; }
    public double ToEpoch { get; set; }
    public int Requests { get; set; }
    public double? MedianConfidence { get; set; }
}

public class VisionExpertAccuracyDto
{
    public int Reviewed { get; set; }
    public int Correct { get; set; }
    public int Incorrect { get; set; }
    public int Inconclusive { get; set; }
    public double? AccuracyPct { get; set; }
    public bool LowSample { get; set; }
    public int MinSample { get; set; }
    /// <summary>Cửa sổ tính độ chính xác (giờ): max(hours, 720). Thẻ KPI, biểu đồ và cảnh báo dùng chung số này.</summary>
    public int WindowHours { get; set; }
    public List<VisionClassAccuracyDto> PerClass { get; set; } = new();
    public List<VisionConfusionDto> Confusions { get; set; } = new();
    /// <summary>Bệnh chuyên gia tự nhập vì danh mục chưa có, gộp theo tên (không phân biệt hoa thường).</summary>
    public List<VisionOtherDiseaseDto> OtherDiseases { get; set; } = new();
}

public class VisionOtherDiseaseDto
{
    public string PlantName { get; set; } = string.Empty;
    public string DiseaseName { get; set; } = string.Empty;
    public int Count { get; set; }
}

public class VisionClassAccuracyDto
{
    public string ClassCode { get; set; } = string.Empty;
    public string? DiseaseName { get; set; }
    public int Cases { get; set; }
    public int Correct { get; set; }
    public int Incorrect { get; set; }
    public int Inconclusive { get; set; }
    public double? AccuracyPct { get; set; }
}

public class VisionConfusionDto
{
    public string PredictedClassCode { get; set; } = string.Empty;
    public string? PredictedName { get; set; }
    public int ExpertDiseaseId { get; set; }
    public string ExpertClassCode { get; set; } = string.Empty;
    public string? ExpertName { get; set; }
    public int Count { get; set; }
}

public class VisionHealthDto
{
    public bool Reachable { get; set; }
    public bool? ModelLoaded { get; set; }
    public string? ModelVersion { get; set; }
    public double? OodThreshold { get; set; }
    public int? NumClasses { get; set; }
    public double? LatencyMs { get; set; }
    public string CheckedAt { get; set; } = string.Empty;
}

public class VisionAlertsResponseDto
{
    public double EvaluatedAtEpoch { get; set; }
    public VisionHealthDto Health { get; set; } = new();
    public List<VisionAlertDto> Alerts { get; set; } = new();
}

/// <summary>Cùng cấu trúc cảnh báo với TASK-43 (MonitoringAlert trên web).</summary>
public class VisionAlertDto
{
    public string Name { get; set; } = string.Empty;
    public string Severity { get; set; } = "warning";
    public string Summary { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public double Value { get; set; }
    public double Threshold { get; set; }
    public int WindowMinutes { get; set; }
    public int Requests { get; set; }
    public string Since { get; set; } = string.Empty;
    public string RunbookUrl { get; set; } = string.Empty;
    public string TracesLink { get; set; } = string.Empty;
}
