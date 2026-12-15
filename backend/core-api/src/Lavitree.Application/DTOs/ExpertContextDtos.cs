using System.Text.Json.Serialization;
using Lavitree.Application.Services;

namespace Lavitree.Application.DTOs;

/// <summary>
/// TASK-71: bản chụp ngữ cảnh gửi kèm phiếu hỏi chuyên gia. Core tự lấy từ dữ liệu đã lưu của chính chủ tại lúc gửi;
/// web chỉ gửi mã hội thoại, mã câu trả lời, lý do chọn sẵn và ghi chú.
/// </summary>
public sealed class ExpertContextSnapshot
{
    [JsonPropertyName("version")] public int Version { get; set; } = 1;
    [JsonPropertyName("captured_at")] public DateTime CapturedAt { get; set; }
    [JsonPropertyName("farmer_reason")] public ExpertReviewReason? FarmerReason { get; set; }
    [JsonPropertyName("lavi_reasons")] public List<ExpertReviewReason> LaviReasons { get; set; } = [];
    [JsonPropertyName("plant_name")] public string? PlantName { get; set; }
    [JsonPropertyName("previous_turns")] public List<ExpertContextTurn> PreviousTurns { get; set; } = [];
    [JsonPropertyName("image_case")] public ExpertContextImageCase? ImageCase { get; set; }
    [JsonPropertyName("care_plan")] public ExpertContextCarePlan? CarePlan { get; set; }
}

public sealed class ExpertContextTurn
{
    [JsonPropertyName("question")] public string Question { get; set; } = string.Empty;
    [JsonPropertyName("answer")] public string Answer { get; set; } = string.Empty;
    [JsonPropertyName("at")] public DateTime At { get; set; }
}

public sealed class ExpertContextImageCase
{
    [JsonPropertyName("diagnosis_id")] public Guid DiagnosisId { get; set; }
    [JsonPropertyName("image_url")] public string ImageUrl { get; set; } = string.Empty;
    [JsonPropertyName("gradcam_url")] public string? GradcamUrl { get; set; }
    [JsonPropertyName("plant_name")] public string? PlantName { get; set; }
    [JsonPropertyName("disease_name")] public string DiseaseName { get; set; } = string.Empty;
    [JsonPropertyName("class_code")] public string ClassCode { get; set; } = string.Empty;
    [JsonPropertyName("confidence")] public float Confidence { get; set; }
    [JsonPropertyName("is_uncertain")] public bool IsUncertain { get; set; }
    [JsonPropertyName("top3")] public List<Top3ItemDto> Top3 { get; set; } = [];
    [JsonPropertyName("notes")] public string? Notes { get; set; }
    [JsonPropertyName("diagnosed_at")] public DateTime DiagnosedAt { get; set; }
}

public sealed class ExpertContextCarePlan
{
    [JsonPropertyName("id")] public Guid Id { get; set; }
    [JsonPropertyName("title")] public string Title { get; set; } = string.Empty;
    [JsonPropertyName("plant_name")] public string? PlantName { get; set; }
    [JsonPropertyName("location")] public string? Location { get; set; }
    [JsonPropertyName("harvest_date")] public DateOnly? HarvestDate { get; set; }
    [JsonPropertyName("steps")] public List<ExpertContextPlanStep> Steps { get; set; } = [];
}

public sealed class ExpertContextPlanStep
{
    [JsonPropertyName("title")] public string Title { get; set; } = string.Empty;
    [JsonPropertyName("step_type")] public string StepType { get; set; } = string.Empty;
    [JsonPropertyName("status")] public string Status { get; set; } = string.Empty;
    [JsonPropertyName("scheduled_date")] public DateOnly? ScheduledDate { get; set; }
    [JsonPropertyName("product_name")] public string? ProductName { get; set; }
}
