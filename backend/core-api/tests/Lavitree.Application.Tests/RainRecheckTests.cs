using Lavitree.Application.Scheduling;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Tests;

/// <summary>
/// TASK-69: kiểm tra lại mưa cho bước phun đã có. "Hôm nay" = Thứ 2, 14/12/2026; dự báo tới hết 18/12.
/// Bước phun buổi sáng (6 giờ, tránh mưa 6 giờ: khung 6–12 giờ).
/// </summary>
public class RainRecheckTests
{
    private static readonly DateOnly Today = new(2026, 12, 14);
    private static readonly Guid StepId = Guid.Parse("11111111-2222-3333-4444-555555555555");

    private static UsageProfile Profile(decimal min = 7, decimal max = 10) => new()
    {
        IntervalDays = new NumberRange { Min = min, Max = max },
        MaxApplicationsPerSeason = 3,
        TimeOfDay = new List<string> { "sáng sớm" },
    };

    private static ScheduleProductInput Drug(int phi = 7, bool rainResistant = false, UsageProfile? profile = null)
        => new(1, "Ridomil Gold", "Hóa học", phi, rainResistant, true, profile ?? Profile(), null, "50 g / bình 16 lít");

    /// <summary>Dự báo khô ráo, trừ buổi sáng (6–12 giờ) của các ngày được chỉ định.</summary>
    private static WeatherInput Forecast(bool simulated, params int[] rainyMorningDays)
    {
        var slots = new List<WeatherSlot>();
        for (var t = new DateTime(2026, 12, 14, 0, 0, 0); t < new DateTime(2026, 12, 19, 0, 0, 0); t = t.AddHours(3))
        {
            var rainy = rainyMorningDays.Contains(t.Day) && t.Hour is 6 or 9;
            slots.Add(new WeatherSlot(t, rainy ? 80 : 10, rainy ? 5.0 : 0.0));
        }
        return new WeatherInput { Slots = slots, IsSimulated = simulated };
    }

    private static RainRecheckRequest Request(
        DateOnly stepDate,
        WeatherInput weather,
        ScheduleProductInput? product = null,
        DateOnly? harvest = null,
        int? nowHour = null,
        SchedulePreferencesInput? prefs = null,
        List<ExistingStepInput>? others = null) => new()
    {
        Today = Today,
        NowHourVn = nowHour,
        HarvestDate = harvest,
        Product = product ?? Drug(),
        StepDate = stepDate,
        TimeOfDay = ScheduleTimeOfDay.SangSom,
        Preferences = prefs ?? new SchedulePreferencesInput(),
        OtherSteps = others ?? new List<ExistingStepInput>(),
        Weather = weather,
    };

    [Fact]
    public void Rainy_MovesToNearestDryDay_PreferringLater()
    {
        // 15/12 mưa sáng; 16/12 và 14/12 đều cách 1 ngày và khô: chọn ngày sau
        var r = CareScheduler.RecheckRain(Request(new DateOnly(2026, 12, 15), Forecast(false, 15)));
        Assert.Equal(RainRecheckOutcome.Move, r.Outcome);
        Assert.Equal(new DateOnly(2026, 12, 16), r.NewDate);
    }

    [Fact]
    public void Dry_NoProposal()
    {
        var r = CareScheduler.RecheckRain(Request(new DateOnly(2026, 12, 15), Forecast(false, 17)));
        Assert.Equal(RainRecheckOutcome.Dry, r.Outcome);
        Assert.Null(r.NewDate);
    }

    [Fact]
    public void RainEveryDayInForecast_NoSafeDate()
    {
        // Ngoài phạm vi dự báo (từ 19/12) không đoán là khô
        var r = CareScheduler.RecheckRain(Request(new DateOnly(2026, 12, 15), Forecast(false, 14, 15, 16, 17, 18)));
        Assert.Equal(RainRecheckOutcome.NoSafeDate, r.Outcome);
    }

    [Fact]
    public void SimulatedWeather_IsSkipped()
    {
        var r = CareScheduler.RecheckRain(Request(new DateOnly(2026, 12, 15), Forecast(true, 15)));
        Assert.Equal(RainRecheckOutcome.Simulated, r.Outcome);
    }

