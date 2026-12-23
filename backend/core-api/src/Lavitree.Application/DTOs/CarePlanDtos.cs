using System;
using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace Lavitree.Application.DTOs;

public class CreateCarePlanStepRequest
{
    [JsonPropertyName("step_order")]
    public int? StepOrder { get; set; }

    [JsonPropertyName("step_type")]
    public string StepType { get; set; } = "CULTURAL";

    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("scheduled_date")]
    public DateOnly? ScheduledDate { get; set; }

    [JsonPropertyName("product_id")]
    public int? ProductId { get; set; }

    [JsonPropertyName("dosage_text")]
    public string? DosageText { get; set; }

    [JsonPropertyName("status")]
    public string? Status { get; set; }

    /// <summary>TASK-49: buổi làm SANG_SOM | CHIEU_MAT.</summary>
    [JsonPropertyName("time_of_day")]
    public string? TimeOfDay { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }

    /// <summary>Phiên bản (xmin) của KẾ HOẠCH chứa bước, đọc từ GET trước đó; khác phiên bản hiện tại thì 409.</summary>
    [JsonPropertyName("row_version")]
    public uint? RowVersion { get; set; }
}

public class UpdateCarePlanStepRequest
{
    [JsonPropertyName("step_order")]
    public int? StepOrder { get; set; }

    [JsonPropertyName("step_type")]
    public string? StepType { get; set; }

    [JsonPropertyName("title")]
    public string? Title { get; set; }

    [JsonPropertyName("scheduled_date")]
    public DateOnly? ScheduledDate { get; set; }

    [JsonPropertyName("clear_scheduled_date")]
    public bool ClearScheduledDate { get; set; }

    [JsonPropertyName("product_id")]
    public int? ProductId { get; set; }

    [JsonPropertyName("clear_product_id")]
    public bool ClearProductId { get; set; }

    [JsonPropertyName("dosage_text")]
    public string? DosageText { get; set; }

    [JsonPropertyName("status")]
    public string? Status { get; set; }

    /// <summary>TASK-49: buổi làm SANG_SOM | CHIEU_MAT.</summary>
    [JsonPropertyName("time_of_day")]
    public string? TimeOfDay { get; set; }

    [JsonPropertyName("clear_time_of_day")]
    public bool ClearTimeOfDay { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }

    /// <summary>Phiên bản (xmin) của KẾ HOẠCH chứa bước, đọc từ GET trước đó; khác phiên bản hiện tại thì 409.</summary>
    [JsonPropertyName("row_version")]
    public uint? RowVersion { get; set; }
}

public class CreateCarePlanRequest
{
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("plant_id")]
    public int? PlantId { get; set; }

    [JsonPropertyName("disease_code")]
    public string? DiseaseCode { get; set; }

    [JsonPropertyName("location")]
    public string? Location { get; set; }

    [JsonPropertyName("harvest_date")]
    public DateOnly? HarvestDate { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }

    [JsonPropertyName("last_conversation_id")]
    public string? LastConversationId { get; set; }

    [JsonPropertyName("steps")]
    public List<CreateCarePlanStepRequest>? Steps { get; set; }
}

public class UpdateCarePlanRequest
{
    [JsonPropertyName("title")]
    public string? Title { get; set; }

    [JsonPropertyName("plant_id")]
    public int? PlantId { get; set; }

    [JsonPropertyName("clear_plant_id")]
    public bool ClearPlantId { get; set; }

    [JsonPropertyName("disease_code")]
    public string? DiseaseCode { get; set; }

    [JsonPropertyName("clear_disease_code")]
    public bool ClearDiseaseCode { get; set; }

    [JsonPropertyName("location")]
    public string? Location { get; set; }

    [JsonPropertyName("clear_location")]
    public bool ClearLocation { get; set; }

    [JsonPropertyName("harvest_date")]
    public DateOnly? HarvestDate { get; set; }

    [JsonPropertyName("clear_harvest_date")]
    public bool ClearHarvestDate { get; set; }

    [JsonPropertyName("status")]
    public string? Status { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }

    [JsonPropertyName("last_conversation_id")]
    public string? LastConversationId { get; set; }

