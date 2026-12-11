using System;
using Lavitree.Domain.Common;

namespace Lavitree.Domain.Entities;

/// <summary>
/// TASK-39: Đề xuất thay đổi kế hoạch chăm vườn thuộc nhóm B (tạo mới, đặt/đổi HarvestDate,
/// thêm/sửa/xóa bước SPRAY, xóa kế hoạch/bước, đổi Status sang DONE/ARCHIVED).
/// Chỉ được ghi vào CarePlans/CarePlanSteps khi người dùng bấm [Áp dụng].
/// </summary>
public class CarePlanProposal : BaseEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid UserId { get; set; }
    public User? User { get; set; }

    /// <summary>Null khi đề xuất tạo kế hoạch mới (create_plan).</summary>
    public Guid? CarePlanId { get; set; }
    public CarePlan? CarePlan { get; set; }

    public string ConversationId { get; set; } = string.Empty;
    public string TraceId { get; set; } = string.Empty;

    /// <summary>Danh sách thao tác (jsonb) dùng chung schema với API ghi của Agent.</summary>
    public string Operations { get; set; } = "[]";

    public string Summary { get; set; } = string.Empty;

    /// <summary>PENDING | APPLIED | DISMISSED | EXPIRED | FAILED</summary>
    public string Status { get; set; } = "PENDING";

    public string? FailureReason { get; set; }

    /// <summary>Phiên bản xmin của CarePlan tại thời điểm tạo đề xuất; lệch lúc apply -> 409.</summary>
    public uint? BasePlanXmin { get; set; }

    public DateTime ExpiresAt { get; set; } = DateTime.UtcNow.AddDays(7);
    public DateTime? ResolvedAt { get; set; }

    /// <summary>Khóa chống tạo đề xuất trùng khi Agent retry cùng (trace_id, tool_call_index).</summary>
    public string? IdempotencyKey { get; set; }

    /// <summary>PostgreSQL xmin concurrency token chống áp dụng đồng thời 2 lần.</summary>
    public uint RowVersion { get; set; }
}
