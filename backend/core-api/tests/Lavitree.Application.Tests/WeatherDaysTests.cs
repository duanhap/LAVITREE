using Lavitree.Application.DTOs;

namespace Lavitree.Application.Tests;

/// <summary>UAT 20/12 lỗi 7: hỏi "mấy ngày tới có mưa không" phải có mưa từng ngày.</summary>
public class WeatherDaysTests
{
    private static WeatherSlotDto Slot(int day, int hour, int prob, double mm) => new()
    {
        LocalStart = new DateTime(2026, 12, day, hour, 0, 0),
        RainProbabilityPercent = prob,
        RainMm = mm,
    };

    [Fact]
    public void Gop_khung_3_gio_thanh_tung_ngay_lay_xac_suat_cao_nhat_va_tong_luong_mua()
    {
        var slots = new[]
        {
            Slot(20, 21, 90, 5), // hôm qua, bỏ
            Slot(21, 6, 10, 0), Slot(21, 15, 60, 1.25), Slot(21, 18, 40, 0.5),
            Slot(22, 9, 0, 0),
            Slot(23, 12, 80, 3),
        };

        var days = WeatherDayDto.FromSlots(slots, new DateTime(2026, 12, 21, 8, 0, 0));

        Assert.Equal(new[] { "2026-12-21", "2026-12-22", "2026-12-23" }, days.Select(d => d.Date));
        Assert.Equal(60, days[0].RainProbabilityPercent);
        Assert.Equal(1.8, days[0].RainMm);
        Assert.Equal(0, days[1].RainProbabilityPercent);
        Assert.Equal(80, days[2].RainProbabilityPercent);
    }

    [Fact]
    public void Chi_lay_toi_da_so_ngay_yeu_cau()
    {
        var slots = Enumerable.Range(21, 7).Select(d => Slot(d, 12, 50, 1));

        Assert.Equal(5, WeatherDayDto.FromSlots(slots, new DateTime(2026, 12, 21)).Count);
    }

    [Fact]
    public void Ban_sao_kem_ngay_khong_sua_doi_tuong_trong_cache()
    {
        var cached = new WeatherForecastDto { Location = "Đà Lạt" };

        var withDays = cached.WithDays(new() { new WeatherDayDto { Date = "2026-12-21" } });

        Assert.Empty(cached.Days);
        Assert.Single(withDays.Days);
        Assert.Equal("Đà Lạt", withDays.Location);
    }
}
