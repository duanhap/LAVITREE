using System.Text.Json;
using Lavitree.Application.Scheduling;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Tests;

/// <summary>
/// TASK-49 mục 5: 17 kịch bản bắt buộc cho CareScheduler. "Hôm nay" cố định = Thứ 2, 14/12/2026.
/// </summary>
public class CareSchedulerTests
{
    private static readonly DateOnly Today = new(2026, 12, 14); // Thứ 2

    private static UsageProfile Profile(decimal min, decimal? max, int? maxApps, bool noLimit = false, string? timeOfDay = "sáng sớm") => new()
    {
        IntervalDays = new NumberRange { Min = min, Max = max ?? min },
        MaxApplicationsPerSeason = maxApps,
        NoSeasonLimit = noLimit ? true : null,
        TimeOfDay = timeOfDay == null ? null : new List<string> { timeOfDay },
    };

    private static ScheduleProductInput Drug(int id, string name, int phi, UsageProfile? profile, string? group = null, bool rainResistant = false, string type = "Hóa học")
        => new(id, name, type, phi, rainResistant, true, profile, group, "50 g / bình 16 lít");

    private static ScheduleProductInput Supply(int id, string name, UsageProfile? profile)
        => new(id, name, CareScheduler.SupplyType, null, false, true, profile, null, "1 kg / gốc");

    private static ScheduleRequest Request(
        IEnumerable<ScheduleProductInput> products,
        DateOnly? harvest,
        DateOnly? start = null,
        SchedulePreferencesInput? prefs = null,
        List<ExistingStepInput>? existing = null,
        WeatherInput? weather = null) => new()
    {
        Today = Today,
        StartDate = start ?? Today,
        HarvestDate = harvest,
        Products = products.ToList(),
        Preferences = prefs ?? new SchedulePreferencesInput(),
        ExistingSteps = existing ?? new List<ExistingStepInput>(),
        Weather = weather,
    };

    private static List<ProposedStep> Sprays(ScheduleResult r) => r.Steps.Where(s => s.StepType == "SPRAY").ToList();
    private static List<ProposedStep> Fertilizes(ScheduleResult r) => r.Steps.Where(s => s.StepType == "FERTILIZE").ToList();
    private static bool HasWarning(ScheduleResult r, string code) => r.Warnings.Any(w => w.Code == code);

    /// <summary>Dự báo 3 giờ một khung từ 14/12 00:00 tới hết 18/12, khô ráo, trừ các khung được chỉ định là mưa.</summary>
    private static WeatherInput Forecast(bool simulated, params DateTime[] rainySlots)
    {
        var slots = new List<WeatherSlot>();
        for (var t = new DateTime(2026, 12, 14, 0, 0, 0); t < new DateTime(2026, 12, 19, 0, 0, 0); t = t.AddHours(3))
        {
            var rainy = rainySlots.Contains(t);
            slots.Add(new WeatherSlot(t, rainy ? 80 : 10, rainy ? 5.0 : 0.0));
        }
        return new WeatherInput { Slots = slots, IsSimulated = simulated };
    }