    [Fact]
    public void RainResistantProduct_NotNeeded()
    {
        var r = CareScheduler.RecheckRain(Request(new DateOnly(2026, 12, 15), Forecast(false, 15), Drug(rainResistant: true)));
        Assert.Equal(RainRecheckOutcome.NotNeeded, r.Outcome);
    }

    [Fact]
    public void PhiBoundary_LastSafeDayIsAllowed_LaterIsNot()
    {
        var step = new DateOnly(2026, 12, 15);
        // loi-code/02: giống Lavi, từ ngày phun tới ngày hái phải còn HƠN 7 ngày.
        // Thu hoạch 24/12, PHI 7: phun 16/12 còn 8 ngày, được
        var atBoundary = CareScheduler.RecheckRain(Request(step, Forecast(false, 15), harvest: new DateOnly(2026, 12, 24)));
        Assert.Equal(new DateOnly(2026, 12, 16), atBoundary.NewDate);

        // Thu hoạch 23/12: phun 16/12 còn đúng 7 ngày, bằng PHI là bị chặn. Chỉ còn 14/12 khi buổi sáng chưa qua
        var earlier = CareScheduler.RecheckRain(Request(step, Forecast(false, 15), harvest: new DateOnly(2026, 12, 23), nowHour: 7));
        Assert.Equal(new DateOnly(2026, 12, 14), earlier.NewDate);

        // 10 giờ sáng hôm nay: buổi sáng 14/12 đã qua, không còn ngày nào an toàn
        var none = CareScheduler.RecheckRain(Request(step, Forecast(false, 15), harvest: new DateOnly(2026, 12, 23), nowHour: 10));
        Assert.Equal(RainRecheckOutcome.NoSafeDate, none.Outcome);
        Assert.Null(none.NewDate);
    }

    [Fact]
    public void PhiUnknown_WithHarvestDate_NoSafeDate()
    {
        var product = new ScheduleProductInput(1, "X", "Hóa học", null, false, true, Profile(), null, null);
        var r = CareScheduler.RecheckRain(Request(new DateOnly(2026, 12, 15), Forecast(false, 15), product, harvest: new DateOnly(2027, 1, 30)));
        Assert.Equal(RainRecheckOutcome.NoSafeDate, r.Outcome);
    }

    [Fact]
    public void KeepsMinimumIntervalWithPreviousAndNextSpray()
    {
        // Lần trước 09/12, lần sau 24/12, khoảng cách tối thiểu 7 ngày: chỉ được 16/12 hoặc 17/12
        var others = new List<ExistingStepInput>
        {
            new(true, "SPRAY", new DateOnly(2026, 12, 9), 1, "DONE"),
            new(true, "SPRAY", new DateOnly(2026, 12, 24), 1, "TODO"),
        };
        var r = CareScheduler.RecheckRain(Request(new DateOnly(2026, 12, 16), Forecast(false, 16), others: others));
        Assert.Equal(new DateOnly(2026, 12, 17), r.NewDate);

        var blocked = CareScheduler.RecheckRain(Request(new DateOnly(2026, 12, 16), Forecast(false, 16, 17), others: others));
        Assert.Equal(RainRecheckOutcome.NoSafeDate, blocked.Outcome);
    }

    [Fact]
    public void SkipsBusyDayAndFullSprayDay()
    {
        // 16/12 là ngày bận, 14/12 đã đủ 1 lần phun (kế hoạch khác): còn 17/12
        var prefs = new SchedulePreferencesInput { BusyDates = new[] { new DateOnly(2026, 12, 16) }, MaxSpraysPerDay = 1 };
        var others = new List<ExistingStepInput> { new(false, "SPRAY", new DateOnly(2026, 12, 14), 9, "TODO") };
        var r = CareScheduler.RecheckRain(Request(new DateOnly(2026, 12, 15), Forecast(false, 15), prefs: prefs, others: others));
        Assert.Equal(new DateOnly(2026, 12, 17), r.NewDate);
    }

