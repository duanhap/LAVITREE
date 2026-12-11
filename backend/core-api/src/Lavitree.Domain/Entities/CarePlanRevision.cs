using System;
using Lavitree.Domain.Common;

namespace Lavitree.Domain.Entities;

/// <summary>
/// TASK-39: Nhật ký sửa đổi (audit trail) cho mọi thay đổi trên CarePlans & CarePlanSteps
/// (dù do USER tự sửa, LAVI tự ghi/áp dụng đề xuất, hay ENGINEER duyệt).
/// Hỗ trợ Hoàn tác (Undo) an toàn và truy vết theo trace_id / proposal_id.
/// </summary>
public class CarePlanRevision : BaseEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid CarePlanId { get; set; }
    public CarePlan? CarePlan { get; set; }

    public Guid? StepId { get; set; }

    /// <summary>Chủ sở hữu kế hoạch (để lọc nhanh & chống IDOR).</summary>
    public Guid UserId { get; set; }

    /// <summary>USER | LAVI | ENGINEER</summary>
    public string ActorType { get; set; } = "USER";

    public Guid? ActorUserId { get; set; }

    /// <summary>CREATE_PLAN | UPDATE_PLAN | ADD_STEP | UPDATE_STEP | DELETE_STEP | DELETE_PLAN | UNDO</summary>
    public string Action { get; set; } = "UPDATE_PLAN";

    /// <summary>Ảnh chụp trạng thái trước khi sửa (jsonb, null khi tạo mới).</summary>
    public string? BeforeJson { get; set; }

    /// <summary>Ảnh chụp trạng thái sau khi sửa (jsonb).</summary>
    public string AfterJson { get; set; } = "{}";

    public string? Summary { get; set; }

    public string? TraceId { get; set; }
    public string? ConversationId { get; set; }
    public Guid? ProposalId { get; set; }
    public Guid? UndoneByRevisionId { get; set; }

    /// <summary>Khóa chống ghi trùng khi Agent retry cùng (trace_id, tool_call_index).</summary>
    public string? IdempotencyKey { get; set; }
}
