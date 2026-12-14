using System.Net;
using System.Text;
using System.Text.Json;
using Lavitree.Application.Interfaces;
using Lavitree.Infrastructure.Services;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;

namespace Lavitree.Application.Tests;

/// <summary>TASK-69: Open-Meteo là nguồn dự báo tùy chọn. Chỉ dùng JSON mẫu, không gọi mạng thật.</summary>
public class OpenMeteoTests
{
    private static JsonElement Fixture(string name)
    {
        var path = Path.Combine(AppContext.BaseDirectory, "Fixtures", name);
        return JsonDocument.Parse(File.ReadAllText(path)).RootElement;
    }

    [Fact]
    public void ParseHourly_ReadsAllHours_MissingValuesAreZero()
    {
        var hours = OpenMeteo.ParseHourly(Fixture("open-meteo-forecast.json"));
        Assert.Equal(48, hours.Count);
        Assert.Equal(new DateTime(2026, 12, 14, 0, 0, 0), hours[0].LocalTime);
        Assert.Equal(0, hours[1].RainProbabilityPercent); // null trong mẫu
        Assert.Equal(0, hours[2].RainMm); // null trong mẫu
        Assert.Equal(85, hours.Single(h => h.LocalTime == new DateTime(2026, 12, 15, 7, 0, 0)).RainProbabilityPercent);
    }

    [Fact]
    public void ToSlots_GroupsThreeHours_MaxProbability_SumMm_DropsPast()
    {
        var hours = OpenMeteo.ParseHourly(Fixture("open-meteo-forecast.json"));
        var slots = OpenMeteo.ToSlots(hours, new DateTime(2026, 12, 14, 4, 30, 0));

        // Khung 0–3 giờ đã qua; còn 03:00 ngày 14 tới 21:00 ngày 15
        Assert.Equal(new DateTime(2026, 12, 14, 3, 0, 0), slots[0].LocalStart);
        Assert.Equal(15, slots.Count);
        var morning = slots.Single(s => s.LocalStart == new DateTime(2026, 12, 15, 6, 0, 0));
        Assert.Equal(85, morning.RainProbabilityPercent);
        Assert.Equal(3.6, morning.RainMm);
        Assert.True(slots.Single(s => s.LocalStart == new DateTime(2026, 12, 15, 12, 0, 0)).RainProbabilityPercent < 60);
    }

    [Fact]
    public void Summarize_UsesNextHours()
    {
        var hours = OpenMeteo.ParseHourly(Fixture("open-meteo-forecast.json"));
        var (_, humidity, prob, mm) = OpenMeteo.Summarize(hours, new DateTime(2026, 12, 15, 6, 10, 0), 6);
        Assert.Equal(85, prob);
        Assert.Equal(7.2, mm);
        Assert.InRange(humidity, 80, 84);
    }

    [Fact]
    public void ParseGeocode_FirstResult_OrNull()
    {
        var found = OpenMeteo.ParseGeocode(Fixture("open-meteo-geocode.json"));
        Assert.NotNull(found);
        Assert.Equal(11.94646, found!.Value.Latitude, 5);
        Assert.Null(OpenMeteo.ParseGeocode(Fixture("open-meteo-geocode-empty.json")));
    }

    [Fact]
    public void ForecastUrl_SevenDays_VietnamTime_NoKey()
    {
        var url = OpenMeteo.ForecastUrl(11.75, 108.37);
        Assert.Contains("forecast_days=7", url);
        Assert.Contains("timezone=Asia%2FHo_Chi_Minh", url);
        Assert.Contains("precipitation_probability", url);
        Assert.DoesNotContain("appid", url);
    }

    [Theory]
    [InlineData(null, new[] { "openweather" })]
    [InlineData("", new[] { "openweather" })]
    [InlineData("openmeteo", new[] { "openmeteo", "openweather" })]
    [InlineData(" OpenWeather ", new[] { "openweather", "openmeteo" })]
    public void ProviderOrder_DefaultIsOpenWeatherOnly(string? setting, string[] expected)
    {
        Assert.Equal(expected, WeatherService.ProviderOrder(setting));
    }

    // ---------------- WeatherService với HTTP giả ----------------

