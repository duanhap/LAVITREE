using System.Text.Json.Serialization;

namespace Lavitree.Application.DTOs;

/// <summary>TASK-73 phần 2: dòng thời gian hành trình hồi phục của một kế hoạch (GET /care-plans/{id}/timeline).</summary>
public class CarePlanTimelineResponse
{
    [JsonPropertyName("plan_id")]
    public Guid PlanId { get; set; }

    [JsonPropertyName("plan_title")]
    public string PlanTitle { get; set; } = string.Empty;

    [JsonPropertyName("plant_id")]
    public int? PlantId { get; set; }

    [JsonPropertyName("plant_name")]
    public string? PlantName { get; set; }

    [JsonPropertyName("harvest_date")]
    public string? HarvestDate { get; set; }

    [JsonPropertyName("diagnoses")]
    public List<CarePlanTimelineDiagnosisDto> Diagnoses { get; set; } = new();

    [JsonPropertyName("completed_steps")]
    public List<CarePlanTimelineStepDto> CompletedSteps { get; set; } = new();

    [JsonPropertyName("events")]
    public List<CarePlanTimelineEventDto> Events { get; set; } = new();
}

public class CarePlanTimelineDiagnosisDto
{
    [JsonPropertyName("id")]
    public Guid Id { get; set; }

    [JsonPropertyName("created_at")]
    public DateTime CreatedAt { get; set; }

    [JsonPropertyName("original_image_url")]
    public string OriginalImageUrl { get; set; } = string.Empty;

    [JsonPropertyName("gradcam_image_url")]
    public string? GradcamImageUrl { get; set; }

    [JsonPropertyName("plant_name")]
    public string PlantName { get; set; } = string.Empty;

    [JsonPropertyName("disease_name")]
    public string DiseaseName { get; set; } = string.Empty;

    [JsonPropertyName("class_code")]
    public string ClassCode { get; set; } = string.Empty;

    [JsonPropertyName("confidence")]
    public float Confidence { get; set; }

    [JsonPropertyName("is_uncertain")]
    public bool IsUncertain { get; set; }

    [JsonPropertyName("recovery_status")]
    public string? RecoveryStatus { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }

    [JsonPropertyName("expert_notes")]
    public string? ExpertNotes { get; set; }

    [JsonPropertyName("expert_verdict")]
    public string? ExpertVerdict { get; set; }

    [JsonPropertyName("expert_disease_name")]
    public string? ExpertDiseaseName { get; set; }
}

public class CarePlanTimelineStepDto
{
    [JsonPropertyName("id")]
    public Guid Id { get; set; }

    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("step_type")]
    public string StepType { get; set; } = string.Empty;

    [JsonPropertyName("scheduled_date")]
    public string? ScheduledDate { get; set; }

    [JsonPropertyName("done_at")]
    public DateTime? DoneAt { get; set; }

    [JsonPropertyName("product_name")]
    public string? ProductName { get; set; }
}

/// <summary>Một mốc trên dòng thời gian: DIAGNOSIS, EXPERT_CONCLUSION, STEP_DONE hoặc HARVEST_MILESTONE.</summary>
public class CarePlanTimelineEventDto
{
    [JsonPropertyName("kind")]
    public string Kind { get; set; } = string.Empty;

    [JsonPropertyName("occurred_at")]
    public DateTime OccurredAt { get; set; }

    [JsonPropertyName("sort_key")]
    public DateTime SortKey { get; set; }

    [JsonPropertyName("diagnosis_id")]
    public Guid? DiagnosisId { get; set; }

    [JsonPropertyName("title")]
    public string? Title { get; set; }

    [JsonPropertyName("subtitle")]
    public string? Subtitle { get; set; }

    [JsonPropertyName("image_url")]
    public string? ImageUrl { get; set; }

    [JsonPropertyName("gradcam_url")]
    public string? GradcamUrl { get; set; }

    [JsonPropertyName("class_code")]
    public string? ClassCode { get; set; }

    [JsonPropertyName("confidence")]
    public float? Confidence { get; set; }

    [JsonPropertyName("recovery_status")]
    public string? RecoveryStatus { get; set; }
}
