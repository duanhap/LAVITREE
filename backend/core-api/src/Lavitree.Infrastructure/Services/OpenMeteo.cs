using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using Lavitree.Application.DTOs;

namespace Lavitree.Infrastructure.Services;

/// <summary>
/// TASK-69: đọc dữ liệu Open-Meteo (https://open-meteo.com/, giấy phép CC BY 4.0, gói miễn phí chỉ cho mục đích
/// phi thương mại). Hàm thuần: không gọi HTTP, để kiểm thử bằng JSON mẫu.
/// </summary>
public static class OpenMeteo
{
    public const string ProviderName = "openmeteo";
    public const int ForecastDays = 7;

    /// <summary>Một giờ dự báo, <c>LocalTime</c> là giờ Việt Nam (đã gọi API với timezone=Asia/Ho_Chi_Minh).</summary>
    public sealed record Hour(DateTime LocalTime, int RainProbabilityPercent, double RainMm, double? TemperatureC, int? HumidityPercent);

    public static string ForecastUrl(double latitude, double longitude) =>
        "https://api.open-meteo.com/v1/forecast"
        + $"?latitude={latitude.ToString("0.####", CultureInfo.InvariantCulture)}"
        + $"&longitude={longitude.ToString("0.####", CultureInfo.InvariantCulture)}"
        + "&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation"
        + $"&timezone=Asia%2FHo_Chi_Minh&forecast_days={ForecastDays}";

    public static string GeocodeUrl(string name) =>
        $"https://geocoding-api.open-meteo.com/v1/search?name={Uri.EscapeDataString(name)}&count=1&language=vi&countryCode=VN&format=json";

    /// <summary>Tọa độ của kết quả đầu tiên; không tìm thấy thì null.</summary>
    public static (double Latitude, double Longitude)? ParseGeocode(JsonElement root)
    {
        if (!root.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array) return null;
        foreach (var r in results.EnumerateArray())
        {
            if (r.TryGetProperty("latitude", out var lat) && r.TryGetProperty("longitude", out var lon)
                && lat.ValueKind == JsonValueKind.Number && lon.ValueKind == JsonValueKind.Number)
            {
                return (lat.GetDouble(), lon.GetDouble());
            }
        }
        return null;
    }

    /// <summary>Đọc mảng hourly. Giờ thiếu xác suất mưa coi là 0 %, thiếu lượng mưa coi là 0 mm.</summary>
    public static List<Hour> ParseHourly(JsonElement root)
    {
        var hourly = root.GetProperty("hourly");
        var times = hourly.GetProperty("time");
        var prob = Optional(hourly, "precipitation_probability");
        var mm = Optional(hourly, "precipitation");
        var temp = Optional(hourly, "temperature_2m");
        var hum = Optional(hourly, "relative_humidity_2m");

        var result = new List<Hour>();
        var i = 0;
        foreach (var t in times.EnumerateArray())
        {
            if (DateTime.TryParse(t.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var local))
            {
                result.Add(new Hour(
                    DateTime.SpecifyKind(local, DateTimeKind.Unspecified),
                    Math.Clamp((int)Math.Round(At(prob, i) ?? 0), 0, 100),
                    Math.Max(0, At(mm, i) ?? 0),
                    At(temp, i),
                    At(hum, i) is { } h ? (int)Math.Round(h) : null));
            }
            i++;
        }
        if (result.Count == 0) throw new InvalidOperationException("Open-Meteo returned an empty hourly forecast.");
        return result;
    }

    /// <summary>
    /// Gộp giờ thành khung 3 giờ (0h, 3h, 6h...) như OpenWeather: xác suất lấy cao nhất, lượng mưa cộng dồn.
    /// Bỏ khung đã kết thúc trước <paramref name="nowLocal"/>.
    /// </summary>
    public static List<WeatherSlotDto> ToSlots(IEnumerable<Hour> hours, DateTime nowLocal)
    {
        return hours
            .GroupBy(h => h.LocalTime.Date.AddHours(h.LocalTime.Hour / 3 * 3))
            .Where(g => g.Key.AddHours(3) > nowLocal)
            .OrderBy(g => g.Key)
            .Select(g => new WeatherSlotDto
            {
                LocalStart = DateTime.SpecifyKind(g.Key, DateTimeKind.Unspecified),
                RainProbabilityPercent = g.Max(h => h.RainProbabilityPercent),
                RainMm = Math.Round(g.Sum(h => h.RainMm), 1),
            })
            .ToList();
    }

    /// <summary>Tóm tắt <paramref name="forecastHours"/> giờ tới kể từ giờ hiện tại (cho /api/v1/weather).</summary>
    public static (double TemperatureC, int HumidityPercent, int RainProbabilityPercent, double RainMm) Summarize(
        IEnumerable<Hour> hours, DateTime nowLocal, int forecastHours)
    {
        var from = nowLocal.Date.AddHours(nowLocal.Hour);
        var window = hours.Where(h => h.LocalTime >= from).OrderBy(h => h.LocalTime).Take(Math.Max(1, forecastHours)).ToList();
        if (window.Count == 0) throw new InvalidOperationException("Open-Meteo forecast does not cover the requested hours.");
        var temps = window.Where(h => h.TemperatureC.HasValue).Select(h => h.TemperatureC!.Value).ToList();
        return (
            temps.Count > 0 ? Math.Round(temps.Average(), 1) : 0,
            window.Max(h => h.HumidityPercent ?? 0),
            window.Max(h => h.RainProbabilityPercent),
            Math.Round(window.Sum(h => h.RainMm), 1));
    }

    private static JsonElement? Optional(JsonElement hourly, string name) =>
        hourly.TryGetProperty(name, out var e) && e.ValueKind == JsonValueKind.Array ? e : null;

    private static double? At(JsonElement? array, int index)
    {
        if (array is not { } a || index >= a.GetArrayLength()) return null;
        var v = a[index];
        return v.ValueKind == JsonValueKind.Number ? v.GetDouble() : null;
    }
}
