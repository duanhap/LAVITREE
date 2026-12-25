using System.Text.Json;
using System.Text.Json.Serialization;
using Lavitree.Application.Services;

namespace Lavitree.Application.DTOs;

// TASK-14: lịch sử chat Lavi (STM), tóm tắt hội thoại và hồ sơ nông hộ (LTM).
// Tên khóa JSON và thứ tự thuộc tính giữ đúng như các đối tượng ẩn danh cũ trong ChatHistoryController.

public class UpsertFarmerProfileDto
{
    [JsonPropertyName("default_location")]
    public string? DefaultLocation { get; set; }

    [JsonPropertyName("primary_crops")]
    public List<string>? PrimaryCrops { get; set; }

    [JsonPropertyName("is_vietgap")]
    public bool IsVietGap { get; set; }

    [JsonPropertyName("is_organic")]
    public bool IsOrganic { get; set; }

    [JsonPropertyName("farm_notes")]
    public string? FarmNotes { get; set; }
}

public class InternalAppendTurnDto
{
    [JsonPropertyName("user_id")]
    public Guid UserId { get; set; }

    [JsonPropertyName("user_message")]
    public string UserMessage { get; set; } = string.Empty;

    [JsonPropertyName("agent_response")]
    public string AgentResponse { get; set; } = string.Empty;

    [JsonPropertyName("title")]
    public string? Title { get; set; }

    [JsonPropertyName("summary")]
    public string? Summary { get; set; }

    [JsonPropertyName("disease_code")]
    public string? DiseaseCode { get; set; }

    [JsonPropertyName("location")]
    public string? Location { get; set; }

    [JsonPropertyName("harvest_days_left")]
    public int? HarvestDaysLeft { get; set; }

    [JsonPropertyName("assistant_metadata")]
    public JsonElement? AssistantMetadata { get; set; }
}

public class ChatSessionSummaryDto
{
    [JsonPropertyName("conversation_id")] public string ConversationId { get; set; } = string.Empty;
    [JsonPropertyName("title")] public string Title { get; set; } = string.Empty;
    [JsonPropertyName("summary")] public string? Summary { get; set; }
    [JsonPropertyName("disease_code")] public string? DiseaseCode { get; set; }
    [JsonPropertyName("location")] public string? Location { get; set; }
    [JsonPropertyName("harvest_days_left")] public int? HarvestDaysLeft { get; set; }
    [JsonPropertyName("turn_count")] public int TurnCount { get; set; }
    [JsonPropertyName("created_at")] public DateTime CreatedAt { get; set; }
    [JsonPropertyName("updated_at")] public DateTime UpdatedAt { get; set; }
    [JsonPropertyName("last_message_at")] public DateTime LastMessageAt { get; set; }
}

public class ChatSessionListDto
{
    [JsonPropertyName("total")] public int Total { get; set; }
    [JsonPropertyName("items")] public List<ChatSessionSummaryDto> Items { get; set; } = new();
}

public class ChatMessageDto
{
    [JsonPropertyName("id")] public Guid Id { get; set; }
    [JsonPropertyName("role")] public string Role { get; set; } = string.Empty;
    [JsonPropertyName("content")] public string Content { get; set; } = string.Empty;
    [JsonPropertyName("metadata")] public object? Metadata { get; set; }
    [JsonPropertyName("expert_review")] public ExpertReviewDecision? ExpertReview { get; set; }
    [JsonPropertyName("sequence_number")] public int SequenceNumber { get; set; }
    [JsonPropertyName("created_at")] public DateTime CreatedAt { get; set; }
}

public class ChatSessionDetailDto
{
    [JsonPropertyName("conversation_id")] public string ConversationId { get; set; } = string.Empty;
    [JsonPropertyName("title")] public string Title { get; set; } = string.Empty;
    [JsonPropertyName("summary")] public string? Summary { get; set; }
    [JsonPropertyName("disease_code")] public string? DiseaseCode { get; set; }
    [JsonPropertyName("location")] public string? Location { get; set; }
    [JsonPropertyName("harvest_days_left")] public int? HarvestDaysLeft { get; set; }
    [JsonPropertyName("turn_count")] public int TurnCount { get; set; }
    [JsonPropertyName("created_at")] public DateTime CreatedAt { get; set; }
    [JsonPropertyName("updated_at")] public DateTime UpdatedAt { get; set; }
    [JsonPropertyName("last_message_at")] public DateTime LastMessageAt { get; set; }
    [JsonPropertyName("messages")] public List<ChatMessageDto> Messages { get; set; } = new();
}

public class DeletedChatSessionDto
{
    [JsonPropertyName("deleted")] public bool Deleted { get; set; } = true;
    [JsonPropertyName("conversation_id")] public string ConversationId { get; set; } = string.Empty;
}

