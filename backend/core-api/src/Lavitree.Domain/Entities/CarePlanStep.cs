using System;
using Lavitree.Domain.Common;

namespace Lavitree.Domain.Entities;

/// <summary>
/// TASK-38: Từng bước thực hiện có ngày cụ thể trong Kế hoạch chăm vườn (CarePlan).
/// </summary>
public class CarePlanStep : BaseEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid CarePlanId { get; set; }
    public CarePlan CarePlan { get; set; } = null!;

    public int StepOrder { get; set; }

    /// <summary>SPRAY | FERTILIZE | CULTURAL | RECHECK | HARVEST | NOTE</summary>
    public string StepType { get; set; } = "CULTURAL";

    public string Title { get; set; } = string.Empty;
    public DateOnly? ScheduledDate { get; set; }

    /// <summary>Chỉ áp dụng cho StepType == SPRAY (thuốc) hoặc FERTILIZE (vật tư canh tác, TASK-49).</summary>
    public int? ProductId { get; set; }
    public Product? Product { get; set; }

    public string? DosageText { get; set; }

    /// <summary>TODO | DONE | SKIPPED</summary>
    public string Status { get; set; } = "TODO";

    /// <summary>TASK-49: buổi làm, SANG_SOM | CHIEU_MAT. Null = chưa chọn.</summary>
    public string? TimeOfDay { get; set; }

    public DateTime? DoneAt { get; set; }
    public string? Notes { get; set; }
}
