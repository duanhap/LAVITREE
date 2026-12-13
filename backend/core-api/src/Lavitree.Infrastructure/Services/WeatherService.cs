using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;

namespace Lavitree.Infrastructure.Services;

/// <summary>
/// WeatherService: Tra cứu thời tiết cục bộ và đánh giá rủi ro rửa trôi thuốc BVTV (SSOT: api-contracts.md Mục 3.9).
/// Áp dụng IMemoryCache TTL = 1 giờ (3600s) theo location và forecastHours để tránh lãng phí quota và giảm độ trễ (< 20ms cache hit).
/// </summary>
public class WeatherService : IWeatherService
{
    private readonly HttpClient _httpClient;
    private readonly IMemoryCache _cache;
    private readonly ILogger<WeatherService> _logger;

    public WeatherService(
        HttpClient httpClient,
        IMemoryCache cache,
        ILogger<WeatherService> logger)
    {
        _httpClient = httpClient;
        _cache = cache;
        _logger = logger;
    }

    public async Task<WeatherForecastDto> GetWeatherForecastAsync(string location, int forecastHours = 12, CancellationToken cancellationToken = default)
    {
        if (forecastHours <= 0) forecastHours = 12;
        var displayLocation = string.IsNullOrWhiteSpace(location) ? "Hà Nam" : location.Trim();
        var cacheKey = $"weather_{Regex.Replace(displayLocation.ToLowerInvariant(), @"\s+", "_")}_{forecastHours}";

        if (_cache.TryGetValue<WeatherForecastDto>(cacheKey, out var cachedResult) && cachedResult != null)
        {
            _logger.LogInformation("Weather cache hit for location '{Location}' (Forecast: {Hours}h).", displayLocation, forecastHours);
            return cachedResult;
        }

        // Đọc các biến môi trường tương thích
        var apiKey = Environment.GetEnvironmentVariable("OPENWEATHER_API_KEY")
            ?? Environment.GetEnvironmentVariable("OPENWEATHERMAP_API_KEY")
            ?? Environment.GetEnvironmentVariable("WEATHER_API_KEY");

        if (string.IsNullOrWhiteSpace(apiKey) || apiKey.StartsWith("YOUR_", StringComparison.OrdinalIgnoreCase))
        {
            _logger.LogWarning("OPENWEATHER_API_KEY is not configured.");
            return SimulateOrThrow(displayLocation, forecastHours, cacheKey);
        }

        try
        {
            var forecast = await FetchFromOpenWeatherMapAsync(displayLocation, forecastHours, apiKey, cancellationToken);
            // Chỉ cache 1 giờ khi kết quả từ API thời tiết thật thành công
            _cache.Set(cacheKey, forecast, CacheOptions(TimeSpan.FromHours(1)));
            _logger.LogInformation("Cached live weather forecast for '{Location}' ({Hours}h) with TTL 1 hour.", displayLocation, forecastHours);
            return forecast;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // Client tự huỷ request. HttpClient hết giờ chờ thì không vào đây mà xử lý như lỗi API.
            throw;
        }
        catch (Exception ex)
        {
            // BUG-36: khóa OpenWeather nằm trong URL (?appid=...). Không ghi cả đối tượng exception
            // (thông báo / InnerException có thể chứa URL); chỉ ghi loại lỗi và thông báo đã che khóa.
            _logger.LogWarning("OpenWeatherMap API error for '{Location}': {ErrorType}: {Error}",
                displayLocation, ex.GetType().Name, RedactApiKey(ex.Message, apiKey));
            return SimulateOrThrow(displayLocation, forecastHours, cacheKey);
        }
    }

