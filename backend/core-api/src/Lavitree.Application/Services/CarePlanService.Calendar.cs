using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.DTOs;
using Lavitree.Application.Scheduling;

namespace Lavitree.Application.Services;

/// <summary>
/// TASK-70: lịch chung trên trang Tài khoản. Một lần gọi lấy bước của mọi kế hoạch đang chạy trong khoảng ngày,
/// kèm dự báo theo buổi gom theo địa điểm (mỗi địa điểm gọi một lần, dùng lại cache 1 giờ). Chỉ đọc, chỉ của chính chủ.
/// </summary>
public partial class CarePlanService
{
    /// <summary>Kế hoạch <paramref name="planId"/> không phải của người dùng (hoặc không còn chạy) thì null → 404.</summary>
    public async Task<CarePlanCalendarResponse?> GetCalendarAsync(
        Guid userId, DateOnly from, DateOnly to, Guid? planId, CancellationToken ct, string? weatherLocation = null, bool includeOverdue = false)
    {
        var error = CareCalendar.RangeError(from, to);
        if (error != null) throw new CarePlanValidationException(error, 422, "to");

        // Chỉ kế hoạch của chính người dùng: ListForUserAsync lọc theo UserId
        var plans = await ListForUserAsync(userId, "ACTIVE", ct);
        if (planId.HasValue)
        {
            plans = plans.Where(p => p.Id == planId.Value).ToList();
            if (plans.Count == 0) return null;
        }

        CareCalendar.KeepStepsInRange(plans, from, to, includeOverdue);
        var response = new CarePlanCalendarResponse { From = from, To = to, Plans = plans };
        foreach (var (location, planIds) in CareCalendar.GroupByLocation(plans, weatherLocation))
        {
            var w = await GetLocationWeatherAsync(location, ct);
            w.PlanIds = planIds;
            response.Weather.Add(w);
        }
        return response;
    }
}