public class FarmerProfileDto
{
    [JsonPropertyName("default_location")] public string? DefaultLocation { get; set; }
    [JsonPropertyName("primary_crops")] public List<string> PrimaryCrops { get; set; } = new();
    [JsonPropertyName("is_vietgap")] public bool IsVietGap { get; set; }
    [JsonPropertyName("is_organic")] public bool IsOrganic { get; set; }
    [JsonPropertyName("farm_notes")] public string? FarmNotes { get; set; }
    [JsonPropertyName("updated_at")] public DateTime? UpdatedAt { get; set; }
}

public class InternalChatMessageDto
{
    [JsonPropertyName("role")] public string Role { get; set; } = string.Empty;
    [JsonPropertyName("content")] public string Content { get; set; } = string.Empty;
    [JsonPropertyName("sequence_number")] public int SequenceNumber { get; set; }
    [JsonPropertyName("created_at")] public DateTime CreatedAt { get; set; }
}

public class InternalChatSessionDto
{
    [JsonPropertyName("conversation_id")] public string ConversationId { get; set; } = string.Empty;
    [JsonPropertyName("user_id")] public Guid UserId { get; set; }
    [JsonPropertyName("title")] public string Title { get; set; } = string.Empty;
    [JsonPropertyName("summary")] public string? Summary { get; set; }
    [JsonPropertyName("disease_code")] public string? DiseaseCode { get; set; }
    [JsonPropertyName("location")] public string? Location { get; set; }
    [JsonPropertyName("harvest_days_left")] public int? HarvestDaysLeft { get; set; }
    [JsonPropertyName("turn_count")] public int TurnCount { get; set; }
    [JsonPropertyName("messages")] public List<InternalChatMessageDto> Messages { get; set; } = new();
}

public class AppendTurnResultDto
{
    [JsonPropertyName("conversation_id")] public string ConversationId { get; set; } = string.Empty;
    [JsonPropertyName("turn_count")] public int TurnCount { get; set; }
    [JsonPropertyName("has_summary")] public bool HasSummary { get; set; }
}

/// <summary>Một dòng chẩn đoán đọc từ CSDL; Confidence đã làm tròn 4 chữ số ngay trong câu SQL.</summary>
public sealed record FarmerDiagnosisRow(
    Guid DiagnosisId,
    DateTime DiagnosedAt,
    string ClassCode,
    string DiseaseName,
    string PlantName,
    double Confidence,
    bool IsUncertain,
    bool HasActivePlan,
    string? RawRecoveryStatus,
    string? Notes,
    bool RequiresExpert,
    bool ExpertConfirmed = false,
    string? FirstGuess = null,
    string? ExpertNotes = null);

public class FarmerDiagnosisRecordDto
{
    [JsonPropertyName("diagnosis_id")] public Guid DiagnosisId { get; set; }
    [JsonPropertyName("diagnosed_at")] public DateTime DiagnosedAt { get; set; }
    [JsonPropertyName("class_code")] public string ClassCode { get; set; } = string.Empty;
    [JsonPropertyName("disease_name")] public string DiseaseName { get; set; } = string.Empty;
    [JsonPropertyName("plant_name")] public string PlantName { get; set; } = string.Empty;
    [JsonPropertyName("confidence")] public double Confidence { get; set; }
    [JsonPropertyName("is_uncertain")] public bool IsUncertain { get; set; }
    [JsonPropertyName("recovery_status")] public string? RecoveryStatus { get; set; }
    [JsonPropertyName("notes")] public string? Notes { get; set; }
    [JsonPropertyName("requires_expert")] public bool RequiresExpert { get; set; }
    /// <summary>Bệnh ở dòng này do chuyên gia kết luận, không còn là phỏng đoán của model.</summary>
    [JsonPropertyName("expert_confirmed")] public bool ExpertConfirmed { get; set; }
    /// <summary>Bệnh model đoán lúc đầu; disease_name có thể đã đổi theo chuyên gia.</summary>
    [JsonPropertyName("first_guess")] public string? FirstGuess { get; set; }
    [JsonPropertyName("expert_notes")] public string? ExpertNotes { get; set; }
}

public class FarmerDiagnosisHistoryDto
{
    [JsonPropertyName("user_id")] public Guid UserId { get; set; }
    [JsonPropertyName("total")] public int Total { get; set; }
    [JsonPropertyName("records")] public List<FarmerDiagnosisRecordDto> Records { get; set; } = new();
}

public class InternalFarmerProfileDto
{
    [JsonPropertyName("user_id")] public Guid UserId { get; set; }
    [JsonPropertyName("exists")] public bool Exists { get; set; }
    [JsonPropertyName("default_location")] public string? DefaultLocation { get; set; }
    [JsonPropertyName("primary_crops")] public List<string> PrimaryCrops { get; set; } = new();
    [JsonPropertyName("is_vietgap")] public bool IsVietGap { get; set; }
    [JsonPropertyName("is_organic")] public bool IsOrganic { get; set; }
    [JsonPropertyName("farm_notes")] public string? FarmNotes { get; set; }
}
