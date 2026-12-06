using System;
using System.Collections.Generic;
using Lavitree.Domain.Common;

namespace Lavitree.Domain.Entities;

/// <summary>
/// TASK-38: Kế hoạch chăm vườn riêng theo từng cây hoặc lô của nông dân.
/// Lưu ngày thu hoạch cụ thể (DateOnly) thay vì số ngày tương đối để hệ thống tự tính
/// days_to_harvest và ngày cuối được phun thuốc an toàn theo giờ Việt Nam (UTC+7).
/// </summary>
public class CarePlan : BaseEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid UserId { get; set; }
    public User User { get; set; } = null!;

    public string Title { get; set; } = string.Empty;

    public int? PlantId { get; set; }
    public PlantCategory? Plant { get; set; }

    public string? DiseaseCode { get; set; }
    public string? Location { get; set; }
    public DateOnly? HarvestDate { get; set; }

    /// <summary>ACTIVE | DONE | ARCHIVED</summary>
    public string Status { get; set; } = "ACTIVE";

    public string? Notes { get; set; }
    public string? LastConversationId { get; set; }

    /// <summary>PostgreSQL xmin concurrency token chống ghi đè khi mở sửa ở 2 tab đồng thời.</summary>
    public uint RowVersion { get; set; }

    public ICollection<CarePlanStep> Steps { get; set; } = new List<CarePlanStep>();
}
