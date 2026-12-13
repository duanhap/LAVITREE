using Lavitree.Application.Scheduling;

namespace Lavitree.Application.Tests;

/// <summary>Gộp dự báo khung 3 giờ (giờ Việt Nam: 01, 04, 07, 10, 13, 16, 19, 22) thành buổi sáng / chiều cho lịch tuần.</summary>
public class PartOfDayWeatherTests
{
    private static WeatherSlot S(int day, int hour, int pop, double mm) => new(new DateTime(2026, 12, day, hour, 0, 0), pop, mm);

    [Fact]
    public void Morning_TakesMaxRainChance_AndSumsMm_FromSlotsTouching5To11()
    {
        var days = PartOfDayWeather.Summarize(new[]
        {
            S(14, 1, 90, 5.0),  // 01–04: ngoài buổi sáng
            S(14, 4, 20, 0.5),  // 04–07: chạm 05–11
            S(14, 7, 70, 2.0),
            S(14, 10, 40, 1.0), // 10–13: chạm 05–11
        });
        var d = Assert.Single(days);
        Assert.Equal(new DateOnly(2026, 12, 14), d.Date);
        Assert.NotNull(d.Morning);
        Assert.Equal(70, d.Morning!.RainProbabilityPercent);
        Assert.Equal(3.5, d.Morning.RainMm);
        Assert.Null(d.Afternoon);
    }

    [Fact]
    public void Afternoon_UsesSlots13And16_Not10Or19()
    {
        var days = PartOfDayWeather.Summarize(new[]
        {
            S(14, 10, 90, 9.0),
            S(14, 13, 30, 0.2),
            S(14, 16, 55, 1.3),
            S(14, 19, 95, 8.0),
        });
        var d = Assert.Single(days);
        Assert.Equal(55, d.Afternoon!.RainProbabilityPercent);
        Assert.Equal(1.5, d.Afternoon.RainMm);
        Assert.Equal(90, d.Morning!.RainProbabilityPercent); // 10–13 thuộc buổi sáng
    }

    [Fact]
    public void SeparateDays_SortedByDate_NightOnlyDaysDropped()
    {
        var days = PartOfDayWeather.Summarize(new[]
        {
            S(15, 13, 10, 0),
            S(14, 7, 0, 0),
            S(16, 22, 80, 3.0), // chỉ có khung đêm: không có buổi nào
        });
        Assert.Equal(new[] { new DateOnly(2026, 12, 14), new DateOnly(2026, 12, 15) }, days.Select(x => x.Date));
        Assert.Null(days[0].Afternoon);
        Assert.Null(days[1].Morning);
    }

    [Fact]
    public void EmptyInput_GivesNoDays()
    {
        Assert.Empty(PartOfDayWeather.Summarize(Array.Empty<WeatherSlot>()));
    }
}