    /// <summary>Phiên bản concurrency token (xmin) đọc từ GET trước đó để phát hiện sửa đồng thời ở 2 tab (409).</summary>
    [JsonPropertyName("row_version")]
    public uint? RowVersion { get; set; }
}

public class CarePlanStepResponse
{
    [JsonPropertyName("id")]
    public Guid Id { get; set; }

    [JsonPropertyName("step_order")]
    public int StepOrder { get; set; }

    [JsonPropertyName("step_type")]
    public string StepType { get; set; } = string.Empty;

    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("scheduled_date")]
    public DateOnly? ScheduledDate { get; set; }

    [JsonPropertyName("product_id")]
    public int? ProductId { get; set; }

    [JsonPropertyName("product_name")]
    public string? ProductName { get; set; }

    [JsonPropertyName("product_phi_days")]
    public int? ProductPhiDays { get; set; }

    [JsonPropertyName("product_is_allowed")]
    public bool? ProductIsAllowed { get; set; }

    [JsonPropertyName("dosage_text")]
    public string? DosageText { get; set; }

    [JsonPropertyName("status")]
    public string Status { get; set; } = "TODO";

    [JsonPropertyName("done_at")]
    public DateTime? DoneAt { get; set; }

    /// <summary>TASK-49: buổi làm SANG_SOM | CHIEU_MAT.</summary>
    [JsonPropertyName("time_of_day")]
    public string? TimeOfDay { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }
}

public class CarePlanPhiWarningDto
{
    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    [JsonPropertyName("step_id")]
    public Guid? StepId { get; set; }

    [JsonPropertyName("step_title")]
    public string? StepTitle { get; set; }

    [JsonPropertyName("product_name")]
    public string? ProductName { get; set; }

    [JsonPropertyName("scheduled_date")]
    public DateOnly? ScheduledDate { get; set; }

    [JsonPropertyName("phi_days")]
    public int? PhiDays { get; set; }

    [JsonPropertyName("last_safe_spray_date")]
    public DateOnly? LastSafeSprayDate { get; set; }

    [JsonPropertyName("message")]
    public string Message { get; set; } = string.Empty;
}

public class CarePlanResponse
{
    [JsonPropertyName("id")]
    public Guid Id { get; set; }

    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("plant_id")]
    public int? PlantId { get; set; }

    [JsonPropertyName("plant_name")]
    public string? PlantName { get; set; }

    [JsonPropertyName("disease_code")]
    public string? DiseaseCode { get; set; }

    [JsonPropertyName("disease_name_vi")]
    public string? DiseaseNameVi { get; set; }

    [JsonPropertyName("location")]
    public string? Location { get; set; }

    [JsonPropertyName("harvest_date")]
    public DateOnly? HarvestDate { get; set; }

    [JsonPropertyName("status")]
    public string Status { get; set; } = "ACTIVE";

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }

    [JsonPropertyName("last_conversation_id")]
    public string? LastConversationId { get; set; }

    [JsonPropertyName("row_version")]
    public uint RowVersion { get; set; }

    // Các trường do Server tự tính (client không bao giờ được ghi đè)
    [JsonPropertyName("days_to_harvest")]
    public int? DaysToHarvest { get; set; }

    [JsonPropertyName("max_phi_days")]
    public int? MaxPhiDays { get; set; }

    [JsonPropertyName("last_safe_spray_date")]
    public DateOnly? LastSafeSprayDate { get; set; }

    [JsonPropertyName("missing_fields")]
    public List<string> MissingFields { get; set; } = new();

    /// <summary>TASK-49: cảnh báo quy tắc lịch (khoảng cách, số lần tối đa, ngày bận, trùng lịch phun).</summary>
    [JsonPropertyName("schedule_warnings")]
    public List<CarePlanScheduleWarningDto> ScheduleWarnings { get; set; } = new();

    [JsonPropertyName("phi_warnings")]
    public List<CarePlanPhiWarningDto> PhiWarnings { get; set; } = new();

    [JsonPropertyName("steps")]
    public List<CarePlanStepResponse> Steps { get; set; } = new();

    [JsonPropertyName("created_at")]
    public DateTime CreatedAt { get; set; }

    [JsonPropertyName("updated_at")]
    public DateTime UpdatedAt { get; set; }
}

