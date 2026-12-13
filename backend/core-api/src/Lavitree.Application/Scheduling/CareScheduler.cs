using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Scheduling;

// =============================================================================
// TASK-49: Bộ lập lịch Kế hoạch chăm vườn (hàm thuần, tất định).
// Code tính mọi con số (ngày, số lần, PHI, luân phiên, dời ngày). Không đọc DB, không gọi HTTP,
// không dùng DateTime.Now: service bên ngoài nạp dữ liệu rồi truyền vào.
// Quy tắc R1–R9, S1–S3: tasks/sprint-03/task-49-care-plan-scheduler.md mục 2.3.
// =============================================================================

/// <summary>Mã cảnh báo / lý do cố định. UI và Lavi tự diễn giải thành lời.</summary>
public static class ScheduleCodes
{
    public const string MissingRule = "MISSING_RULE";
    public const string NotAllowed = "NOT_ALLOWED";
    public const string PhiUnknown = "PHI_UNKNOWN";
    public const string MissingHarvestDate = "MISSING_HARVEST_DATE";
    public const string LateInterval = "LATE_INTERVAL";
    public const string DroppedPhi = "DROPPED_PHI";
    public const string NoRotation = "NO_ROTATION";
    public const string MovedRain = "MOVED_RAIN";
    public const string MovedBusy = "MOVED_BUSY";
    public const string MovedConflict = "MOVED_CONFLICT";
    public const string Truncated = "TRUNCATED";
    public const string SimulatedWeather = "SIMULATED_WEATHER";
    public const string NoLimitCap = "NO_LIMIT_CAP";
    public const string SameDaySpray = "SAME_DAY_SPRAY";
    public const string NoSlotFound = "NO_SLOT_FOUND";
    /// <summary>Kế hoạch đã có đủ số lần dùng tối đa của sản phẩm nên không xếp thêm (Detail = số lần đã có).</summary>
    public const string LimitReached = "LIMIT_REACHED";
}

public static class ScheduleTimeOfDay
{
    public const string SangSom = "SANG_SOM";
    public const string ChieuMat = "CHIEU_MAT";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal) { SangSom, ChieuMat };

    /// <summary>Giờ bắt đầu (giờ Việt Nam) của buổi, dùng để xét khung tránh mưa.</summary>
    public static int StartHour(string code) => code == ChieuMat ? 16 : 6;

    /// <summary>Quá giờ này (giờ Việt Nam) thì buổi đó của hôm nay đã qua: sáng sớm sau 9 giờ, chiều mát sau 19 giờ (lỗi 19).</summary>
    public static int PassedAfterHour(string code) => StartHour(code) + 3;

    /// <summary>Đổi chữ trong phiếu ("sáng sớm", "chiều mát"...) sang mã buổi. Không nhận ra thì null.</summary>
    public static string? FromProfileText(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var t = text.Trim().ToLowerInvariant();
        if (t.Contains("chiều") || t.Contains("chieu") || t.Contains("tối") || t.Contains("toi")) return ChieuMat;
        if (t.Contains("sáng") || t.Contains("sang")) return SangSom;
        return null;
    }
}

/// <summary>Một sản phẩm người dùng chọn, phiếu liều đã được service chọn sẵn (phiếu đã duyệt → phiếu bao bì).</summary>
public sealed record ScheduleProductInput(
    int ProductId,
    string Name,
    string MedicineType,
    int? PhiDays,
    bool RainResistant,
    bool IsAllowed,
    UsageProfile? Profile,
    string? ActionGroup,
    string? DoseText)
{
    public bool IsSupply => string.Equals(MedicineType?.Trim(), CareScheduler.SupplyType, StringComparison.OrdinalIgnoreCase);
}

/// <summary>Bước đã có (mọi kế hoạch ACTIVE của user). Bước SKIPPED không cần truyền vào.</summary>
public sealed record ExistingStepInput(
    bool SamePlan,
    string StepType,
    DateOnly Date,
    int? ProductId,
    string Status);

