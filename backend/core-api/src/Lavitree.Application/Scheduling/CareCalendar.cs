using System;
using System.Collections.Generic;
using System.Linq;
using Lavitree.Application.DTOs;

namespace Lavitree.Application.Scheduling;

/// <summary>TASK-70: phần thuần (không DB, không mạng) của lịch chung, để kiểm thử.</summary>
public static class CareCalendar
{
    public const int MaxRangeDays = 92;
    /// <summary>Tối đa số địa điểm lấy dự báo trong một lần gọi, để giữ hạn mức API thời tiết.</summary>
    public const int MaxLocations = 5;

    /// <summary>Lỗi khoảng ngày (null nếu hợp lệ).</summary>
    public static string? RangeError(DateOnly from, DateOnly to)
    {
        if (to < from) return "Ngày kết thúc phải sau ngày bắt đầu.";
        if (to.DayNumber - from.DayNumber > MaxRangeDays) return $"Chỉ xem tối đa {MaxRangeDays} ngày một lần.";
        return null;
    }

    /// <summary>Giữ bước trong khoảng ngày và bước chưa có ngày (để vẫn hiện ở mục "chưa có ngày").</summary>
    public static void KeepStepsInRange(IEnumerable<CarePlanResponse> plans, DateOnly from, DateOnly to, bool includeOverdue = false)
    {
        foreach (var p in plans)
        {
            p.Steps = p.Steps
                .Where(s => !s.ScheduledDate.HasValue
                    || (s.ScheduledDate.Value >= from && s.ScheduledDate.Value <= to)
                    // Việc chưa làm trước khoảng ngày: thiếu nó thì trang Tổng quan báo "vườn đang ổn" khi có việc trễ lâu
                    || (includeOverdue && s.Status == "TODO" && s.ScheduledDate.Value < from))
                .ToList();
        }
    }

    /// <summary>
    /// Gom kế hoạch theo địa điểm (không phân biệt hoa thường, bỏ khoảng trắng hai đầu) để mỗi địa điểm chỉ gọi thời tiết
    /// một lần. Giữ thứ tự xuất hiện; quá <see cref="MaxLocations"/> địa điểm thì bỏ phần sau.
    /// Có <paramref name="onlyLocation"/> (người dùng đang lọc một địa điểm) thì chỉ trả địa điểm đó, nên địa điểm
    /// thứ 6 trở đi vẫn xem được dự báo.
    /// </summary>
    public static List<(string Location, List<Guid> PlanIds)> GroupByLocation(
        IEnumerable<CarePlanResponse> plans, string? onlyLocation = null)
    {
        var only = string.IsNullOrWhiteSpace(onlyLocation) ? null : onlyLocation.Trim();
        return plans
            .Where(p => !string.IsNullOrWhiteSpace(p.Location))
            .Where(p => only == null || string.Equals(p.Location!.Trim(), only, StringComparison.OrdinalIgnoreCase))
            .GroupBy(p => p.Location!.Trim(), StringComparer.OrdinalIgnoreCase)
            .Take(MaxLocations)
            .Select(g => (g.Key, g.Select(p => p.Id).ToList()))
            .ToList();
    }
}
