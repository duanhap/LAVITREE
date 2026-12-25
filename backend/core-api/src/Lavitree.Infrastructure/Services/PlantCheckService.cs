using System.Net.Http.Json;
using System.Text.Json.Serialization;
using Lavitree.Application.Interfaces;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace Lavitree.Infrastructure.Services;

/// <summary>Gọi POST /internal/plant-check của agent-service. Tắt bằng PLANT_CHECK_ENABLED=false.</summary>
public sealed class PlantCheckService : IPlantCheckService
{
    /// <summary>Quá mức này thì trả kết quả như cũ. Đo 25/12: ban đêm 90% dưới 2,9 giây, giờ cao điểm có lúc 6 đến 8 giây.</summary>
    public const int DefaultTimeoutSeconds = 5;

    private readonly HttpClient _httpClient;
    private readonly IConfiguration _configuration;
    private readonly ILogger<PlantCheckService> _logger;

    public PlantCheckService(HttpClient httpClient, IConfiguration configuration, ILogger<PlantCheckService> logger)
    {
        _httpClient = httpClient;
        _configuration = configuration;
        _logger = logger;
    }

    public async Task<string?> IdentifyAsync(byte[] image, string mimeType, CancellationToken cancellationToken = default)
    {
        var key = _configuration["INTERNAL_API_SECRET"] ?? _configuration["InternalApi:Secret"];
        if (!IsEnabled(_configuration["PLANT_CHECK_ENABLED"]) || string.IsNullOrWhiteSpace(key)) return null;

        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        cts.CancelAfter(TimeoutFrom(_configuration["PLANT_CHECK_TIMEOUT_SECONDS"]));
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "/internal/plant-check")
            {
                Content = JsonContent.Create(new { image_base64 = Convert.ToBase64String(image), mime_type = mimeType })
            };
            request.Headers.Add("X-Internal-Key", key);
            using var response = await _httpClient.SendAsync(request, cts.Token);
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("Nhận cây bằng Gemini không có kết quả (HTTP {Status}), giữ kết quả cũ.", (int)response.StatusCode);
                return null;
            }
            return (await response.Content.ReadFromJsonAsync<Answer>(cancellationToken: cts.Token))?.Choice;
        }
        catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning("Nhận cây bằng Gemini lỗi hoặc quá hạn ({Error}), giữ kết quả cũ.", ex.GetType().Name);
            return null;
        }
    }

    /// <summary>Để trống là bật.</summary>
    public static bool IsEnabled(string? value) =>
        value?.Trim().ToLowerInvariant() is not ("false" or "0" or "off" or "no");

    /// <summary>1 đến 15 giây; để trống hoặc sai thì dùng mặc định.</summary>
    public static TimeSpan TimeoutFrom(string? value) =>
        TimeSpan.FromSeconds(int.TryParse(value, out var seconds) && seconds is >= 1 and <= 15 ? seconds : DefaultTimeoutSeconds);

    private sealed class Answer
    {
        [JsonPropertyName("choice")]
        public string? Choice { get; set; }
    }
}