/// <summary>Một khung dự báo 3 giờ, giờ bắt đầu theo giờ Việt Nam.</summary>
public sealed record WeatherSlot(DateTime LocalStart, int RainProbabilityPercent, double RainMm);

public sealed class WeatherInput
{
    public List<WeatherSlot> Slots { get; init; } = new();
    public bool IsSimulated { get; init; }
}

public sealed class SchedulePreferencesInput
{
    /// <summary>bit 0 = Thứ 2 … bit 6 = Chủ nhật.</summary>
    public int BusyWeekdays { get; init; }
    public IReadOnlyCollection<DateOnly> BusyDates { get; init; } = Array.Empty<DateOnly>();
    public int MaxSpraysPerDay { get; init; } = 1;
    public string? PreferredTimeOfDay { get; init; }

    public static int WeekdayBit(DayOfWeek day) => 1 << (((int)day + 6) % 7);
}

public sealed class ScheduleRequest
{
    public DateOnly Today { get; init; }
    public DateOnly StartDate { get; init; }
    /// <summary>Giờ hiện tại (giờ Việt Nam). Có giá trị thì không xếp vào buổi đã qua của hôm nay; null = không xét.</summary>
    public int? NowHourVn { get; init; }
    public DateOnly? HarvestDate { get; init; }
    public List<ScheduleProductInput> Products { get; init; } = new();
    public SchedulePreferencesInput Preferences { get; init; } = new();
    public List<ExistingStepInput> ExistingSteps { get; init; } = new();
    public WeatherInput? Weather { get; init; }
    /// <summary>Số bước còn được thêm vào kế hoạch (40 − số bước đang có).</summary>
    public int MaxNewSteps { get; init; } = 40;
    /// <summary>Kế hoạch chưa có bước HARVEST thì thêm bước thu hoạch.</summary>
    public bool AddHarvestStep { get; init; } = true;
}

public sealed class ProposedStep
{
    public string StepType { get; set; } = "SPRAY";
    public DateOnly Date { get; set; }
    public string? TimeOfDay { get; set; }
    public int? ProductId { get; set; }
    public string? ProductName { get; set; }
    public string? DosageText { get; set; }
    public string Title { get; set; } = string.Empty;
    public List<string> Reasons { get; set; } = new();
    /// <summary>null = không xét thời tiết (bước không phải phun, hoặc thuốc chống rửa trôi).</summary>
    public bool? ForecastAvailable { get; set; }
}

public sealed record ScheduleWarning(string Code, int? ProductId = null, string? Detail = null);

public sealed class ScheduleResult
{
    public List<ProposedStep> Steps { get; } = new();
    public List<ScheduleWarning> Warnings { get; } = new();
    public DateOnly? LastSafeSprayDate { get; set; }
}

public static class CareScheduler
{
    public const string SupplyType = "Vật tư canh tác";

    // Ngưỡng đã chốt ở mục 3 của phiếu TASK-49 (11/12/2026)
    public const int RainProbabilityThreshold = 60;
    public const double RainMmThreshold = 2.0;
    public const int DefaultAvoidRainHours = 6;
    public const int NoLimitCapDays = 120;
    public const int NoLimitCapCount = 12;
    /// <summary>Tìm ngày hợp lệ tối đa bao nhiêu ngày sau ngày dự kiến.</summary>
    public const int SearchHorizonDays = 60;
    /// <summary>Chặn vòng lặp vô hạn cho vật tư không giới hạn mà đã có ngày thu hoạch rất xa.</summary>
    public const int HardMaxOccurrences = 50;

