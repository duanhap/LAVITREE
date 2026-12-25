using System.Text.Json.Serialization;

namespace Lavitree.Application.DTOs;

/// <summary>Ảnh người dùng gửi lên, tách khỏi IFormFile để tầng Service không phụ thuộc ASP.NET Core.</summary>
public sealed record DiagnosisImage(string FileName, long Length, Func<Stream> OpenRead);

public class RequestExpertDto
{
    [JsonPropertyName("farmer_notes")]
    public string? FarmerNotes { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes
    {
        get => FarmerNotes;
        set { if (!string.IsNullOrWhiteSpace(value)) FarmerNotes = value; }
    }
}

public class RequestExpertResultDto
{
    [JsonPropertyName("diagnosis_id")]
    public Guid DiagnosisId { get; set; }

    [JsonPropertyName("requires_expert")]
    public bool RequiresExpert { get; set; }

    /// <summary>loi-code/05: ca đã gửi chuyên gia từ trước, lần này không đổi gì.</summary>
    [JsonPropertyName("already_sent")]
    public bool AlreadySent { get; set; }

    [JsonPropertyName("farmer_notes")]
    public string? FarmerNotes { get; set; }

    [JsonPropertyName("message")]
    public string Message { get; set; } = string.Empty;
}

public class ExpertReviewDto
{
    [JsonPropertyName("expert_notes")]
    public string ExpertNotes { get; set; } = string.Empty;

    /// <summary>TASK-44: CORRECT | INCORRECT | INCONCLUSIVE. Không bắt buộc (client cũ không gửi).</summary>
    [JsonPropertyName("expert_verdict")]
    public string? ExpertVerdict { get; set; }

    /// <summary>TASK-44: bệnh đúng theo chuyên gia. expert_verdict = INCORRECT thì cần trường này hoặc expert_other_disease.</summary>
    [JsonPropertyName("expert_disease_id")]
    public int? ExpertDiseaseId { get; set; }

    /// <summary>Bệnh tự nhập khi danh mục chưa có, đi cùng expert_other_plant.</summary>
    [JsonPropertyName("expert_other_disease")]
    public string? ExpertOtherDisease { get; set; }

    [JsonPropertyName("expert_other_plant")]
    public string? ExpertOtherPlant { get; set; }

    /// <summary>Đã xác nhận nhận lại ca đang do chuyên gia khác giữ.</summary>
    [JsonPropertyName("take_over")]
    public bool TakeOver { get; set; }
}

public class ExpertReviewResultDto
{
    /// <summary>Chỉ có khi bị chặn vì chuyên gia khác đang giữ ca.</summary>
    [JsonPropertyName("assigned_expert_name")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? AssignedExpertName { get; set; }

    [JsonPropertyName("diagnosis_id")]
    public Guid DiagnosisId { get; set; }

    [JsonPropertyName("farmer_notes")]
    public string? FarmerNotes { get; set; }

    [JsonPropertyName("expert_notes")]
    public string? ExpertNotes { get; set; }

    [JsonPropertyName("expert_reviewed_at")]
    public DateTime? ExpertReviewedAt { get; set; }

    [JsonPropertyName("expert_verdict")]
    public string? ExpertVerdict { get; set; }

    [JsonPropertyName("expert_disease_id")]
    public int? ExpertDiseaseId { get; set; }

    [JsonPropertyName("expert_other_disease")]
    public string? ExpertOtherDisease { get; set; }

    [JsonPropertyName("expert_other_plant")]
    public string? ExpertOtherPlant { get; set; }
}

/// <summary>Một ca trong danh sách chờ chuyên gia thẩm định.</summary>
public class EscalationItemDto
{
    public Guid Id { get; set; }
    public Guid? UserId { get; set; }
    public string? UserName { get; set; }
    public string? UserPhone { get; set; }
    public string DiseaseName { get; set; } = string.Empty;
    public string PlantName { get; set; } = string.Empty;
    public string ClassCode { get; set; } = string.Empty;
    public float Confidence { get; set; }
    public bool IsUncertain { get; set; }
    public string? Top3Json { get; set; }
    public string OriginalImageUrl { get; set; } = string.Empty;
    public string? GradCamImageUrl { get; set; }
    public string? Notes { get; set; }
    public string? FarmerNotes { get; set; }
    public string? ExpertNotes { get; set; }
    public DateTime? ExpertReviewedAt { get; set; }
    public string? ExpertVerdict { get; set; }
    public int? ExpertDiseaseId { get; set; }
    public string? ExpertDiseaseName { get; set; }
    public string? ExpertClassCode { get; set; }
    public string? ExpertOtherDisease { get; set; }
    public string? ExpertOtherPlant { get; set; }
    public DateTime CreatedAt { get; set; }
}

/// <summary>Kết quả PATCH /diagnose/history/{id}/recovery (TASK-73).</summary>
public class DiagnosisRecoveryResultDto
{
    [JsonPropertyName("id")]
    public Guid Id { get; set; }

    [JsonPropertyName("care_plan_id")]
    public Guid? CarePlanId { get; set; }

    [JsonPropertyName("care_plan_title")]
    public string? CarePlanTitle { get; set; }

    [JsonPropertyName("recovery_status")]
    public string? RecoveryStatus { get; set; }
}
