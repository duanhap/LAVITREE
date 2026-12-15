using System;
using Lavitree.Domain.Common;

namespace Lavitree.Domain.Entities;

/// <summary>
/// TASK-36 (DAY27): Phiếu phê duyệt phác đồ điều trị dự kiến của AI Lavi bởi Kỹ sư nông nghiệp (HITL + Audit Trail).
/// </summary>
public class ChatPlanApproval : BaseEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid UserId { get; set; }
    public User User { get; set; } = null!;

    public string ConversationId { get; set; } = string.Empty;
    public string TraceId { get; set; } = string.Empty;
    public string? DiseaseCode { get; set; }
    public int? HarvestDaysLeft { get; set; }
    public string? Location { get; set; }

    public string UserQuestion { get; set; } = string.Empty;
    public string DraftAnswer { get; set; } = string.Empty;
    public string? FarmerNotes { get; set; }

    /// <summary>
    /// TASK-71: bản chụp ngữ cảnh tại lúc gửi (lý do, các câu trước, ca khám ảnh, kế hoạch) do Core tự dựng.
    /// Phiếu gửi trước TASK-71 để trống.
    /// </summary>
    public string? ContextSnapshotJson { get; set; }

    /// <summary>PENDING | APPROVED | MODIFIED | REJECTED</summary>
    public string Status { get; set; } = "PENDING";

    public string? ReviewerNotes { get; set; }
    public string? RevisedAnswer { get; set; }

    public Guid? ReviewedByUserId { get; set; }
    public User? ReviewedByUser { get; set; }
    public string? ReviewedByName { get; set; }
    public DateTime? ReviewedAt { get; set; }

    /// <summary>Nhật ký kiểm toán dạng mảng JSON append-only (SUBMITTED -> APPROVED/MODIFIED/REJECTED).</summary>
    public string AuditLogJson { get; set; } = "[]";

    /// <summary>PostgreSQL xmin concurrency token chống ghi đè audit khi 2 kỹ sư duyệt đồng thời (NIT-304).</summary>
    public uint RowVersion { get; set; }
}