    public static string FormatDate(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private sealed class Candidate
    {
        public required ScheduleProductInput Product { get; init; }
        public required int IntervalMin { get; init; }
        public required int IntervalMax { get; init; }
        public required int Limit { get; init; }
        public required bool NoSeasonLimit { get; init; }
        public required string TimeOfDay { get; init; }
        public required int AvoidRainHours { get; init; }
        public int Used { get; set; }
        public DateOnly? LastDate { get; set; }
        public bool Exhausted { get; set; }
    }

    private enum RainStatus { Unknown, Dry, Rainy }

    public static ScheduleResult Plan(ScheduleRequest req)
    {
        var result = new ScheduleResult();
        var prefs = req.Preferences;
        var maxPerDay = Math.Clamp(prefs.MaxSpraysPerDay, 1, 3);
        var busyDates = new HashSet<DateOnly>(prefs.BusyDates);
        var start = req.StartDate < req.Today ? req.Today : req.StartDate;

        // Số bước phun theo ngày, tính trên mọi kế hoạch (R8). Bước DONE vẫn tính: ngày đó đã phun.
        var sprayCount = new Dictionary<DateOnly, int>();
        foreach (var s in req.ExistingSteps.Where(s => IsSpray(s.StepType) && !IsSkipped(s.Status)))
        {
            sprayCount[s.Date] = sprayCount.GetValueOrDefault(s.Date) + 1;
        }

        var sprays = new List<Candidate>();
        var supplies = new List<Candidate>();
        foreach (var p in req.Products.GroupBy(p => p.ProductId).Select(g => g.First()))
        {
            var cand = BuildCandidate(p, req, prefs, result);
            if (cand == null) continue;
            if (cand.Used >= cand.Limit)
            {
                // Lỗi 19: trước đây bỏ qua lặng lẽ, hộp thoại báo "xem cảnh báo" mà không có cảnh báo nào
                result.Warnings.Add(new ScheduleWarning(ScheduleCodes.LimitReached, p.ProductId, cand.Used.ToString(CultureInfo.InvariantCulture)));
            }
            (p.IsSupply ? supplies : sprays).Add(cand);
        }

        if (sprays.Count > 0 && !req.HarvestDate.HasValue)
        {
            result.Warnings.Add(new ScheduleWarning(ScheduleCodes.MissingHarvestDate));
        }

        var simulatedNoted = false;
        void NoteSimulated()
        {
            if (simulatedNoted) return;
            simulatedNoted = true;
            result.Warnings.Add(new ScheduleWarning(ScheduleCodes.SimulatedWeather));
        }

        // ---------------- Thuốc phun: một chuỗi phun, luân phiên sản phẩm (R3, R4, R5, R8, R9) ----------------
        var proposedSprays = new List<(ProposedStep Step, Candidate Cand)>();
        if (sprays.Count > 0)
        {
            var samePlanSprays = req.ExistingSteps
                .Where(s => s.SamePlan && IsSpray(s.StepType) && !IsSkipped(s.Status))
                .OrderBy(s => s.Date)
                .ToList();
            DateOnly? prevDate = samePlanSprays.Count > 0 ? samePlanSprays[^1].Date : null;
            var prevProductId = samePlanSprays.Count > 0 ? samePlanSprays[^1].ProductId : null;
            Candidate? prev = sprays.FirstOrDefault(c => c.Product.ProductId == prevProductId);
            var prevMin = prev?.IntervalMin ?? sprays.Min(c => c.IntervalMin);
            var prevMax = prev?.IntervalMax ?? sprays.Max(c => c.IntervalMax);
            var prevGroup = NormGroup(prev?.Product.ActionGroup);
            var rotationWarned = false;

            for (var guard = 0; guard < HardMaxOccurrences * Math.Max(1, sprays.Count); guard++)
            {
                var available = sprays.Where(c => !c.Exhausted && c.Used < c.Limit).ToList();
                if (available.Count == 0) break;

                // R9: ưu tiên khác nhóm tác động với lần trước; trong cùng mức ưu tiên lấy sản phẩm dùng ít hơn, rồi theo thứ tự chọn
                var ordered = available
                    .OrderBy(c => prevGroup != null && NormGroup(c.Product.ActionGroup) == prevGroup ? 1 : 0)
                    .ThenBy(c => c.Used)
                    .ThenBy(c => sprays.IndexOf(c))
                    .ToList();

                ProposedStep? placed = null;
                Candidate? placedCand = null;
                foreach (var cand in ordered)
                {
                    var earliest = start;
                    if (prevDate.HasValue) earliest = Max(earliest, prevDate.Value.AddDays(prevMin));
                    if (cand.LastDate.HasValue) earliest = Max(earliest, cand.LastDate.Value.AddDays(cand.IntervalMin));
                    DateOnly? softMax = prevDate?.AddDays(prevMax);

                    var found = FindDate(earliest, cand, isSpray: true);
                    if (found == null)
                    {
                        cand.Exhausted = true;
                        result.Warnings.Add(new ScheduleWarning(ScheduleCodes.NoSlotFound, cand.Product.ProductId, FormatDate(earliest)));
                        continue;
                    }

                    var (date, reasons, forecastAvailable) = found.Value;
                    if (req.HarvestDate.HasValue && date.AddDays(Math.Max(0, cand.Product.PhiDays ?? 0)) > req.HarvestDate.Value)
                    {
                        // R5 / S1: không bao giờ phun trong thời gian cách ly; bỏ lần này của sản phẩm
                        cand.Exhausted = true;
                        result.Warnings.Add(new ScheduleWarning(ScheduleCodes.DroppedPhi, cand.Product.ProductId, FormatDate(date)));
                        continue;
                    }

                    if (softMax.HasValue && date > softMax.Value) reasons.Add(ScheduleCodes.LateInterval);

                    var group = NormGroup(cand.Product.ActionGroup);
                    if (sprays.Count > 1 && prevGroup != null && group == prevGroup)
                    {
                        reasons.Add(ScheduleCodes.NoRotation);
                        if (!rotationWarned)
                        {
                            rotationWarned = true;
                            result.Warnings.Add(new ScheduleWarning(ScheduleCodes.NoRotation, cand.Product.ProductId));
                        }
                    }

                    cand.Used++;
                    placed = new ProposedStep
                    {
                        StepType = "SPRAY",
                        Date = date,
                        TimeOfDay = cand.TimeOfDay,
                        ProductId = cand.Product.ProductId,
                        ProductName = cand.Product.Name,
                        DosageText = cand.Product.DoseText,
                        Title = $"Phun {cand.Product.Name} (lần {cand.Used})",
                        Reasons = FormatReasons(reasons, earliest, date),
                        ForecastAvailable = cand.Product.RainResistant ? null : forecastAvailable,
                    };
                    placedCand = cand;
                    break;
                }

                if (placed == null || placedCand == null) break;

                proposedSprays.Add((placed, placedCand));
                sprayCount[placed.Date] = sprayCount.GetValueOrDefault(placed.Date) + 1;
                placedCand.LastDate = placed.Date;
                prevDate = placed.Date;
                prevMin = placedCand.IntervalMin;
                prevMax = placedCand.IntervalMax;
                prevGroup = NormGroup(placedCand.Product.ActionGroup);
            }
        }

        // ---------------- Vật tư canh tác (bón phân): mỗi sản phẩm một chuỗi riêng ----------------
        var proposedSupplies = new List<ProposedStep>();
        foreach (var cand in supplies)
        {
            var limit = cand.Limit;
            DateOnly? stopDate = req.HarvestDate?.AddDays(-1);
            if (cand.NoSeasonLimit && !req.HarvestDate.HasValue)
            {
                // R6 + câu (b): chưa có ngày thu hoạch thì dừng sau 120 ngày hoặc 12 lần
                limit = Math.Min(limit, cand.Used + NoLimitCapCount);
                stopDate = start.AddDays(NoLimitCapDays);
                result.Warnings.Add(new ScheduleWarning(ScheduleCodes.NoLimitCap, cand.Product.ProductId));
            }

            var nominal = cand.LastDate.HasValue ? Max(start, cand.LastDate.Value.AddDays(cand.IntervalMin)) : start;
            for (var guard = 0; guard < HardMaxOccurrences && cand.Used < limit; guard++)
            {
                var found = FindDate(nominal, cand, isSpray: false);
                if (found == null)
                {
                    result.Warnings.Add(new ScheduleWarning(ScheduleCodes.NoSlotFound, cand.Product.ProductId, FormatDate(nominal)));
                    break;
                }
                var (date, reasons, _) = found.Value;
                if (stopDate.HasValue && date > stopDate.Value) break;

                if (cand.LastDate.HasValue && date > cand.LastDate.Value.AddDays(cand.IntervalMax)) reasons.Add(ScheduleCodes.LateInterval);

                cand.Used++;
                proposedSupplies.Add(new ProposedStep
                {
                    StepType = "FERTILIZE",
                    Date = date,
                    TimeOfDay = cand.TimeOfDay,
                    ProductId = cand.Product.ProductId,
                    ProductName = cand.Product.Name,
                    DosageText = cand.Product.DoseText,
                    Title = $"Bón {cand.Product.Name} (lần {cand.Used})",
                    Reasons = FormatReasons(reasons, nominal, date),
                });
                cand.LastDate = date;
                nominal = date.AddDays(cand.IntervalMin);
            }
        }

        // R8: bón cùng ngày với bước phun (kế hoạch này hoặc kế hoạch khác) chỉ cảnh báo
        foreach (var f in proposedSupplies)
        {
            if (sprayCount.GetValueOrDefault(f.Date) > 0) f.Reasons.Add(ScheduleCodes.SameDaySpray);
        }

        // ---------------- Bước ngừng phun + thu hoạch ----------------
        var all = new List<ProposedStep>();
        all.AddRange(proposedSprays.Select(x => x.Step));
        all.AddRange(proposedSupplies);

        if (req.HarvestDate.HasValue && proposedSprays.Count > 0)
        {
            var maxPhi = proposedSprays.Max(x => Math.Max(0, x.Cand.Product.PhiDays ?? 0));
            result.LastSafeSprayDate = req.HarvestDate.Value.AddDays(-maxPhi);
            var lastSpray = proposedSprays.Max(x => x.Step.Date);
            if (lastSpray.AddDays(1) < req.HarvestDate.Value)
            {
                all.Add(new ProposedStep
                {
                    StepType = "NOTE",
                    Date = lastSpray.AddDays(1),
                    Title = $"Ngừng phun thuốc, chờ hết thời gian cách ly (PHI tối đa {maxPhi} ngày)",
                });
            }
        }
        if (req.AddHarvestStep && req.HarvestDate.HasValue && all.Count > 0 && req.HarvestDate.Value >= start)
        {
            all.Add(new ProposedStep { StepType = "HARVEST", Date = req.HarvestDate.Value, Title = "Thu hoạch" });
        }

        var ordered2 = all
            .OrderBy(s => s.Date)
            .ThenBy(s => StepRank(s.StepType))
            .ThenBy(s => s.ProductId ?? 0)
            .ToList();

        var capacity = Math.Max(0, req.MaxNewSteps);
        if (ordered2.Count > capacity)
        {
            result.Warnings.Add(new ScheduleWarning(ScheduleCodes.Truncated, null, (ordered2.Count - capacity).ToString(CultureInfo.InvariantCulture)));
            ordered2 = ordered2.Take(capacity).ToList();
        }
        result.Steps.AddRange(ordered2);
        return result;

        // ---------------- Tìm ngày hợp lệ gần nhất từ earliest (S1, S2, R7, R8) ----------------
        (DateOnly Date, List<string> Reasons, bool? ForecastAvailable)? FindDate(DateOnly earliest, Candidate cand, bool isSpray)
        {
            var reasons = new List<string>();
            var d = earliest;
            for (var i = 0; i <= SearchHorizonDays; i++, d = d.AddDays(1))
            {
                if (IsBusy(d))
                {
                    AddOnce(reasons, ScheduleCodes.MovedBusy);
                    continue;
                }
                // Lỗi 19: buổi của hôm nay đã qua (vd. hỏi lúc 21 giờ) thì bắt đầu từ ngày mai
                if (d == req.Today && req.NowHourVn.HasValue
                    && req.NowHourVn.Value >= ScheduleTimeOfDay.PassedAfterHour(cand.TimeOfDay))
                {
                    continue;
                }
                if (isSpray && sprayCount.GetValueOrDefault(d) >= maxPerDay)
                {
                    AddOnce(reasons, ScheduleCodes.MovedConflict);
                    continue;
                }

                bool? forecastAvailable = null;
                if (isSpray && !cand.Product.RainResistant)
                {
                    var rain = RainAt(d, cand.TimeOfDay, cand.AvoidRainHours);
                    forecastAvailable = rain != RainStatus.Unknown;
                    if (rain == RainStatus.Rainy)
                    {
                        if (req.Weather!.IsSimulated)
                        {
                            // Dữ liệu mô phỏng không được dùng để dời ngày, chỉ ghi nhãn
                            NoteSimulated();
                            AddOnce(reasons, ScheduleCodes.SimulatedWeather);
                        }
                        else
                        {
                            AddOnce(reasons, ScheduleCodes.MovedRain);
                            continue;
                        }
                    }
                }
                return (d, reasons, forecastAvailable);
            }
            return null;
        }

        bool IsBusy(DateOnly d) =>
            busyDates.Contains(d) || (prefs.BusyWeekdays & SchedulePreferencesInput.WeekdayBit(d.DayOfWeek)) != 0;

        RainStatus RainAt(DateOnly d, string timeOfDay, int avoidHours)
        {
            var slots = req.Weather?.Slots;
            if (slots == null || slots.Count == 0) return RainStatus.Unknown;
            var windowStart = d.ToDateTime(new TimeOnly(ScheduleTimeOfDay.StartHour(timeOfDay), 0));
            var windowEnd = windowStart.AddHours(Math.Max(1, avoidHours));
            var first = slots.Min(s => s.LocalStart);
            var lastEnd = slots.Max(s => s.LocalStart).AddHours(3);
            // Ngoài phạm vi dự báo: không đoán
            if (windowStart < first || windowEnd > lastEnd) return RainStatus.Unknown;
            var overlap = slots.Where(s => s.LocalStart < windowEnd && s.LocalStart.AddHours(3) > windowStart).ToList();
            if (overlap.Count == 0) return RainStatus.Unknown;
            var rainy = overlap.Max(s => s.RainProbabilityPercent) >= RainProbabilityThreshold
                || overlap.Sum(s => s.RainMm) >= RainMmThreshold;
            return rainy ? RainStatus.Rainy : RainStatus.Dry;
        }
    }

    private static Candidate? BuildCandidate(ScheduleProductInput p, ScheduleRequest req, SchedulePreferencesInput prefs, ScheduleResult result)
    {
        // R2: thuốc cấm / không được phép
        if (!p.IsAllowed)
        {
            result.Warnings.Add(new ScheduleWarning(ScheduleCodes.NotAllowed, p.ProductId));
            return null;
        }
        // Thuốc thiếu PHI không được coi là 0 ngày
        if (!p.IsSupply && !p.PhiDays.HasValue)
        {
            result.Warnings.Add(new ScheduleWarning(ScheduleCodes.PhiUnknown, p.ProductId));
            return null;
        }

        var profile = p.Profile;
        var iv = profile?.IntervalDays;
        var min = iv?.Min ?? iv?.Max;
        var max = iv?.Max ?? iv?.Min;
        var noLimit = profile?.NoSeasonLimit == true;
        var maxApps = profile?.MaxApplicationsPerSeason;

        // R1 + R6: thiếu khoảng cách, hoặc thiếu số lần tối đa mà không được phép "không giới hạn"
        var missing = profile == null || !min.HasValue || min.Value < 1
            || (!p.IsSupply && (noLimit || !maxApps.HasValue))
            || (p.IsSupply && !noLimit && !maxApps.HasValue);
        if (missing)
        {
            result.Warnings.Add(new ScheduleWarning(ScheduleCodes.MissingRule, p.ProductId));
            return null;
        }

        var intervalMin = (int)Math.Ceiling(min!.Value);
        var intervalMax = Math.Max(intervalMin, (int)Math.Ceiling(max!.Value));
        var stepType = p.IsSupply ? "FERTILIZE" : "SPRAY";

        var existing = req.ExistingSteps
            .Where(s => s.SamePlan && s.ProductId == p.ProductId && !IsSkipped(s.Status)
                && string.Equals(s.StepType, stepType, StringComparison.OrdinalIgnoreCase))
            .ToList();

        return new Candidate
        {
            Product = p,
            IntervalMin = intervalMin,
            IntervalMax = intervalMax,
            NoSeasonLimit = p.IsSupply && noLimit,
            Limit = p.IsSupply && noLimit ? int.MaxValue : maxApps!.Value,
            TimeOfDay = PickTimeOfDay(profile!, prefs.PreferredTimeOfDay),
            AvoidRainHours = profile!.AvoidRainHours is > 0 ? profile.AvoidRainHours.Value : DefaultAvoidRainHours,
            // R4: số lần đã có (DONE hoặc đã lên lịch TODO) của cùng sản phẩm trong kế hoạch được tính vào
            Used = existing.Count,
            LastDate = existing.Count > 0 ? existing.Max(s => s.Date) : null,
        };
    }

    /// <summary>S3: buổi ưu tiên của người dùng nếu phiếu cho phép, nếu không lấy buổi đầu tiên của phiếu.</summary>
    private static string PickTimeOfDay(UsageProfile profile, string? preferred)
    {
        var allowed = (profile.TimeOfDay ?? new List<string>())
            .Select(ScheduleTimeOfDay.FromProfileText)
            .Where(x => x != null)
            .Select(x => x!)
            .ToList();
        if (preferred != null && ScheduleTimeOfDay.All.Contains(preferred) && (allowed.Count == 0 || allowed.Contains(preferred)))
        {
            return preferred;
        }
        return allowed.Count > 0 ? allowed[0] : ScheduleTimeOfDay.SangSom;
    }

    private static List<string> FormatReasons(List<string> codes, DateOnly from, DateOnly to)
    {
        var moved = new HashSet<string> { ScheduleCodes.MovedBusy, ScheduleCodes.MovedConflict, ScheduleCodes.MovedRain };
        return codes
            .Select(c => moved.Contains(c) ? $"{c}:{FormatDate(from)}→{FormatDate(to)}" : c)
            .ToList();
    }

    private static void AddOnce(List<string> list, string code)
    {
        if (!list.Contains(code)) list.Add(code);
    }

    private static string? NormGroup(string? g) => string.IsNullOrWhiteSpace(g) ? null : g.Trim().ToUpperInvariant();
    private static bool IsSpray(string t) => string.Equals(t, "SPRAY", StringComparison.OrdinalIgnoreCase);
    private static bool IsSkipped(string s) => string.Equals(s, "SKIPPED", StringComparison.OrdinalIgnoreCase);
    private static DateOnly Max(DateOnly a, DateOnly b) => a > b ? a : b;

    private static int StepRank(string t) => t switch
    {
        "SPRAY" => 0,
        "FERTILIZE" => 1,
        "NOTE" => 2,
        "HARVEST" => 3,
        _ => 4,
    };
}