    /// <summary>
    /// TASK-49: dự báo từng khung 3 giờ (5 ngày) cho bộ lập lịch. Dùng lại đúng API 5-day/3-hour đang gọi,
    /// cache 1 giờ theo địa điểm. Giả lập chỉ khi môi trường cho phép, và luôn gắn IsSimulated = true.
    /// </summary>
    public async Task<WeatherSlotsDto> GetForecastSlotsAsync(string location, CancellationToken cancellationToken = default)
    {
        var displayLocation = string.IsNullOrWhiteSpace(location) ? "Hà Nam" : location.Trim();
        var cacheKey = $"weather_slots_{Regex.Replace(displayLocation.ToLowerInvariant(), @"\s+", "_")}";
        if (_cache.TryGetValue<WeatherSlotsDto>(cacheKey, out var cached) && cached != null)
        {
            return cached;
        }

        var apiKey = Environment.GetEnvironmentVariable("OPENWEATHER_API_KEY")
            ?? Environment.GetEnvironmentVariable("OPENWEATHERMAP_API_KEY")
            ?? Environment.GetEnvironmentVariable("WEATHER_API_KEY");

        if (!string.IsNullOrWhiteSpace(apiKey) && !apiKey.StartsWith("YOUR_", StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                var locationQuery = MapLocationToOpenWeatherQuery(displayLocation);
                var url = $"https://api.openweathermap.org/data/2.5/forecast?{locationQuery}&appid={apiKey}&units=metric&lang=vi";
                using var response = await _httpClient.GetAsync(url, cancellationToken);
                response.EnsureSuccessStatusCode();
                using var doc = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);

                var result = new WeatherSlotsDto { Location = displayLocation, IsSimulated = false };
                foreach (var item in doc.RootElement.GetProperty("list").EnumerateArray())
                {
                    if (!item.TryGetProperty("dt", out var dtProp)) continue;
                    var localStart = DateTimeOffset.FromUnixTimeSeconds(dtProp.GetInt64()).UtcDateTime.AddHours(7);
                    var pop = item.TryGetProperty("pop", out var popProp) ? (int)Math.Round(popProp.GetDouble() * 100) : 0;
                    var mm = item.TryGetProperty("rain", out var rainProp) && rainProp.TryGetProperty("3h", out var r3h) ? r3h.GetDouble() : 0.0;
                    result.Slots.Add(new WeatherSlotDto
                    {
                        LocalStart = DateTime.SpecifyKind(localStart, DateTimeKind.Unspecified),
                        RainProbabilityPercent = Math.Clamp(pop, 0, 100),
                        RainMm = Math.Round(mm, 1),
                    });
                }
                if (result.Slots.Count == 0)
                {
                    throw new InvalidOperationException("OpenWeatherMap returned an empty forecast list.");
                }
                _cache.Set(cacheKey, result, CacheOptions(TimeSpan.FromHours(1)));
                return result;
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.LogWarning("OpenWeatherMap slots error for '{Location}': {ErrorType}: {Error}",
                    displayLocation, ex.GetType().Name, RedactApiKey(ex.Message, apiKey));
            }
        }
        else
        {
            _logger.LogWarning("OPENWEATHER_API_KEY is not configured.");
        }

        if (!IsSimulationAllowed())
        {
            throw new WeatherUnavailableException();
        }

