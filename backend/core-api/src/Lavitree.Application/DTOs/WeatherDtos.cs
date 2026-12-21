using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Serialization;

namespace Lavitree.Application.DTOs;

/// <summary>
/// DTO thời tiết cục bộ và đánh giá rủi ro rửa trôi thuốc BVTV (SSOT: api-contracts.md Mục 3.9)
/// </summary>
public class WeatherForecastDto
{
    [JsonPropertyName("location")]
    public string Location { get; set; } = string.Empty;

    [JsonPropertyName("temperature_c")]
    public double TemperatureC { get; set; }

    [JsonPropertyName("humidity_percent")]
    public int HumidityPercent { get; set; }

    [JsonPropertyName("rainfall_probability_percent")]
    public int RainfallProbabilityPercent { get; set; }

    [JsonPropertyName("rainfall_mm")]
    public double RainfallMm { get; set; }

    [JsonPropertyName("is_rain")]
    public bool IsRain { get; set; }

    [JsonPropertyName("risk_level")]
    public string RiskLevel { get; set; } = "LOW";

    [JsonPropertyName("recommendation")]
    public string Recommendation { get; set; } = string.Empty;

    [JsonPropertyName("forecast_hours")]
    public int ForecastHours { get; set; } = 12;

    [JsonPropertyName("is_simulated")]
    public bool IsSimulated { get; set; } = false;

    /// <summary>TASK-69: nguồn dữ liệu (openweather | openmeteo | simulated). Open-Meteo phải ghi nguồn khi hiển thị.</summary>
    [JsonPropertyName("provider")]
    public string Provider { get; set; } = "openweather";

    [JsonPropertyName("cached_at")]
    public DateTime CachedAt { get; set; } = DateTime.UtcNow;

    /// <summary>UAT 20/12 lỗi 7: mưa từng ngày tới (tối đa 5 ngày) để trả lời "mấy ngày tới có mưa không".</summary>
    [JsonPropertyName("days")]
    public List<WeatherDayDto> Days { get; set; } = new();

    /// <summary>Bản sao kèm mưa từng ngày; không sửa đối tượng đang nằm trong cache.</summary>
    public WeatherForecastDto WithDays(List<WeatherDayDto> days)
    {
        var copy = (WeatherForecastDto)MemberwiseClone();
        copy.Days = days;
        return copy;
    }
}

/// <summary>Mưa của một ngày (giờ Việt Nam): xác suất cao nhất trong ngày và tổng lượng mưa.</summary>
public class WeatherDayDto
{
    [JsonPropertyName("date")]
    public string Date { get; set; } = string.Empty;

    [JsonPropertyName("rain_probability_percent")]
    public int RainProbabilityPercent { get; set; }

    [JsonPropertyName("rain_mm")]
    public double RainMm { get; set; }

    /// <summary>Gộp khung 3 giờ thành từng ngày, bỏ ngày đã qua, lấy tối đa <paramref name="maxDays"/> ngày.</summary>
    public static List<WeatherDayDto> FromSlots(IEnumerable<WeatherSlotDto> slots, DateTime todayVn, int maxDays = 5)
    {
        return slots
            .Where(s => s.LocalStart.Date >= todayVn.Date)
            .GroupBy(s => s.LocalStart.Date)
            .OrderBy(g => g.Key)
            .Take(maxDays)
            .Select(g => new WeatherDayDto
            {
                Date = g.Key.ToString("yyyy-MM-dd"),
                RainProbabilityPercent = g.Max(s => s.RainProbabilityPercent),
                RainMm = Math.Round(g.Sum(s => s.RainMm), 1),
            })
            .ToList();
    }
}

/// <summary>TASK-49: một khung dự báo 3 giờ. <c>LocalStart</c> là giờ Việt Nam (UTC+7).</summary>
public class WeatherSlotDto
{
    [JsonPropertyName("local_start")]
    public DateTime LocalStart { get; set; }

    [JsonPropertyName("rain_probability_percent")]
    public int RainProbabilityPercent { get; set; }

    [JsonPropertyName("rain_mm")]
    public double RainMm { get; set; }
}

/// <summary>TASK-49: dự báo theo khung 3 giờ cho bộ lập lịch kế hoạch chăm vườn.</summary>
public class WeatherSlotsDto
{
    [JsonPropertyName("location")]
    public string Location { get; set; } = string.Empty;

    [JsonPropertyName("is_simulated")]
    public bool IsSimulated { get; set; }

    /// <summary>TASK-69: openweather | openmeteo | simulated.</summary>
    [JsonPropertyName("provider")]
    public string Provider { get; set; } = "openweather";

    [JsonPropertyName("slots")]
    public System.Collections.Generic.List<WeatherSlotDto> Slots { get; set; } = new();
}
