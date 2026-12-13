using System;
using System.Collections.Generic;
using System.Linq;
using Lavitree.Application.DTOs;

namespace Lavitree.Application.Scheduling;

/// <summary>
/// Gộp dự báo khung 3 giờ thành buổi sáng / buổi chiều từng ngày cho lịch tuần (hàm thuần).
/// Một khung [bắt đầu, bắt đầu + 3 giờ) thuộc buổi nếu giao với buổi đó. Khả năng mưa lấy cao nhất, lượng mưa cộng dồn.
/// </summary>
public static class PartOfDayWeather
{
    public const int MorningStartHour = 5;
    public const int MorningEndHour = 11;
    public const int AfternoonStartHour = 13;
    public const int AfternoonEndHour = 19;
    private const int SlotHours = 3;

    public static List<DayWeatherDto> Summarize(IEnumerable<WeatherSlot> slots)
    {
        var days = new SortedDictionary<DateOnly, DayWeatherDto>();
        foreach (var slot in slots ?? Enumerable.Empty<WeatherSlot>())
        {
            var start = slot.LocalStart;
            var end = start.AddHours(SlotHours);
            // Khung qua nửa đêm có thể chạm hai ngày: xét cả ngày bắt đầu và ngày kết thúc
            foreach (var day in new[] { DateOnly.FromDateTime(start), DateOnly.FromDateTime(end.AddTicks(-1)) }.Distinct())
            {
                var dayStart = day.ToDateTime(TimeOnly.MinValue);
                if (Overlaps(start, end, dayStart.AddHours(MorningStartHour), dayStart.AddHours(MorningEndHour)))
                    Merge(Get(days, day), slot, morning: true);
                if (Overlaps(start, end, dayStart.AddHours(AfternoonStartHour), dayStart.AddHours(AfternoonEndHour)))
                    Merge(Get(days, day), slot, morning: false);
            }
        }
        return days.Values.Where(d => d.Morning != null || d.Afternoon != null).ToList();
    }

    private static bool Overlaps(DateTime aStart, DateTime aEnd, DateTime bStart, DateTime bEnd) =>
        aStart < bEnd && bStart < aEnd;

    private static DayWeatherDto Get(SortedDictionary<DateOnly, DayWeatherDto> days, DateOnly day)
    {
        if (!days.TryGetValue(day, out var dto))
        {
            dto = new DayWeatherDto { Date = day };
            days[day] = dto;
        }
        return dto;
    }

    private static void Merge(DayWeatherDto day, WeatherSlot slot, bool morning)
    {
        var part = morning ? day.Morning : day.Afternoon;
        if (part == null)
        {
            part = new PartOfDayWeatherDto();
            if (morning) day.Morning = part; else day.Afternoon = part;
        }
        part.RainProbabilityPercent = Math.Max(part.RainProbabilityPercent, Math.Clamp(slot.RainProbabilityPercent, 0, 100));
        part.RainMm = Math.Round(part.RainMm + Math.Max(0, slot.RainMm), 1);
    }
}