        // Giả lập: lấy mức mưa giả lập của địa điểm cho mọi khung 5 ngày tới, đánh dấu IsSimulated
        var sim = GenerateSimulatedForecast(displayLocation, 3);
        var nowVn = DateTime.UtcNow.AddHours(7);
        var firstSlot = new DateTime(nowVn.Year, nowVn.Month, nowVn.Day, nowVn.Hour / 3 * 3, 0, 0, DateTimeKind.Unspecified);
        var simulated = new WeatherSlotsDto { Location = displayLocation, IsSimulated = true };
        for (var i = 0; i < 40; i++)
        {
            simulated.Slots.Add(new WeatherSlotDto
            {
                LocalStart = firstSlot.AddHours(3 * i),
                RainProbabilityPercent = sim.RainfallProbabilityPercent,
                RainMm = sim.RainfallMm,
            });
        }
        _cache.Set(cacheKey, simulated, CacheOptions(TimeSpan.FromMinutes(1)));
        return simulated;
    }

    private static bool IsSimulationAllowed() =>
        string.Equals(Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT"), "Development", StringComparison.OrdinalIgnoreCase)
        || Environment.GetEnvironmentVariable("ENABLE_DEV_FALLBACK") == "true";

    /// <summary>
    /// Production không được trả thời tiết giả: nông dân có thể phun thuốc ngay trước cơn mưa.
    /// Chỉ giả lập khi chạy Development hoặc bật rõ ENABLE_DEV_FALLBACK=true (giống danh mục thuốc).
    /// </summary>
    private WeatherForecastDto SimulateOrThrow(string location, int forecastHours, string cacheKey)
    {
        var isDevelopment = string.Equals(
            Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT"), "Development", StringComparison.OrdinalIgnoreCase);
        if (!isDevelopment && Environment.GetEnvironmentVariable("ENABLE_DEV_FALLBACK") != "true")
        {
            throw new WeatherUnavailableException();
        }

        var forecast = GenerateSimulatedForecast(location, forecastHours);
        // Dữ liệu giả lập chỉ lưu đệm ngắn hạn (1 phút) để sớm retry kết nối thật
        _cache.Set(cacheKey, forecast, CacheOptions(TimeSpan.FromMinutes(1)));
        return forecast;
    }

    /// <summary>BUG-36: che khóa API trong chuỗi trước khi ghi log (cả dạng appid=... lẫn chính giá trị khóa).</summary>
    internal static string RedactApiKey(string? text, string? apiKey)
    {
        if (string.IsNullOrEmpty(text)) return string.Empty;
        var redacted = Regex.Replace(text, @"(appid=)[^&\s""']+", "$1***", RegexOptions.IgnoreCase);
        if (!string.IsNullOrWhiteSpace(apiKey))
        {
            redacted = redacted.Replace(apiKey, "***", StringComparison.Ordinal);
        }
        return redacted;
    }

    // BUG-35: cache dùng chung có SizeLimit, mỗi mục tính là 1
    private static MemoryCacheEntryOptions CacheOptions(TimeSpan ttl) =>
        new() { AbsoluteExpirationRelativeToNow = ttl, Size = 1 };

    private static string MapLocationToOpenWeatherQuery(string location)
    {
        if (WeatherLocationMap.Find(location) is { } place) return place;

        var norm = location.Trim().ToLowerInvariant();
        if (norm.Contains("hà nam") || norm.Contains("ha nam")) return "q=Phu Ly,VN";
        if (norm.Contains("hà nội") || norm.Contains("ha noi")) return "q=Hanoi,VN";
        if (norm.Contains("đà lạt") || norm.Contains("lâm đồng") || norm.Contains("da lat") || norm.Contains("lam dong")) return "q=Da Lat,VN";
        if (norm.Contains("cần thơ") || norm.Contains("can tho")) return "q=Can Tho,VN";
        if (norm.Contains("hồ chí minh") || norm.Contains("sài gòn") || norm.Contains("ho chi minh") || norm.Contains("sai gon") || norm.Contains("tp.hcm")) return "q=Ho Chi Minh City,VN";
        if (norm.Contains("hải phòng") || norm.Contains("hai phong")) return "q=Haiphong,VN";
        if (norm.Contains("đà nẵng") || norm.Contains("da nang")) return "q=Da Nang,VN";
        if (norm.Contains("bắc giang") || norm.Contains("bac giang")) return "q=Bac Giang,VN";
        if (norm.Contains("sơn la") || norm.Contains("son la")) return "q=Son La,VN";
        if (norm.Contains("pleiku") || norm.Contains("gia lai")) return "q=Pleiku,VN";
        if (norm.Contains("buôn ma thuột") || norm.Contains("đắk lắk") || norm.Contains("dak lak")) return "q=Buon Ma Thuot,VN";
        return $"q={Uri.EscapeDataString(location.Trim())},VN";
    }

    private async Task<WeatherForecastDto> FetchFromOpenWeatherMapAsync(string location, int forecastHours, string apiKey, CancellationToken cancellationToken)
    {
        var locationQuery = MapLocationToOpenWeatherQuery(location);

        // 5-day / 3-hour Forecast API: mỗi mục cách nhau 3 giờ, tối đa 40 mục.
        // Không dùng Current Weather làm dự phòng: "đang khô" không có nghĩa là khô trong các giờ tới.
        var forecastUrl = $"https://api.openweathermap.org/data/2.5/forecast?{locationQuery}&appid={apiKey}&units=metric&lang=vi";
        using var response = await _httpClient.GetAsync(forecastUrl, cancellationToken);
        response.EnsureSuccessStatusCode();

        using var jsonDoc = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
        var listElement = jsonDoc.RootElement.GetProperty("list");

        int intervalsCount = Math.Clamp((int)Math.Ceiling(forecastHours / 3.0), 1, 40);
        double totalRainMm = 0.0;
        int maxRainProb = 0;
        double sumTemp = 0.0;
        int maxHumidity = 0;
        int counted = 0;

        foreach (var item in listElement.EnumerateArray())
        {
            if (counted >= intervalsCount) break;

            var main = item.GetProperty("main");
            sumTemp += main.GetProperty("temp").GetDouble();
            maxHumidity = Math.Max(maxHumidity, main.GetProperty("humidity").GetInt32());

            // pop: probability of precipitation (0.0 -> 1.0)
            if (item.TryGetProperty("pop", out var popProp))
            {
                maxRainProb = Math.Max(maxRainProb, (int)Math.Round(popProp.GetDouble() * 100));
            }

            // rain.3h: lượng mưa 3 giờ
            if (item.TryGetProperty("rain", out var rainProp) && rainProp.TryGetProperty("3h", out var r3h))
            {
                totalRainMm += r3h.GetDouble();
            }

            counted++;
        }

        if (counted == 0)
        {
            throw new InvalidOperationException("OpenWeatherMap returned an empty forecast list.");
        }

        return BuildForecastResult(location, Math.Round(sumTemp / counted, 1), maxHumidity, maxRainProb, Math.Round(totalRainMm, 1), forecastHours, isSimulated: false);
    }

    /// <summary>
    /// Thuật toán FNV-1a Hash cố định (deterministic) an toàn, không bị biến đổi giữa các lần restart server.
    /// </summary>
    private static uint ComputeDeterministicHash(string input)
    {
        uint hash = 2166136261;
        foreach (char c in input)
        {
            hash = (hash ^ c) * 16777619;
        }
        return hash;
    }

    private WeatherForecastDto GenerateSimulatedForecast(string location, int forecastHours)
    {
        var normalized = location.Trim().ToLowerInvariant();

        // Mẫu chuẩn đặc thù vùng nông nghiệp Việt Nam
        if (normalized.Contains("hà nam") || normalized.Contains("ha nam"))
        {
            return BuildForecastResult(location, 28.5, 92, 85, 20.0, forecastHours, isSimulated: true);
        }
        if (normalized.Contains("hà nội") || normalized.Contains("ha noi"))
        {
            return BuildForecastResult(location, 29.0, 88, 75, 15.0, forecastHours, isSimulated: true);
        }
        if (normalized.Contains("lâm đồng") || normalized.Contains("đà lạt") || normalized.Contains("lam dong") || normalized.Contains("da lat"))
        {
            return BuildForecastResult(location, 22.0, 85, 55, 8.0, forecastHours, isSimulated: true);
        }
        if (normalized.Contains("cần thơ") || normalized.Contains("can tho") || normalized.Contains("tiền giang"))
        {
            return BuildForecastResult(location, 31.0, 82, 45, 5.0, forecastHours, isSimulated: true);
        }
        if (normalized.Contains("sơn la") || normalized.Contains("son la") || normalized.Contains("bắc giang"))
        {
            return BuildForecastResult(location, 25.5, 70, 20, 0.0, forecastHours, isSimulated: true);
        }
        if (normalized.Contains("gia lai") || normalized.Contains("đắk lắk") || normalized.Contains("dak lak"))
        {
            return BuildForecastResult(location, 26.5, 68, 15, 0.0, forecastHours, isSimulated: true);
        }

        // Băm FNV-1a ổn định tuyệt đối
        uint hash = ComputeDeterministicHash(normalized);
        double temp = 25.0 + (hash % 90) / 10.0; // 25.0 -> 34.0 C
        int hum = 65 + (int)(hash % 30); // 65 -> 95 %
        int rainProb = Math.Clamp((int)((hash * 7u) % 100u), 0, 100);
        double rainMm = rainProb > 60 ? Math.Round((rainProb - 50) * 0.4 * (forecastHours / 12.0), 1) : 0.0;

        return BuildForecastResult(location, Math.Round(temp, 1), hum, rainProb, rainMm, forecastHours, isSimulated: true);
    }

    private static WeatherForecastDto BuildForecastResult(string location, double tempC, int humidity, int rainProb, double rainMm, int forecastHours, bool isSimulated = false)
    {
        bool isRain;
        string riskLevel;
        string recommendation;

        if (rainProb >= 70 || rainMm >= 10.0)
        {
            riskLevel = "HIGH";
            isRain = true;
            recommendation = $"Thời tiết nhiều mây/mưa ẩm trong {forecastHours} giờ tới (Xác suất mưa {rainProb}%). Nguy cơ rửa trôi thuốc rất cao, tuyệt đối không phun thuốc trừ bệnh không kháng nước.";
        }
        else if (rainProb >= 40 || rainMm > 0)
        {
            riskLevel = "MEDIUM";
            isRain = rainMm > 0;
            recommendation = $"Thời tiết có thể có mưa rải rác trong {forecastHours} giờ tới (Xác suất mưa {rainProb}%). Nên ưu tiên chọn thuốc có tính bám dính tốt hoặc hoạt chất kháng mưa rửa trôi.";
        }
        else
        {
            riskLevel = "LOW";
            isRain = false;
            recommendation = $"Thời tiết khô ráo, thuận lợi trong {forecastHours} giờ tới (Xác suất mưa {rainProb}%). Thích hợp phun phòng trừ bệnh hại vào sáng sớm hoặc chiều mát.";
        }

        return new WeatherForecastDto
        {
            Location = location,
            TemperatureC = tempC,
            HumidityPercent = humidity,
            RainfallProbabilityPercent = rainProb,
            RainfallMm = rainMm,
            IsRain = isRain,
            RiskLevel = riskLevel,
            Recommendation = recommendation,
            ForecastHours = forecastHours,
            IsSimulated = isSimulated,
            CachedAt = DateTime.UtcNow
        };
    }
}