public class CarePlanConflictingStepDto
{
    [JsonPropertyName("step_id")]
    public Guid StepId { get; set; }

    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("scheduled_date")]
    public DateOnly? ScheduledDate { get; set; }

    [JsonPropertyName("product_name")]
    public string? ProductName { get; set; }

    [JsonPropertyName("phi_days")]
    public int PhiDays { get; set; }

    [JsonPropertyName("last_safe_spray_date")]
    public DateOnly LastSafeSprayDate { get; set; }
}

public class CarePlanValidationException : Exception
{
    public int StatusCode { get; }
    public string? ErrorCode { get; }
    public string? Field { get; }
    public DateOnly? LastSafeSprayDate { get; }
    public List<CarePlanConflictingStepDto>? ConflictingSteps { get; }

    public CarePlanValidationException(
        string message,
        int statusCode = 422,
        string? field = null,
        DateOnly? lastSafeSprayDate = null,
        List<CarePlanConflictingStepDto>? conflictingSteps = null,
        string? errorCode = null)
        : base(message)
    {
        StatusCode = statusCode;
        ErrorCode = errorCode;
        Field = field;
        LastSafeSprayDate = lastSafeSprayDate;
        ConflictingSteps = conflictingSteps;
    }
}

// =============================================================================
// TASK-39: DTOs cho Agent ghi kế hoạch (Nhóm A / Nhóm B), Proposals & Revisions
// =============================================================================

public class CarePlanOperationDto
{
    /// <summary>create_plan | update_plan | delete_plan | add_step | update_step | delete_step</summary>
    [JsonPropertyName("op")]
    public string Op { get; set; } = string.Empty;

    [JsonPropertyName("step_id")]
    public Guid? StepId { get; set; }

    [JsonPropertyName("title")]
    public string? Title { get; set; }

    /// <summary>Tên loài cây do Lavi gửi; Core tra ra PlantId và ghi lại tên chuẩn để hiện trên thẻ đề xuất.</summary>
    [JsonPropertyName("plant_name")]
    public string? PlantName { get; set; }

    [JsonPropertyName("plant_id")]
    public int? PlantId { get; set; }

    [JsonPropertyName("clear_plant_id")]
    public bool ClearPlantId { get; set; }

    [JsonPropertyName("disease_code")]
    public string? DiseaseCode { get; set; }

    /// <summary>Tên bệnh tiếng Việt do Core điền theo DiseaseCode để hiện trên thẻ đề xuất.</summary>
    [JsonPropertyName("disease_name_vi")]
    public string? DiseaseNameVi { get; set; }

    [JsonPropertyName("clear_disease_code")]
    public bool ClearDiseaseCode { get; set; }

    [JsonPropertyName("location")]
    public string? Location { get; set; }

    [JsonPropertyName("clear_location")]
    public bool ClearLocation { get; set; }

    [JsonPropertyName("harvest_date")]
    public DateOnly? HarvestDate { get; set; }

    [JsonPropertyName("clear_harvest_date")]
    public bool ClearHarvestDate { get; set; }

    [JsonPropertyName("status")]
    public string? Status { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }

    [JsonPropertyName("step_type")]
    public string? StepType { get; set; }

    [JsonPropertyName("scheduled_date")]
    public DateOnly? ScheduledDate { get; set; }

    [JsonPropertyName("clear_scheduled_date")]
    public bool ClearScheduledDate { get; set; }

    [JsonPropertyName("product_id")]
    public int? ProductId { get; set; }

    [JsonPropertyName("clear_product_id")]
    public bool ClearProductId { get; set; }

    [JsonPropertyName("dosage_text")]
    public string? DosageText { get; set; }

    /// <summary>TASK-49: buổi làm SANG_SOM | CHIEU_MAT.</summary>
    [JsonPropertyName("time_of_day")]
    public string? TimeOfDay { get; set; }

    [JsonPropertyName("clear_time_of_day")]
    public bool ClearTimeOfDay { get; set; }

    [JsonPropertyName("step_order")]
    public int? StepOrder { get; set; }

    [JsonPropertyName("steps")]
    public List<CreateCarePlanStepRequest>? Steps { get; set; }
}