    // ---------------- Chống trùng thẻ đề xuất ----------------

    private static RainRecheckResult Move(int day) => new(RainRecheckOutcome.Move, ScheduleTimeOfDay.SangSom, new DateOnly(2026, 12, day));
    private static readonly DateOnly From = new(2026, 12, 15);
    private static readonly string Key16 = RainRecheckDedupe.Key(StepId, From, new DateOnly(2026, 12, 16));

    [Fact]
    public void Dedupe_FirstRunCreates_SecondRunKeeps()
    {
        var first = RainRecheckDedupe.Decide(StepId, From, Move(16), Array.Empty<string>(), Array.Empty<string>());
        Assert.Equal(Key16, first.CreateKey);

        var second = RainRecheckDedupe.Decide(StepId, From, Move(16), new[] { Key16 }, Array.Empty<string>());
        Assert.Null(second.CreateKey);
        Assert.Equal(Key16, second.KeepKey);
        Assert.Empty(second.ObsoleteKeys);
    }

    [Fact]
    public void Dedupe_DismissedProposalIsNotRepeated()
    {
        var d = RainRecheckDedupe.Decide(StepId, From, Move(16), Array.Empty<string>(), new[] { Key16 });
        Assert.Null(d.CreateKey);
    }

    [Fact]
    public void Dedupe_NewTargetReplacesOldProposal()
    {
        var d = RainRecheckDedupe.Decide(StepId, From, Move(17), new[] { Key16 }, Array.Empty<string>());
        Assert.Equal(RainRecheckDedupe.Key(StepId, From, new DateOnly(2026, 12, 17)), d.CreateKey);
        Assert.Equal(new[] { Key16 }, d.ObsoleteKeys);
        Assert.Equal(RainRecheckDedupe.ReasonChanged, d.ObsoleteReason);
    }

    [Fact]
    public void Dedupe_DryAgainExpiresPending_UnknownLeavesIt()
    {
        var dry = RainRecheckDedupe.Decide(StepId, From, new(RainRecheckOutcome.Dry, ScheduleTimeOfDay.SangSom), new[] { Key16 }, Array.Empty<string>());
        Assert.Equal(new[] { Key16 }, dry.ObsoleteKeys);
        Assert.Equal(RainRecheckDedupe.ReasonDry, dry.ObsoleteReason);

        var unknown = RainRecheckDedupe.Decide(StepId, From, new(RainRecheckOutcome.Unknown, ScheduleTimeOfDay.SangSom), new[] { Key16 }, Array.Empty<string>());
        Assert.Empty(unknown.ObsoleteKeys);
        Assert.Null(unknown.CreateKey);
    }

    [Fact]
    public void Dedupe_KeyRoundTrip()
    {
        Assert.True(RainRecheckDedupe.TryParse(Key16, out var id, out var from, out var to));
        Assert.Equal(StepId, id);
        Assert.Equal(From, from);
        Assert.Equal(new DateOnly(2026, 12, 16), to);
        Assert.True(Key16.Length <= 150);
        Assert.False(RainRecheckDedupe.TryParse("trace-abc", out _, out _, out _));
    }

    [Fact]
    public void BackgroundService_RunsAtSixInTheMorningVietnamTime()
    {
        // 05:00 giờ Việt Nam -> chạy lúc 06:00 cùng ngày (23:00 UTC hôm trước)
        Assert.Equal(new DateTime(2026, 12, 13, 23, 0, 0, DateTimeKind.Utc),
            Lavitree.Api.Services.RainRecheckService.NextRunUtc(new DateTime(2026, 12, 13, 22, 0, 0, DateTimeKind.Utc)));
        // 06:30 giờ Việt Nam -> sáng hôm sau
        Assert.Equal(new DateTime(2026, 12, 14, 23, 0, 0, DateTimeKind.Utc),
            Lavitree.Api.Services.RainRecheckService.NextRunUtc(new DateTime(2026, 12, 13, 23, 30, 0, DateTimeKind.Utc)));
    }
}
