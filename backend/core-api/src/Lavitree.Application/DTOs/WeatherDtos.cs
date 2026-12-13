using System;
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