    // 1
    [Fact]
    public void Ridomil_ThreeSprays_SevenDaysApart_StopNote_And_PhiRespected()
    {
        var harvest = Today.AddDays(30);
        var r = CareScheduler.Plan(Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 10, 3)) }, harvest));

        var sprays = Sprays(r);
        Assert.Equal(new[] { Today, Today.AddDays(7), Today.AddDays(14) }, sprays.Select(s => s.Date));
        Assert.All(sprays, s => Assert.True(s.Date.AddDays(7) < harvest));
        Assert.Contains(r.Steps, s => s.StepType == "NOTE" && s.Date == Today.AddDays(15));
        Assert.Contains(r.Steps, s => s.StepType == "HARVEST" && s.Date == harvest);
        // loi-code/02: phải còn hơn 7 ngày tới lúc hái, nên hạn cuối phun là 8 ngày trước ngày hái
        Assert.Equal(harvest.AddDays(-8), r.LastSafeSprayDate);
        Assert.Equal("Phun Ridomil Gold (lần 3)", sprays[2].Title);
        Assert.Equal(ScheduleTimeOfDay.SangSom, sprays[0].TimeOfDay);
    }

    // 2
    [Fact]
    public void Ridomil_TwelveDaysToHarvest_OnlySafeSprays_RestDroppedPhi()
    {
        var harvest = Today.AddDays(12); // ngày cuối được phun = Today + 5
        var r = CareScheduler.Plan(Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 10, 3)) }, harvest));

        var sprays = Sprays(r);
        Assert.Single(sprays);
        Assert.Equal(Today, sprays[0].Date);
        Assert.True(HasWarning(r, ScheduleCodes.DroppedPhi));
    }

    // loi-code/02: biên thời gian cách ly giống Lavi (bằng là chặn, hơn 1 ngày là được)
    [Fact]
    public void PhiBoundary_SprayWithExactlyPhiDaysLeft_IsDropped_OneMoreDayIsKept()
    {
        // Lần 3 rơi vào Today + 14. Hái Today + 21: còn đúng 7 ngày = PHI, phải bỏ lần 3
        var equal = CareScheduler.Plan(Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 10, 3)) }, Today.AddDays(21)));
        Assert.Equal(new[] { Today, Today.AddDays(7) }, Sprays(equal).Select(s => s.Date));
        Assert.True(HasWarning(equal, ScheduleCodes.DroppedPhi));
        Assert.Equal(Today.AddDays(13), equal.LastSafeSprayDate);

        // Hái Today + 22: còn 8 ngày, lần 3 được giữ
        var plusOne = CareScheduler.Plan(Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 10, 3)) }, Today.AddDays(22)));
        Assert.Equal(new[] { Today, Today.AddDays(7), Today.AddDays(14) }, Sprays(plusOne).Select(s => s.Date));
        Assert.False(HasWarning(plusOne, ScheduleCodes.DroppedPhi));
        Assert.Equal(Today.AddDays(14), plusOne.LastSafeSprayDate);
    }

    // 3
    [Fact]
    public void Vermicompost_NoSeasonLimit_FertilizeEvery15Days_UntilBeforeHarvest()
    {
        var harvest = Today.AddDays(90);
        var r = CareScheduler.Plan(Request(new[] { Supply(9, "Phân trùn quế", Profile(15, 40, null, noLimit: true)) }, harvest));

        var dates = Fertilizes(r).Select(s => s.Date).ToList();
        Assert.Equal(Enumerable.Range(0, 6).Select(i => Today.AddDays(15 * i)), dates);
        Assert.All(dates, d => Assert.True(d < harvest));
        Assert.False(HasWarning(r, ScheduleCodes.MissingRule));
        Assert.DoesNotContain(r.Steps, s => s.StepType == "NOTE"); // không có thuốc phun thì không có bước ngừng phun
    }

    // 4
    [Fact]
    public void Vermicompost_NoHarvestDate_StopsAtHardCap()
    {
        var r = CareScheduler.Plan(Request(new[] { Supply(9, "Phân trùn quế", Profile(15, 40, null, noLimit: true)) }, harvest: null));

        var dates = Fertilizes(r).Select(s => s.Date).ToList();
        Assert.Equal(9, dates.Count); // ngày 0, 15, …, 120
        Assert.True(dates[^1] <= Today.AddDays(CareScheduler.NoLimitCapDays));
        Assert.True(dates.Count <= CareScheduler.NoLimitCapCount);
        Assert.True(HasWarning(r, ScheduleCodes.NoLimitCap));
    }

    // 5
    [Fact]
    public void ChemicalDrug_WithNoSeasonLimitFlag_IsTreatedAsMissingRule()
    {
        var r = CareScheduler.Plan(Request(new[] { Drug(2, "Thuốc X", 7, Profile(7, 10, null, noLimit: true)) }, Today.AddDays(60)));

        Assert.Empty(r.Steps);
        Assert.Contains(r.Warnings, w => w.Code == ScheduleCodes.MissingRule && w.ProductId == 2);
    }

    // 6
    [Fact]
    public void MissingIntervalDays_IsNotScheduled()
    {
        var profile = new UsageProfile { MaxApplicationsPerSeason = 3 };
        var r = CareScheduler.Plan(Request(new[] { Drug(3, "Thuốc Y", 7, profile) }, Today.AddDays(60)));

        Assert.Empty(r.Steps);
        Assert.Contains(r.Warnings, w => w.Code == ScheduleCodes.MissingRule && w.ProductId == 3);
    }

    // 7
    [Fact]
    public void BusySunday_MovesToMonday_AndKeepsMinimumInterval()
    {
        var sunday = new DateOnly(2026, 12, 20);
        var prefs = new SchedulePreferencesInput { BusyWeekdays = SchedulePreferencesInput.WeekdayBit(DayOfWeek.Sunday) };
        var r = CareScheduler.Plan(Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 10, 2)) }, Today.AddDays(60), start: sunday, prefs: prefs));

        var sprays = Sprays(r);
        Assert.Equal(sunday.AddDays(1), sprays[0].Date);
        Assert.Contains("MOVED_BUSY:2026-12-20→2026-12-21", sprays[0].Reasons);
        Assert.True(sprays[1].Date >= sprays[0].Date.AddDays(7));
        Assert.NotEqual(DayOfWeek.Sunday, sprays[1].Date.DayOfWeek);
    }

    // 8
    [Fact]
    public void SprayAlreadyScheduledInOtherPlan_SameDay_IsMoved()
    {
        var existing = new List<ExistingStepInput> { new(SamePlan: false, "SPRAY", Today, 77, "TODO") };
        var r = CareScheduler.Plan(Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 10, 1)) }, Today.AddDays(60), existing: existing));

        var spray = Assert.Single(Sprays(r));
        Assert.Equal(Today.AddDays(1), spray.Date);
        Assert.Contains("MOVED_CONFLICT:2026-12-14→2026-12-15", spray.Reasons);
    }

    // 9
    [Fact]
    public void RainForecast_NotRainResistant_MovesToNearestDryDay()
    {
        var weather = Forecast(false, new DateTime(2026, 12, 14, 6, 0, 0), new DateTime(2026, 12, 14, 9, 0, 0));
        var r = CareScheduler.Plan(Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 10, 1)) }, Today.AddDays(60), weather: weather));

        var spray = Assert.Single(Sprays(r));
        Assert.Equal(Today.AddDays(1), spray.Date);
        Assert.Contains("MOVED_RAIN:2026-12-14→2026-12-15", spray.Reasons);
        Assert.True(spray.ForecastAvailable);
    }

    // 10
    [Fact]
    public void RainForecast_RainResistantProduct_IsNotMoved()
    {
        var weather = Forecast(false, new DateTime(2026, 12, 14, 6, 0, 0), new DateTime(2026, 12, 14, 9, 0, 0));
        var r = CareScheduler.Plan(Request(new[] { Drug(1, "Thuốc bám dính", 7, Profile(7, 10, 1), rainResistant: true) }, Today.AddDays(60), weather: weather));

        var spray = Assert.Single(Sprays(r));
        Assert.Equal(Today, spray.Date);
        Assert.DoesNotContain(spray.Reasons, x => x.StartsWith(ScheduleCodes.MovedRain));
    }

    // 11
    [Fact]
    public void SimulatedWeather_NeverMovesTheDate_OnlyFlags()
    {
        var weather = Forecast(true, new DateTime(2026, 12, 14, 6, 0, 0), new DateTime(2026, 12, 14, 9, 0, 0));
        var r = CareScheduler.Plan(Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 10, 1)) }, Today.AddDays(60), weather: weather));

        var spray = Assert.Single(Sprays(r));
        Assert.Equal(Today, spray.Date);
        Assert.True(HasWarning(r, ScheduleCodes.SimulatedWeather));
        Assert.Contains(ScheduleCodes.SimulatedWeather, spray.Reasons);
    }

    // 12
    [Fact]
    public void TwoDrugs_DifferentActionGroups_Rotate()
    {
        var products = new[]
        {
            Drug(1, "Thuốc A", 7, Profile(7, 10, 2), group: "FRAC 4"),
            Drug(2, "Thuốc B", 7, Profile(7, 10, 2), group: "FRAC M1"),
        };
        var r = CareScheduler.Plan(Request(products, Today.AddDays(90)));

        Assert.Equal(new int?[] { 1, 2, 1, 2 }, Sprays(r).Select(s => s.ProductId));
        Assert.False(HasWarning(r, ScheduleCodes.NoRotation));
    }

    // 13
    [Fact]
    public void TwoDrugs_SameActionGroup_StillScheduled_WithNoRotationWarning()
    {
        var products = new[]
        {
            Drug(1, "Thuốc A", 7, Profile(7, 10, 2), group: "FRAC 4"),
            Drug(2, "Thuốc C", 7, Profile(7, 10, 2), group: "frac 4"),
        };
        var r = CareScheduler.Plan(Request(products, Today.AddDays(90)));

        Assert.Equal(4, Sprays(r).Count);
        Assert.True(HasWarning(r, ScheduleCodes.NoRotation));
    }

    // 14
    [Fact]
    public void RepeatedMoves_BeyondMaxInterval_FlagLateInterval()
    {
        var busy = new[] { Today.AddDays(7), Today.AddDays(8), Today.AddDays(9) };
        var prefs = new SchedulePreferencesInput { BusyDates = busy };
        var r = CareScheduler.Plan(Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 8, 2)) }, Today.AddDays(60), prefs: prefs));

        var sprays = Sprays(r);
        Assert.Equal(Today.AddDays(10), sprays[1].Date);
        Assert.Contains(ScheduleCodes.LateInterval, sprays[1].Reasons);
        Assert.Contains(sprays[1].Reasons, x => x.StartsWith(ScheduleCodes.MovedBusy));
    }

    // 15
    [Fact]
    public void MoveThatBreaksPhi_DropsTheApplication()
    {
        var start = new DateOnly(2026, 12, 20);
        var harvest = new DateOnly(2026, 12, 28); // ngày cuối được phun = 21/12
        var prefs = new SchedulePreferencesInput { BusyDates = new[] { start, start.AddDays(1), start.AddDays(2) } };
        var r = CareScheduler.Plan(Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 10, 1)) }, harvest, start: start, prefs: prefs));

        Assert.Empty(Sprays(r));
        Assert.Contains(r.Warnings, w => w.Code == ScheduleCodes.DroppedPhi && w.Detail == "2026-12-23");
    }

    // 16
    [Fact]
    public void ExistingDoneApplications_CountTowardMax()
    {
        var existing = new List<ExistingStepInput>
        {
            new(SamePlan: true, "SPRAY", new DateOnly(2026, 12, 1), 1, "DONE"),
            new(SamePlan: true, "SPRAY", new DateOnly(2026, 12, 8), 1, "DONE"),
        };
        var r = CareScheduler.Plan(Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 10, 3)) }, Today.AddDays(60), existing: existing));

        var spray = Assert.Single(Sprays(r));
        Assert.Equal(new DateOnly(2026, 12, 15), spray.Date); // 08/12 + 7, không sớm hơn khoảng tối thiểu
        Assert.Equal("Phun Ridomil Gold (lần 3)", spray.Title);
    }

    // 17
    [Fact]
    public void SameInput_SameOutput()
    {
        ScheduleRequest Build() => Request(
            new[]
            {
                Drug(1, "Thuốc A", 7, Profile(7, 10, 3), group: "FRAC 4"),
                Drug(2, "Thuốc B", 14, Profile(10, 14, 2), group: "FRAC M1"),
                Supply(9, "Phân trùn quế", Profile(15, 40, null, noLimit: true)),
            },
            Today.AddDays(75),
            prefs: new SchedulePreferencesInput { BusyWeekdays = SchedulePreferencesInput.WeekdayBit(DayOfWeek.Sunday) },
            weather: Forecast(false, new DateTime(2026, 12, 15, 6, 0, 0)));

        var a = JsonSerializer.Serialize(CareScheduler.Plan(Build()));
        var b = JsonSerializer.Serialize(CareScheduler.Plan(Build()));
        Assert.Equal(a, b);
    }

    // Thêm: không vượt quá số bước còn được thêm
    [Fact]
    public void Capacity_TruncatesAndWarns()
    {
        var r = CareScheduler.Plan(new ScheduleRequest
        {
            Today = Today,
            StartDate = Today,
            HarvestDate = Today.AddDays(90),
            Products = new List<ScheduleProductInput> { Supply(9, "Phân trùn quế", Profile(15, 40, null, noLimit: true)) },
            MaxNewSteps = 3,
        });

        Assert.Equal(3, r.Steps.Count);
        Assert.True(HasWarning(r, ScheduleCodes.Truncated));
    }

    // Thêm: thuốc không được phép / thiếu PHI bị loại
    [Fact]
    public void NotAllowedOrUnknownPhi_AreExcluded()
    {
        var banned = new ScheduleProductInput(5, "Thuốc cấm", "Hóa học", 7, false, false, Profile(7, 10, 3), null, null);
        var noPhi = new ScheduleProductInput(6, "Thuốc thiếu PHI", "Sinh học", null, false, true, Profile(7, 10, 3), null, null);
        var r = CareScheduler.Plan(Request(new[] { banned, noPhi }, Today.AddDays(60)));

        Assert.Empty(r.Steps);
        Assert.Contains(r.Warnings, w => w.Code == ScheduleCodes.NotAllowed && w.ProductId == 5);
        Assert.Contains(r.Warnings, w => w.Code == ScheduleCodes.PhiUnknown && w.ProductId == 6);
    }

    // Lỗi 19: hỏi lúc 21 giờ thì buổi sáng sớm hôm nay đã qua, lần phun đầu là ngày mai
    [Fact]
    public void MorningSlotAlreadyPassed_StartsTomorrow()
    {
        var harvest = Today.AddDays(30);
        var req = Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 10, 3)) }, harvest);
        var late = new ScheduleRequest
        {
            Today = req.Today, StartDate = req.StartDate, NowHourVn = 21, HarvestDate = req.HarvestDate,
            Products = req.Products, Preferences = req.Preferences, ExistingSteps = req.ExistingSteps,
        };
        var sprays = Sprays(CareScheduler.Plan(late));
        Assert.Equal(Today.AddDays(1), sprays[0].Date);
        Assert.Equal(Today.AddDays(8), sprays[1].Date);
    }

    // Lỗi 19: 8 giờ sáng vẫn kịp buổi sáng sớm; 17 giờ vẫn kịp buổi chiều mát
    [Theory]
    [InlineData(8, "sáng sớm")]
    [InlineData(17, "chiều mát")]
    public void SlotNotPassedYet_StartsToday(int hour, string timeOfDay)
    {
        var req = Request(new[] { Drug(1, "Ridomil Gold", 7, Profile(7, 10, 3, timeOfDay: timeOfDay)) }, Today.AddDays(30));
        var withHour = new ScheduleRequest
        {
            Today = req.Today, StartDate = req.StartDate, NowHourVn = hour, HarvestDate = req.HarvestDate,
            Products = req.Products, Preferences = req.Preferences, ExistingSteps = req.ExistingSteps,
        };
        Assert.Equal(Today, Sprays(CareScheduler.Plan(withHour))[0].Date);
    }

    // Lỗi 19: đã đủ số lần dùng trong vụ thì không có bước nào nhưng phải có cảnh báo giải thích
    [Fact]
    public void LimitAlreadyReached_NoSteps_HasWarning()
    {
        var existing = new List<ExistingStepInput>
        {
            new(true, "SPRAY", Today.AddDays(-14), 2, "DONE"),
            new(true, "SPRAY", Today.AddDays(-7), 2, "DONE"),
            new(true, "SPRAY", Today.AddDays(1), 2, "TODO"),
        };
        var r = CareScheduler.Plan(Request(new[] { Drug(2, "Antracol 70WP", 7, Profile(7, 10, 3)) }, Today.AddDays(40), existing: existing));
        Assert.Empty(Sprays(r));
        Assert.Contains(r.Warnings, w => w.Code == ScheduleCodes.LimitReached && w.ProductId == 2 && w.Detail == "3");
    }
}
