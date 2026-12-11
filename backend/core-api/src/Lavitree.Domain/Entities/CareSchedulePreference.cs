using System;
using System.Collections.Generic;

namespace Lavitree.Domain.Entities;

/// <summary>
/// TASK-49: Cài đặt lập lịch của một người dùng (mỗi người 1 dòng): thứ bận cố định, số lần phun tối đa / ngày,
/// buổi ưu tiên. Dùng cho bộ lập lịch Kế hoạch chăm vườn.
/// </summary>
public class CareSchedulePreference
{
    public Guid UserId { get; set; }
    public User User { get; set; } = null!;

    /// <summary>bit 0 = Thứ 2 … bit 6 = Chủ nhật.</summary>
    public int BusyWeekdays { get; set; }

    /// <summary>1–3, tính trên mọi kế hoạch của người dùng.</summary>
    public int MaxSpraysPerDay { get; set; } = 1;

    /// <summary>SANG_SOM | CHIEU_MAT | null.</summary>
    public string? PreferredTimeOfDay { get; set; }

    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>TASK-49: Một ngày bận cụ thể của người dùng (tối đa 60 ngày tương lai).</summary>
public class CareScheduleBusyDate
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public User User { get; set; } = null!;
    public DateOnly Date { get; set; }
    public string? Note { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
