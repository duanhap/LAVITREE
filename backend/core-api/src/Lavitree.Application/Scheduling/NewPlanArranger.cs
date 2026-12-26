using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Scheduling;

/// <summary>Một việc trong kế hoạch mới Lavi soạn. Bộ xếp chỉ đổi ngày, buổi và lý do.</summary>
public sealed class DraftStep
{
    /// <summary>Vị trí trong danh sách gốc, để service ghép lại với tên, liều, ghi chú.</summary>
    public required int Index { get; init; }
    public required string StepType { get; init; }
    public required string Title { get; init; }
    public DateOnly? Date { get; set; }
    public string? TimeOfDay { get; set; }
    public int? ProductId { get; init; }
    public List<string> Reasons { get; } = new();
}

public sealed class NewPlanRequest
{
    public DateOnly Today { get; init; }
    public int? NowHourVn { get; init; }
    public DateOnly? HarvestDate { get; init; }
    public SchedulePreferencesInput Preferences { get; init; } = new();
    /// <summary>Bước của các kế hoạch ACTIVE khác.</summary>
    public List<ExistingStepInput> OtherSteps { get; init; } = new();
    public IReadOnlyDictionary<int, ScheduleProductInput> Products { get; init; } = new Dictionary<int, ScheduleProductInput>();
    public WeatherInput? Weather { get; init; }
}

public sealed record NewPlanResult(List<DraftStep> Steps, List<DraftStep> Dropped);

/// <summary>
/// Kế hoạch mới do Lavi soạn: Lavi chọn việc, hàm này xếp ngày theo cùng bộ quy tắc với <see cref="CareScheduler.Plan"/>
/// (ngày bận, mưa, số lần phun một ngày, khoảng cách và số lần tối đa theo nhãn, thời gian cách ly) và giữ thứ tự
/// dọn lá bệnh → phun → kiểm tra lại → bón phân → thu hoạch. Ngày nào đã hợp lệ thì giữ nguyên.
/// </summary>
public static partial class CareScheduler
{
    /// <summary>Kế hoạch không có lần kiểm tra nào sau khi phun thì kiểm tra lại sau từng này ngày.</summary>
    public const int RecheckAfterSprayDays = 3;