    private sealed class FakeHandler : HttpMessageHandler
    {
        public List<string> Calls { get; } = new();
        public Func<Uri, HttpResponseMessage> Respond { get; init; } = _ => new HttpResponseMessage(HttpStatusCode.InternalServerError);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls.Add(request.RequestUri!.Host);
            return Task.FromResult(Respond(request.RequestUri!));
        }
    }

    private static HttpResponseMessage Json(string body) =>
        new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    /// <summary>7 ngày theo giờ kể từ 0 giờ hôm nay (giờ Việt Nam), khô ráo.</summary>
    private static string SevenDayForecast()
    {
        var start = DateTime.UtcNow.AddHours(7).Date;
        var times = Enumerable.Range(0, 7 * 24).Select(i => start.AddHours(i).ToString("yyyy-MM-dd'T'HH:mm")).ToList();
        return JsonSerializer.Serialize(new
        {
            hourly = new
            {
                time = times,
                precipitation_probability = times.Select(_ => 10),
                precipitation = times.Select(_ => 0.0),
                temperature_2m = times.Select(_ => 20.0),
                relative_humidity_2m = times.Select(_ => 80),
            },
        });
    }

    private static string OpenWeatherForecast()
    {
        var start = DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 10800 * 10800 + 10800;
        var list = Enumerable.Range(0, 40).Select(i => new { dt = start + i * 10800, pop = 0.1, main = new { temp = 25.0, humidity = 70 } });
        return JsonSerializer.Serialize(new { list });
    }

    private static WeatherService Service(FakeHandler handler, Dictionary<string, string> env) =>
        new(new HttpClient(handler), new MemoryCache(new MemoryCacheOptions { SizeLimit = 100 }), NullLogger<WeatherService>.Instance)
        {
            GetEnv = name => env.TryGetValue(name, out var v) ? v : null,
        };

    [Fact]
    public async Task OpenMeteoSelected_ReturnsSevenDays_TaggedProvider()
    {
        var handler = new FakeHandler { Respond = uri => uri.Host == "api.open-meteo.com" ? Json(SevenDayForecast()) : new HttpResponseMessage(HttpStatusCode.NotFound) };
        var svc = Service(handler, new() { ["WEATHER_PROVIDER"] = "openmeteo" });

        var slots = await svc.GetForecastSlotsAsync("Đức Trọng, Lâm Đồng");

        Assert.Equal("openmeteo", slots.Provider);
        Assert.False(slots.IsSimulated);
        Assert.True(slots.Slots.Max(s => s.LocalStart) >= DateTime.UtcNow.AddHours(7).Date.AddDays(6));
        // Có tọa độ sẵn trong danh mục: không cần tra tên
        Assert.DoesNotContain("geocoding-api.open-meteo.com", handler.Calls);
    }

    [Fact]
    public async Task OpenMeteoSelected_GeocodesCityName()
    {
        var handler = new FakeHandler
        {
            Respond = uri => uri.Host switch
            {
                "geocoding-api.open-meteo.com" => Json(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", "open-meteo-geocode.json"))),
                "api.open-meteo.com" => Json(SevenDayForecast()),
                _ => new HttpResponseMessage(HttpStatusCode.NotFound),
            },
        };
        var svc = Service(handler, new() { ["WEATHER_PROVIDER"] = "openmeteo" });
        var slots = await svc.GetForecastSlotsAsync("Đà Lạt");
        Assert.Equal("openmeteo", slots.Provider);
        Assert.Contains("geocoding-api.open-meteo.com", handler.Calls);
    }

    [Fact]
    public async Task OpenMeteoFails_FallsBackToOpenWeather()
    {
        var handler = new FakeHandler { Respond = uri => uri.Host == "api.openweathermap.org" ? Json(OpenWeatherForecast()) : new HttpResponseMessage(HttpStatusCode.ServiceUnavailable) };
        var svc = Service(handler, new() { ["WEATHER_PROVIDER"] = "openmeteo", ["OPENWEATHER_API_KEY"] = "test-key" });

        var slots = await svc.GetForecastSlotsAsync("Đức Trọng, Lâm Đồng");

        Assert.Equal("openweather", slots.Provider);
        Assert.Equal(new[] { "api.open-meteo.com", "api.openweathermap.org" }, handler.Calls);
    }

    [Fact]
    public async Task DefaultSetting_NeverCallsOpenMeteo()
    {
        var handler = new FakeHandler();
        var svc = Service(handler, new() { ["OPENWEATHER_API_KEY"] = "test-key" });

        await Assert.ThrowsAsync<WeatherUnavailableException>(() => svc.GetForecastSlotsAsync("Đức Trọng, Lâm Đồng"));
        Assert.Equal(new[] { "api.openweathermap.org" }, handler.Calls);
    }

    [Fact]
    public async Task BothFail_SimulatedOnlyInDevelopment()
    {
        var env = new Dictionary<string, string> { ["WEATHER_PROVIDER"] = "openweather", ["OPENWEATHER_API_KEY"] = "test-key" };
        await Assert.ThrowsAsync<WeatherUnavailableException>(() => Service(new FakeHandler(), env).GetForecastSlotsAsync("Hà Nam"));

        env["ASPNETCORE_ENVIRONMENT"] = "Development";
        var slots = await Service(new FakeHandler(), env).GetForecastSlotsAsync("Hà Nam");
        Assert.True(slots.IsSimulated);
        Assert.Equal("simulated", slots.Provider);
    }

    [Fact]
    public async Task Summary_FromOpenMeteo_TaggedProvider()
    {
        var handler = new FakeHandler { Respond = uri => uri.Host == "api.open-meteo.com" ? Json(SevenDayForecast()) : new HttpResponseMessage(HttpStatusCode.NotFound) };
        var svc = Service(handler, new() { ["WEATHER_PROVIDER"] = "openmeteo" });
        var dto = await svc.GetWeatherForecastAsync("Đức Trọng, Lâm Đồng", 12);
        Assert.Equal("openmeteo", dto.Provider);
        Assert.Equal(10, dto.RainfallProbabilityPercent);
        Assert.Equal("LOW", dto.RiskLevel);
    }
}
