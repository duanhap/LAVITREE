using Lavitree.Application.Scheduling;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Tests;

/// <summary>Kế hoạch mới Lavi soạn được xếp ngày theo quy tắc lịch và đúng thứ tự dọn lá → phun → kiểm tra → bón.</summary>
public class NewPlanArrangerTests
{
    // Thứ 5, 24/12/2026
    private static readonly DateOnly Today = new(2026, 12, 24);
    private const int Medicine = 1;

    private static ScheduleProductInput Product(bool rainResistant = true, int? phi = 7, int max = 3) => new(
        Medicine, "Thuốc thử", "Hóa học", phi, rainResistant, true,
        new UsageProfile { IntervalDays = new NumberRange { Min = 7, Max = 10 }, MaxApplicationsPerSeason = max }, null, null);

    private static DraftStep Step(int index, string type, int day, string title = "Việc", int? product = null) =>
        new() { Index = index, StepType = type, Title = title, Date = Today.AddDays(day), TimeOfDay = "SANG_SOM", ProductId = product };

    private static NewPlanRequest Request(
        ScheduleProductInput? product = null, SchedulePreferencesInput? prefs = null, int? harvest = 30,
        List<ExistingStepInput>? other = null, WeatherInput? weather = null) => new()
    {
        Today = Today, NowHourVn = 5, HarvestDate = harvest.HasValue ? Today.AddDays(harvest.Value) : null,
        Preferences = prefs ?? new(), OtherSteps = other ?? new(), Weather = weather,
        Products = new Dictionary<int, ScheduleProductInput> { [Medicine] = product ?? Product() },
    };

    private static WeatherInput RainOn(params int[] rainyDays) => new()
    {
        Slots = Enumerable.Range(0, 7 * 8).Select(i => Today.ToDateTime(TimeOnly.MinValue).AddHours(3 * i))
            .Select(t => new WeatherSlot(t, rainyDays.Contains(DateOnly.FromDateTime(t).DayNumber - Today.DayNumber) ? 90 : 0, 0)).ToList(),
    };

    private static int Day(NewPlanResult r, int index) => r.Steps.Single(s => s.Index == index).Date!.Value.DayNumber - Today.DayNumber;

    [Fact]
    public void Valid_plan_keeps_its_dates()
    {
        var r = CareScheduler.ArrangeNewPlan(Request(), new[]
        {
            Step(0, "CULTURAL", 1, "Tỉa lá bệnh"), Step(1, "SPRAY", 2, product: Medicine), Step(2, "RECHECK", 5),
            Step(3, "FERTILIZE", 8), Step(4, "HARVEST", 30),
        });

        Assert.Equal(new[] { 1, 2, 5, 8, 30 }, Enumerable.Range(0, 5).Select(i => Day(r, i)));
        Assert.All(r.Steps, s => Assert.Empty(s.Reasons));
    }

    [Fact]
    public void Wrong_order_becomes_prune_spray_recheck_fertilize()
    {
        var r = CareScheduler.ArrangeNewPlan(Request(), new[]
        {
            Step(0, "FERTILIZE", 1), Step(1, "RECHECK", 2), Step(2, "SPRAY", 2, product: Medicine), Step(3, "CULTURAL", 6, "Cắt bỏ lá bệnh"),
        });

        Assert.Equal(new[] { 3, 2, 1, 0 }, r.Steps.Select(s => s.Index));
        Assert.Equal(new[] { 2, 2, 5, 6 }, r.Steps.Select(s => s.Date!.Value.DayNumber - Today.DayNumber));
    }

    // Cắt thân lá sớm cả chục ngày là mất củ: không được kéo về ngày phun như việc tỉa lá bệnh
    [Theory]
    [InlineData("Cắt bỏ thân lá trước khi thu hoạch", 16)]
    [InlineData("Cat than la truoc khi dao cu", 16)]
    [InlineData("Cắt thân lá bệnh", 2)]
    public void Cutting_stems_before_harvest_is_not_pulled_to_the_spray_day(string title, int expected)
    {
        var r = CareScheduler.ArrangeNewPlan(Request(), new[] { Step(0, "SPRAY", 2, product: Medicine), Step(1, "CULTURAL", 16, title) });

        Assert.Equal(expected, Day(r, 1));
    }

    [Fact]
    public void Rain_moves_the_spray_and_the_recheck_follows()
    {
        var r = CareScheduler.ArrangeNewPlan(Request(Product(rainResistant: false), weather: RainOn(2, 3)), new[]
        {
            Step(0, "SPRAY", 2, product: Medicine), Step(1, "RECHECK", 5),
        });

        Assert.Equal(4, Day(r, 0));
        Assert.Equal(7, Day(r, 1));
        Assert.Contains(r.Steps[0].Reasons, x => x.StartsWith(ScheduleCodes.MovedRain));
    }