    private static readonly Regex PrunesLeaves = new(
        @"(?<!\w)(?:tỉa|cắt|ngắt|dọn|tia|cat|ngat|don)(?!\w)[^,.]*(?<!\w)(?:lá|cành|la|canh)(?!\w)",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    // "Cắt thân lá trước khi đào củ" tính lùi từ ngày hái, không phải tỉa lá bệnh trước khi phun (thử thật 26/12)
    private static readonly Regex BeforeHarvestWork = new(
        @"(?<!\w)(?:trước|truoc)(?: khi| lúc| luc| ngày| ngay)? (?:đào|dao|hái|hai|thu hoạch|thu hoach|gặt|gat|nhổ|nho|dỡ|do)(?!\w)|(?<!\w)(?:thân lá|than la)(?! (?:bệnh|benh|bị|bi)(?!\w))",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    public static NewPlanResult ArrangeNewPlan(NewPlanRequest req, IEnumerable<DraftStep> draft)
    {
        var steps = draft.ToList();
        var dropped = new List<DraftStep>();
        var sprayCount = CountSprays(req.OtherSteps);
        var rules = new DayRules(req.Today, req.NowHourVn, req.Preferences, sprayCount, req.Weather);
        var lastWorkDay = req.HarvestDate?.AddDays(-1);

        // ---------------- Phun trước: đây là việc bị ràng buộc nhiều nhất ----------------
        var sprays = steps.Where(s => IsSpray(s.StepType) && s.Date.HasValue).OrderBy(s => s.Date).ToList();
        var originalFirstSpray = sprays.FirstOrDefault()?.Date;
        var used = new Dictionary<int, (int Count, DateOnly Last)>();
        foreach (var s in sprays)
        {
            var product = s.ProductId.HasValue ? req.Products.GetValueOrDefault(s.ProductId.Value) : null;
            var profile = product?.Profile;
            var before = product != null && used.TryGetValue(product.ProductId, out var u) ? u : (Count: 0, Last: default);
            if (profile?.MaxApplicationsPerSeason is int max && before.Count >= max)
            {
                steps.Remove(s);
                s.Reasons.Add(ScheduleCodes.LimitReached);
                dropped.Add(s);
                continue;
            }

            s.TimeOfDay = profile != null && !AllowsTimeOfDay(profile, s.TimeOfDay)
                ? PickTimeOfDay(profile, req.Preferences.PreferredTimeOfDay)
                : s.TimeOfDay ?? req.Preferences.PreferredTimeOfDay ?? ScheduleTimeOfDay.SangSom;

            var wanted = s.Date!.Value;
            var earliest = req.Today;
            if (before.Count > 0 && MinInterval(profile) is int gap) earliest = Max(earliest, before.Last.AddDays(gap));
            DateOnly? latest = req.HarvestDate.HasValue && product != null
                ? HarvestPhiRule.LastSafeSprayDate(req.HarvestDate.Value, product.MedicineType, product.PhiDays)
                : lastWorkDay;

            var avoidHours = profile?.AvoidRainHours is > 0 ? profile.AvoidRainHours.Value : DefaultAvoidRainHours;
            var watchesRain = product is not { RainResistant: true } && req.Weather is { IsSimulated: false };
            var reasons = new List<string>();
            bool Fits(DateOnly d, bool avoidRain)
            {
                if (rules.IsBusy(d)) { AddOnce(reasons, ScheduleCodes.MovedBusy); return false; }
                if (rules.SlotPassed(d, s.TimeOfDay!)) return false;
                if (rules.SprayFull(d)) { AddOnce(reasons, ScheduleCodes.MovedConflict); return false; }
                if (avoidRain && rules.RainAt(d, s.TimeOfDay!, avoidHours) == RainStatus.Rainy)
                {
                    AddOnce(reasons, ScheduleCodes.MovedRain);
                    return false;
                }
                return true;
            }

            var date = NearestDay(wanted, earliest, latest, d => Fits(d, watchesRain));
            if (date == null && watchesRain)
            {
                // Ngày nào cũng mưa: vẫn giữ một ngày hợp lệ, nói thật để người dùng xem trời
                reasons.Clear();
                date = NearestDay(wanted, earliest, latest, d => Fits(d, false));
                if (date != null) s.Reasons.Add(ScheduleCodes.RainLikely);
            }
            if (date == null && before.Count > 0)
            {
                // Lần phun lặp lại không còn ngày nào vừa đủ khoảng cách vừa kịp cách ly: bỏ, không phun sát ngày hái
                steps.Remove(s);
                s.Reasons.Add(ScheduleCodes.NoSlotFound);
                dropped.Add(s);
                continue;
            }
            // Lần phun đầu không có ngày nào hợp lệ thì để nguyên: bước kiểm tra thời gian cách ly phía sau sẽ chặn
            if (date.HasValue && date != wanted)
            {
                if (wanted < earliest && before.Count > 0) AddOnce(reasons, ScheduleCodes.MovedInterval);
                if (latest.HasValue && wanted > latest.Value) AddOnce(reasons, ScheduleCodes.MovedPhi);
                s.Reasons.AddRange(FormatReasons(reasons, wanted, date.Value));
                s.Date = date;
            }

            var placed = s.Date!.Value;
            sprayCount[placed] = sprayCount.GetValueOrDefault(placed) + 1;
            if (product != null) used[product.ProductId] = (before.Count + 1, placed);
        }

        sprays = sprays.Where(s => !dropped.Contains(s)).OrderBy(s => s.Date).ToList();
        var firstSpray = sprays.FirstOrDefault();

        // ---------------- Việc còn lại: tránh ngày bận, giữ thứ tự quanh lần phun ----------------
        bool Place(DraftStep s, DateOnly wanted, DateOnly earliest, DateOnly? latest, string? why)
        {
            var original = s.Date!.Value;
            var reasons = new List<string>();
            var day = NearestDay(wanted, earliest, latest, d =>
            {
                if (rules.IsBusy(d)) { AddOnce(reasons, ScheduleCodes.MovedBusy); return false; }
                return s.TimeOfDay == null || !rules.SlotPassed(d, s.TimeOfDay);
            });
            if (day == null) return false;
            if (day == original) return true;
            if (why != null && wanted != original) reasons.Insert(0, why);
            s.Reasons.AddRange(FormatReasons(reasons, original, day.Value));
            s.Date = day;
            return true;
        }

        var others = steps.Where(s => s.Date.HasValue && !IsSpray(s.StepType) && !IsType(s, "HARVEST")).OrderBy(s => s.Date).ToList();
        var pruning = others.Where(s => IsType(s, "CULTURAL") && PrunesLeaves.IsMatch(s.Title) && !BeforeHarvestWork.IsMatch(s.Title)).ToList();
        foreach (var s in others.Where(s => IsType(s, "CULTURAL") || IsType(s, "NOTE")))
        {
            Place(s, s.Date!.Value, req.Today, lastWorkDay, null);
        }

        if (firstSpray != null && pruning.Count > 0)
        {
            // Sổ tay: tỉa bỏ lá bệnh rồi mới phun
            var sprayDay = firstSpray.Date!.Value;
            var prune = pruning.OrderBy(s => s.Date).First();
            if (prune.Date > sprayDay)
            {
                prune.Reasons.AddRange(FormatReasons(new() { ScheduleCodes.BeforeSpray }, prune.Date.Value, sprayDay));
                prune.Date = sprayDay;
            }
            foreach (var s in pruning.Where(s => s.Date == sprayDay)) s.TimeOfDay = firstSpray.TimeOfDay;
        }

        var rechecks = others.Where(s => IsType(s, "RECHECK")).ToList();
        if (firstSpray != null)
        {
            // Lần phun dời mấy ngày thì lần kiểm tra sau phun dời theo từng ấy ngày
            var sprayDay = firstSpray.Date!.Value;
            var shift = sprayDay.DayNumber - originalFirstSpray!.Value.DayNumber;
            var after = rechecks.Where(s => s.Date > originalFirstSpray).ToList();
            if (after.Count == 0 && rechecks.Count > 0)
            {
                var last = rechecks[^1];
                if (!Place(last, sprayDay.AddDays(RecheckAfterSprayDays), sprayDay.AddDays(1), lastWorkDay, ScheduleCodes.AfterSpray))
                {
                    Place(last, last.Date!.Value, req.Today, lastWorkDay, null);
                }
            }
            foreach (var s in after)
            {
                if (!Place(s, shift > 0 ? s.Date!.Value.AddDays(shift) : s.Date!.Value, sprayDay.AddDays(1), lastWorkDay, ScheduleCodes.AfterSpray))
                {
                    Place(s, s.Date!.Value, req.Today, lastWorkDay, null);
                }
            }
            foreach (var s in rechecks.Except(after)) Place(s, s.Date!.Value, req.Today, lastWorkDay, null);
        }
        else
        {
            foreach (var s in rechecks) Place(s, s.Date!.Value, req.Today, lastWorkDay, null);
        }

        // Bón sau khi đã phun và xem lại lá, vì đang trị bệnh thì hạn chế bón
        var firstRecheck = firstSpray == null ? null : rechecks.Where(s => s.Date > firstSpray.Date).Select(s => s.Date).Min();
        var fertilized = new Dictionary<int, (int Count, DateOnly Last)>();
        foreach (var s in others.Where(s => IsType(s, "FERTILIZE")))
        {
            var profile = s.ProductId.HasValue ? req.Products.GetValueOrDefault(s.ProductId.Value)?.Profile : null;
            var before = s.ProductId.HasValue && fertilized.TryGetValue(s.ProductId.Value, out var f) ? f : (Count: 0, Last: default);
            if (profile is { NoSeasonLimit: not true, MaxApplicationsPerSeason: int max } && before.Count >= max)
            {
                steps.Remove(s);
                s.Reasons.Add(ScheduleCodes.LimitReached);
                dropped.Add(s);
                continue;
            }
            var earliest = req.Today;
            var why = ScheduleCodes.AfterSpray;
            if (firstSpray != null) earliest = Max(earliest, (firstRecheck ?? firstSpray.Date!.Value).AddDays(1));
            if (before.Count > 0 && MinInterval(profile) is int gap && before.Last.AddDays(gap) > earliest)
            {
                earliest = before.Last.AddDays(gap);
                why = ScheduleCodes.MovedInterval;
            }
            if (!Place(s, Max(s.Date!.Value, earliest), earliest, lastWorkDay, why) && firstSpray != null && before.Count == 0)
            {
                // Sát ngày hái, không còn chỗ sau lần kiểm tra: ít nhất vẫn bón sau khi phun
                var afterSpray = firstSpray.Date!.Value.AddDays(1);
                if (!Place(s, Max(s.Date!.Value, afterSpray), afterSpray, lastWorkDay, why)) Place(s, s.Date!.Value, req.Today, lastWorkDay, null);
            }
            if (s.ProductId.HasValue) fertilized[s.ProductId.Value] = (before.Count + 1, s.Date!.Value);
        }

        var ordered = steps
            .OrderBy(s => s.Date ?? DateOnly.MaxValue)
            .ThenBy(s => TimeRank(s.TimeOfDay))
            .ThenBy(s => DraftRank(s.StepType))
            .ThenBy(s => s.Index)
            .ToList();
        return new NewPlanResult(ordered, dropped);
    }

    /// <summary>Ngày hợp lệ gần nhất: từ ngày mong muốn trở đi trước, hết ngày thì lùi về trước.</summary>
    private static DateOnly? NearestDay(DateOnly wanted, DateOnly earliest, DateOnly? latest, Func<DateOnly, bool> fits)
    {
        var from = Max(wanted, earliest);
        for (var i = 0; i <= SearchHorizonDays; i++)
        {
            var d = from.AddDays(i);
            if (latest.HasValue && d > latest.Value) break;
            if (fits(d)) return d;
        }
        var back = latest.HasValue ? Min(from.AddDays(-1), latest.Value) : from.AddDays(-1);
        for (var d = back; d >= earliest; d = d.AddDays(-1))
        {
            if (fits(d)) return d;
        }
        return null;
    }

    private static int? MinInterval(UsageProfile? profile)
    {
        var min = profile?.IntervalDays?.Min ?? profile?.IntervalDays?.Max;
        return min is >= 1 ? (int)Math.Ceiling(min.Value) : null;
    }

    private static bool AllowsTimeOfDay(UsageProfile profile, string? timeOfDay)
    {
        if (timeOfDay == null) return false;
        var allowed = (profile.TimeOfDay ?? new List<string>()).Select(ScheduleTimeOfDay.FromProfileText).Where(x => x != null).ToList();
        return allowed.Count == 0 || allowed.Contains(timeOfDay);
    }

    private static bool IsType(DraftStep s, string type) => string.Equals(s.StepType, type, StringComparison.OrdinalIgnoreCase);

    private static int TimeRank(string? timeOfDay) => timeOfDay == ScheduleTimeOfDay.ChieuMat ? 1 : 0;

    private static int DraftRank(string type) => type.ToUpperInvariant() switch
    {
        "CULTURAL" => 0,
        "SPRAY" => 1,
        "RECHECK" => 2,
        "FERTILIZE" => 3,
        "NOTE" => 4,
        _ => 5,
    };
}
