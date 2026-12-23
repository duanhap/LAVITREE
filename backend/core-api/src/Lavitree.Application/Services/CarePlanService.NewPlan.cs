using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.DTOs;
using Lavitree.Application.Scheduling;

namespace Lavitree.Application.Services;

/// <summary>Kế hoạch mới do Lavi soạn: nạp ngày bận, thuốc, dự báo rồi nhờ <see cref="CareScheduler.ArrangeNewPlan"/> xếp ngày.</summary>
public partial class CarePlanService
{
    /// <summary>Lavi chỉ chờ Core 5 giây, nên dự báo chậm quá mức này thì xếp lịch mà chưa xét mưa.</summary>
    private static readonly TimeSpan NewPlanWeatherWait = TimeSpan.FromSeconds(3);

    /// <summary>Sửa thẳng ngày trong <paramref name="operations"/>; trả về câu tóm tắt theo ngày mới và những chỗ đã đổi.</summary>
    private async Task<(string Summary, List<string> Notes, string? Moved)> ArrangeNewPlanAsync(
        Guid userId, List<CarePlanOperationDto> operations, string summary, List<DateOnly>? extraBusyDates, CancellationToken ct)
    {
        var notes = new List<string>();
        var op = operations.FirstOrDefault(o => string.Equals(o.Op?.Trim(), "create_plan", StringComparison.OrdinalIgnoreCase));
        if (op?.Steps == null || op.Steps.All(s => !s.ScheduledDate.HasValue)) return (summary, notes, null);

        var productIds = op.Steps.Where(s => s.ProductId.HasValue).Select(s => s.ProductId!.Value).Distinct().ToList();
        var products = await _products.GetActiveByIdsAsync(productIds, ct);
        var profiles = await ResolveProfilesAsync(products, op.DiseaseCode, op.PlantId, ct);
        var inputs = products.ToDictionary(p => p.Id, p => ToScheduleInput(p, profiles[p.Id]));
        var otherSteps = await _plans.GetActiveScheduledStepsAsync(userId, null, ct);

        var source = op.Steps;
        var sprays = source.Where(s => string.Equals(s.StepType, "SPRAY", StringComparison.OrdinalIgnoreCase)).ToList();
        var watchesRain = sprays.Any(s => !(s.ProductId.HasValue && inputs.TryGetValue(s.ProductId.Value, out var p) && p.RainResistant));
        WeatherInput? weather = null;
        if (watchesRain)
        {
            if (string.IsNullOrWhiteSpace(op.Location))
            {
                notes.Add("Chưa biết vườn ở đâu nên ngày phun chưa xét mưa.");
            }
            else
            {
                weather = await LoadWeatherInTimeAsync(op.Location, ct);
                if (weather == null || weather.IsSimulated) notes.Add("Chưa lấy được dự báo nên ngày phun chưa xét mưa.");
            }
        }

        var result = CareScheduler.ArrangeNewPlan(
            new NewPlanRequest
            {
                Today = CarePlanValidator.TodayVn(),
                NowHourVn = DateTime.UtcNow.AddHours(7).Hour,
                HarvestDate = op.HarvestDate,
                Preferences = await BuildPreferencesInputAsync(userId, extraBusyDates?.Take(14).ToList(), ct),
                OtherSteps = otherSteps
                    .Select(s => new ExistingStepInput(false, s.StepType, s.ScheduledDate!.Value, s.ProductId, s.Status))
                    .ToList(),
                Products = inputs,
                Weather = weather,
            },
            source.Select((s, i) => new DraftStep
            {
                Index = i,
                StepType = string.IsNullOrWhiteSpace(s.StepType) ? "CULTURAL" : s.StepType.Trim(),
                Title = s.Title ?? string.Empty,
                Date = s.ScheduledDate,
                TimeOfDay = CarePlanValidator.NormalizeTimeOfDay(s.TimeOfDay),
                ProductId = s.ProductId,
            }));

        var arranged = new List<CreateCarePlanStepRequest>();
        var moves = new List<(DateOnly From, DateOnly To)>();
        string? movedSpray = null, movedTask = null;
        foreach (var d in result.Steps)
        {
            var step = source[d.Index];
            var from = step.ScheduledDate;
            var why = DescribeReasons(d.Reasons);
            step.Title = StepDateText.Shift(step.Title, from, d.Date) ?? string.Empty;
            step.Notes = StepDateText.Shift(step.Notes, from, d.Date);
            if (why != null)
            {
                step.Notes = TrimToNull($"{why} {step.Notes}", 500);
                notes.Add($"\"{step.Title}\" ngày {CarePlanValidator.FormatDateVi(d.Date!.Value)}: {why}");
            }
            // Chỉ kể việc bị dời hoặc phải phun vào ngày dễ mưa; các ghi chú khác không cần nói trong câu trả lời
            if (why != null && (d.Date != from || d.Reasons.Contains(ScheduleCodes.RainLikely)))
            {
                var line = $"\"{step.Title}\" xếp vào ngày {CarePlanValidator.FormatDateVi(d.Date!.Value)}. {why}";
                if (d.StepType.Equals("SPRAY", StringComparison.OrdinalIgnoreCase)) movedSpray ??= line;
                else movedTask ??= line;
            }
            if (from.HasValue && d.Date.HasValue) moves.Add((from.Value, d.Date.Value));
            step.ScheduledDate = d.Date;
            step.TimeOfDay = d.TimeOfDay;
            step.StepOrder = null;
            arranged.Add(step);
        }
        foreach (var d in result.Dropped)
        {
            var why = d.Reasons.Contains(ScheduleCodes.NoSlotFound)
                ? "không còn ngày nào đủ khoảng cách và kịp thời gian cách ly trước khi hái"
                : "vượt số lần tối đa một vụ theo nhãn";
            notes.Add($"Đã bỏ \"{source[d.Index].Title}\" vì {why}.");
        }
        op.Steps = arranged;

        // Câu tóm tắt nhắc ngày cũ: chỉ sửa ngày mà mọi việc của ngày đó cùng dời, và không sửa dây chuyền
        var clear = moves.GroupBy(m => m.From).Where(g => g.Select(m => m.To).Distinct().Count() == 1)
            .Select(g => (From: g.Key, To: g.First().To)).Where(m => m.From != m.To).ToList();
        if (!clear.Any(a => clear.Any(b => b.From == a.To)))
        {
            foreach (var (from, to) in clear) summary = StepDateText.Shift(summary, from, to)!;
        }
        return (summary.Length <= 500 ? summary : summary[..500], notes, movedSpray ?? movedTask);
    }

    private async Task<WeatherInput?> LoadWeatherInTimeAsync(string location, CancellationToken ct)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(NewPlanWeatherWait);
        try
        {
            return await LoadWeatherAsync(location, limit.Token);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return null;
        }
    }
}