    [Fact]
    public void Rain_every_day_before_the_last_safe_day_is_said_openly()
    {
        var r = CareScheduler.ArrangeNewPlan(Request(Product(rainResistant: false), harvest: 11, weather: RainOn(0, 1, 2, 3)), new[] { Step(0, "SPRAY", 2, product: Medicine) });

        Assert.Equal(2, Day(r, 0));
        Assert.Equal(new[] { ScheduleCodes.RainLikely }, r.Steps[0].Reasons);
    }

    [Fact]
    public void Busy_days_and_sprays_of_other_plans_are_avoided_but_harvest_stays()
    {
        var prefs = new SchedulePreferencesInput { BusyDates = new[] { Today.AddDays(1), Today.AddDays(2), Today.AddDays(30) } };
        var other = new List<ExistingStepInput> { new(false, "SPRAY", Today.AddDays(3), 9, "TODO") };
        var r = CareScheduler.ArrangeNewPlan(Request(prefs: prefs, other: other), new[]
        {
            Step(0, "CULTURAL", 1, "Thoát nước"), Step(1, "SPRAY", 2, product: Medicine), Step(2, "HARVEST", 30),
        });

        Assert.Equal(new[] { 3, 4, 30 }, Enumerable.Range(0, 3).Select(i => Day(r, i)));
    }

    [Fact]
    public void Repeated_sprays_keep_the_label_interval_and_limit()
    {
        var r = CareScheduler.ArrangeNewPlan(Request(Product(max: 2), harvest: 60), new[]
        {
            Step(0, "SPRAY", 1, product: Medicine), Step(1, "SPRAY", 4, product: Medicine), Step(2, "SPRAY", 20, product: Medicine),
        });

        Assert.Equal(new[] { 1, 8 }, r.Steps.Select(s => s.Date!.Value.DayNumber - Today.DayNumber));
        Assert.Equal(2, Assert.Single(r.Dropped).Index);
    }

    [Theory]
    [InlineData(7, 20, 12)]    // quá trễ: lùi về ngày cuối còn an toàn
    [InlineData(null, 5, 5)]   // chưa rõ thời gian cách ly: để nguyên cho bước kiểm tra an toàn chặn
    public void Spray_never_moves_into_the_waiting_period(int? phi, int wanted, int expected)
    {
        var r = CareScheduler.ArrangeNewPlan(Request(Product(phi: phi), harvest: 20), new[] { Step(0, "SPRAY", wanted, product: Medicine) });

        Assert.Equal(expected, Day(r, 0));
    }

    [Fact]
    public void Every_random_plan_ends_up_within_the_rules()
    {
        var random = new Random(7);
        var types = new[] { "CULTURAL", "SPRAY", "RECHECK", "FERTILIZE", "NOTE" };
        for (var n = 0; n < 2000; n++)
        {
            var harvest = random.Next(15, 40);
            var prefs = new SchedulePreferencesInput { BusyWeekdays = random.Next(0, 64), BusyDates = new[] { Today.AddDays(random.Next(0, 12)) } };
            var request = Request(prefs: prefs, harvest: harvest);
            var draft = Enumerable.Range(0, 7).Select(i =>
            {
                var type = types[random.Next(types.Length)];
                return Step(i, type, random.Next(0, 13), type == "CULTURAL" ? "Tỉa lá bệnh" : "Việc", type == "SPRAY" ? Medicine : null);
            }).ToList();

            var r = CareScheduler.ArrangeNewPlan(request, draft);

            Assert.Equal(7, r.Steps.Count + r.Dropped.Count);
            Assert.All(r.Steps, s =>
            {
                Assert.InRange(s.Date!.Value, Today, Today.AddDays(harvest - 1));
                Assert.DoesNotContain(s.Date.Value, prefs.BusyDates);
                Assert.Equal(0, prefs.BusyWeekdays & SchedulePreferencesInput.WeekdayBit(s.Date.Value.DayOfWeek));
            });
            var sprays = r.Steps.Where(s => s.StepType == "SPRAY").Select(s => s.Date!.Value.DayNumber).ToList();
            Assert.All(sprays.Zip(sprays.Skip(1)), p => Assert.True(p.Second - p.First >= 7));
            Assert.All(sprays, d => Assert.True(d <= Today.DayNumber + harvest - 8));
            // Bận gần hết tuần, sát ngày hái thì có thể không còn ngày nào sau lần phun
            var freeAfter = sprays.Count > 0 && Enumerable.Range(sprays[0] + 1, Today.DayNumber + harvest - 1 - sprays[0]).Select(DateOnly.FromDayNumber)
                .Any(d => !prefs.BusyDates.Contains(d) && (prefs.BusyWeekdays & SchedulePreferencesInput.WeekdayBit(d.DayOfWeek)) == 0);
            if (!freeAfter) continue;
            Assert.All(r.Steps.Where(s => s.StepType == "FERTILIZE"), s => Assert.True(s.Date!.Value.DayNumber > sprays[0]));
            if (r.Steps.Any(s => s.StepType == "CULTURAL")) Assert.Contains(r.Steps, s => s.StepType == "CULTURAL" && s.Date!.Value.DayNumber <= sprays[0]);
        }
    }
}