public class AgentCarePlanEditRequest
{
    [JsonPropertyName("operations")]
    public List<CarePlanOperationDto> Operations { get; set; } = new();

    [JsonPropertyName("trace_id")]
    public string TraceId { get; set; } = string.Empty;

    [JsonPropertyName("conversation_id")]
    public string ConversationId { get; set; } = string.Empty;

    [JsonPropertyName("idempotency_key")]
    public string? IdempotencyKey { get; set; }
}

public class AgentCarePlanEditResponse
{
    [JsonPropertyName("plan_id")]
    public Guid PlanId { get; set; }

    [JsonPropertyName("plan_title")]
    public string PlanTitle { get; set; } = string.Empty;

    [JsonPropertyName("revision_ids")]
    public List<Guid> RevisionIds { get; set; } = new();

    [JsonPropertyName("summary")]
    public string Summary { get; set; } = string.Empty;

    [JsonPropertyName("idempotent_replay")]
    public bool IdempotentReplay { get; set; }

    [JsonPropertyName("plan")]
    public CarePlanResponse Plan { get; set; } = new();
}

public class CreateCarePlanProposalRequest
{
    [JsonPropertyName("care_plan_id")]
    public Guid? CarePlanId { get; set; }

    [JsonPropertyName("operations")]
    public List<CarePlanOperationDto> Operations { get; set; } = new();

    [JsonPropertyName("summary")]
    public string Summary { get; set; } = string.Empty;

    [JsonPropertyName("trace_id")]
    public string TraceId { get; set; } = string.Empty;

    [JsonPropertyName("conversation_id")]
    public string ConversationId { get; set; } = string.Empty;

    [JsonPropertyName("idempotency_key")]
    public string? IdempotencyKey { get; set; }

    /// <summary>
    /// Ngày trong create_plan do Lavi tự chọn (người dùng không nêu ngày cho việc nào): Core xếp lại theo quy tắc lịch.
    /// False: người dùng đã nói ngày, giữ nguyên lời họ.
    /// </summary>
    [JsonPropertyName("auto_arrange")]
    public bool AutoArrange { get; set; }

    /// <summary>Ngày bận người dùng vừa nói trong chat, chỉ dùng khi xếp kế hoạch mới (auto_arrange); không lưu vào cài đặt.</summary>
    [JsonPropertyName("extra_busy_dates")]
    public List<DateOnly>? ExtraBusyDates { get; set; }
}

public class CarePlanProposalResponse
{
    [JsonPropertyName("id")]
    public Guid Id { get; set; }

    [JsonPropertyName("care_plan_id")]
    public Guid? CarePlanId { get; set; }

    [JsonPropertyName("care_plan_title")]
    public string? CarePlanTitle { get; set; }

    [JsonPropertyName("conversation_id")]
    public string ConversationId { get; set; } = string.Empty;

    [JsonPropertyName("trace_id")]
    public string TraceId { get; set; } = string.Empty;

    [JsonPropertyName("operations")]
    public List<CarePlanOperationDto> Operations { get; set; } = new();

    [JsonPropertyName("summary")]
    public string Summary { get; set; } = string.Empty;

    [JsonPropertyName("status")]
    public string Status { get; set; } = "PENDING";

    [JsonPropertyName("failure_reason")]
    public string? FailureReason { get; set; }

    [JsonPropertyName("base_plan_xmin")]
    public uint? BasePlanXmin { get; set; }

    [JsonPropertyName("preview_last_safe_spray_date")]
    public DateOnly? PreviewLastSafeSprayDate { get; set; }

    /// <summary>Các thẻ cũ đang chờ đã bị thẻ này thay thế (chỉ có lúc vừa tạo).</summary>
    [JsonPropertyName("superseded_proposal_ids")]
    public List<Guid> SupersededProposalIds { get; set; } = new();

    /// <summary>Những việc Core đã dời hoặc bỏ khi xếp kế hoạch mới (chỉ có lúc vừa tạo), để Lavi kể đúng.</summary>
    [JsonPropertyName("schedule_notes")]
    public List<string> ScheduleNotes { get; set; } = new();

