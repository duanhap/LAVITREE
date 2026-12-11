using System;
using System.Collections.Generic;
using System.Linq;

namespace Lavitree.Application.Scheduling;

/// <summary>Bước dùng để kiểm tra quy tắc lịch (mọi kế hoạch ACTIVE của user).</summary>
public sealed record RuleCheckStep(Guid Id, bool SamePlan, string StepType, DateOnly? Date, int? ProductId, string Status);

/// <summary>Giới hạn lấy từ phiếu liều đã chọn. Null = không biết hoặc không giới hạn → không kiểm tra.</summary>
public sealed record RuleProduct(int ProductId, int? IntervalMin, int? MaxApplications);

public sealed record RuleViolation(Guid StepId, string Code, string? Detail = null);

/// <summary>
/// TASK-49 mục 2.5: kiểm tra R3 (khoảng cách tối thiểu), R4 (số lần tối đa), R7 (ngày bận), R8 (số lần phun / ngày)
/// cho các bước được chỉ định. Lavi đề xuất vi phạm → 422; người dùng tự sửa → chỉ cảnh báo.
/// </summary>
public static class ScheduleRuleChecker
{
    public const string IntervalTooShort = "INTERVAL_TOO_SHORT";
    public const string OverMax = "OVER_MAX";
    public const string BusyDay = "BUSY_DAY";
    public const string SprayConflict = "SPRAY_CONFLICT";

    public static List<RuleViolation> Check(
        IEnumerable<Guid> targetStepIds,
        IReadOnlyList<RuleCheckStep> steps,
        IReadOnlyDictionary<int, RuleProduct> products,
        SchedulePreferencesInput prefs,
        DateOnly today)
    {
        var violations = new List<RuleViolation>();
        var active = steps.Where(s => !IsSkipped(s.Status)).ToList();
        var busy = new HashSet<DateOnly>(prefs.BusyDates);
        var maxPerDay = Math.Clamp(prefs.MaxSpraysPerDay, 1, 3);

        foreach (var id in targetStepIds.Distinct())
        {
            var t = active.FirstOrDefault(s => s.Id == id);
            if (t == null || !t.Date.HasValue || !IsTodo(t.Status)) continue;
            var date = t.Date.Value;
            var isProductStep = IsSpray(t.StepType) || IsFertilize(t.StepType);

            if (isProductStep && t.ProductId.HasValue && products.TryGetValue(t.ProductId.Value, out var rule))
            {
                var sameSeries = active
                    .Where(s => s.SamePlan && s.ProductId == t.ProductId && s.Date.HasValue
                        && string.Equals(s.StepType, t.StepType, StringComparison.OrdinalIgnoreCase))
                    .ToList();

                // R3
                if (rule.IntervalMin is > 0)
                {
                    var tooClose = sameSeries
                        .Where(s => s.Id != t.Id)
                        .FirstOrDefault(s => Math.Abs(s.Date!.Value.DayNumber - date.DayNumber) < rule.IntervalMin.Value);
                    if (tooClose != null)
                    {
                        violations.Add(new RuleViolation(t.Id, IntervalTooShort,
                            $"{rule.IntervalMin.Value}:{CareScheduler.FormatDate(tooClose.Date!.Value)}"));
                    }
                }

                // R4
                if (rule.MaxApplications.HasValue && sameSeries.Count > rule.MaxApplications.Value)
                {
                    violations.Add(new RuleViolation(t.Id, OverMax, rule.MaxApplications.Value.ToString()));
                }
            }

            // R7: chỉ xét ngày chưa qua
            if (date >= today && (busy.Contains(date) || (prefs.BusyWeekdays & SchedulePreferencesInput.WeekdayBit(date.DayOfWeek)) != 0))
            {
                violations.Add(new RuleViolation(t.Id, BusyDay, CareScheduler.FormatDate(date)));
            }

            // R8: tính trên mọi kế hoạch
            if (IsSpray(t.StepType))
            {
                var sameDay = active.Count(s => IsSpray(s.StepType) && s.Date == date);
                if (sameDay > maxPerDay)
                {
                    violations.Add(new RuleViolation(t.Id, SprayConflict, $"{sameDay}/{maxPerDay}"));
                }
            }
        }
        return violations;
    }

    private static bool IsSpray(string t) => string.Equals(t, "SPRAY", StringComparison.OrdinalIgnoreCase);
    private static bool IsFertilize(string t) => string.Equals(t, "FERTILIZE", StringComparison.OrdinalIgnoreCase);
    private static bool IsSkipped(string s) => string.Equals(s, "SKIPPED", StringComparison.OrdinalIgnoreCase);
    private static bool IsTodo(string s) => string.Equals(s, "TODO", StringComparison.OrdinalIgnoreCase);
}