    /// <summary>Một câu cho người dùng: lần phun (hoặc việc đầu tiên) đã dời sang ngày nào, vì sao, hoặc phải phun ngày dễ mưa. Null khi không có gì cần nói.</summary>
    [JsonPropertyName("schedule_summary")]
    public string? ScheduleSummary { get; set; }

    [JsonPropertyName("expires_at")]
    public DateTime ExpiresAt { get; set; }

    [JsonPropertyName("created_at")]
    public DateTime CreatedAt { get; set; }

    [JsonPropertyName("resolved_at")]
    public DateTime? ResolvedAt { get; set; }

    [JsonPropertyName("idempotent_replay")]
    public bool IdempotentReplay { get; set; }
}

public class ApplyCarePlanProposalResponse
{
    [JsonPropertyName("proposal")]
    public CarePlanProposalResponse Proposal { get; set; } = new();

    [JsonPropertyName("plan")]
    public CarePlanResponse? Plan { get; set; }

    [JsonPropertyName("revision_ids")]
    public List<Guid> RevisionIds { get; set; } = new();
}

public class CarePlanRevisionResponse
{
    [JsonPropertyName("id")]
    public Guid Id { get; set; }

    [JsonPropertyName("care_plan_id")]
    public Guid CarePlanId { get; set; }

    [JsonPropertyName("step_id")]
    public Guid? StepId { get; set; }

    [JsonPropertyName("actor_type")]
    public string ActorType { get; set; } = "USER";

    [JsonPropertyName("actor_user_id")]
    public Guid? ActorUserId { get; set; }

    [JsonPropertyName("action")]
    public string Action { get; set; } = string.Empty;

    [JsonPropertyName("summary")]
    public string? Summary { get; set; }

    [JsonPropertyName("before_json")]
    public string? BeforeJson { get; set; }

    [JsonPropertyName("after_json")]
    public string AfterJson { get; set; } = "{}";

    [JsonPropertyName("trace_id")]
    public string? TraceId { get; set; }

    [JsonPropertyName("conversation_id")]
    public string? ConversationId { get; set; }

    [JsonPropertyName("proposal_id")]
    public Guid? ProposalId { get; set; }

    [JsonPropertyName("undone_by_revision_id")]
    public Guid? UndoneByRevisionId { get; set; }

    [JsonPropertyName("can_undo")]
    public bool CanUndo { get; set; }

    [JsonPropertyName("created_at")]
    public DateTime CreatedAt { get; set; }
}

public class CarePlanSummaryResponse
{
    [JsonPropertyName("id")]
    public Guid Id { get; set; }

    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("plant_name")]
    public string? PlantName { get; set; }

    [JsonPropertyName("disease_code")]
    public string? DiseaseCode { get; set; }

    [JsonPropertyName("disease_name_vi")]
    public string? DiseaseNameVi { get; set; }

    [JsonPropertyName("location")]
    public string? Location { get; set; }

    [JsonPropertyName("harvest_date")]
    public DateOnly? HarvestDate { get; set; }

    [JsonPropertyName("days_to_harvest")]
    public int? DaysToHarvest { get; set; }

    [JsonPropertyName("last_safe_spray_date")]
    public DateOnly? LastSafeSprayDate { get; set; }

    [JsonPropertyName("status")]
    public string Status { get; set; } = "ACTIVE";

    [JsonPropertyName("missing_fields")]
    public List<string> MissingFields { get; set; } = new();

    [JsonPropertyName("total_steps")]
    public int TotalSteps { get; set; }

    [JsonPropertyName("todo_steps")]
    public int TodoSteps { get; set; }

    [JsonPropertyName("updated_at")]
    public DateTime UpdatedAt { get; set; }
}

/// <summary>Một loài cây trong danh sách chọn khi tạo kế hoạch.</summary>
public class PlantOptionDto
{
    [JsonPropertyName("id")]
    public int Id { get; set; }

    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;
}

public class UndoCarePlanRevisionResponse
{
    [JsonPropertyName("undone")]
    public bool Undone { get; set; } = true;

    /// <summary>null khi hoàn tác thao tác tạo kế hoạch.</summary>
    [JsonPropertyName("plan")]
    public CarePlanResponse? Plan { get; set; }
}
