using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Microsoft.Extensions.Configuration;

namespace Lavitree.Infrastructure.Services;

/// <summary>Biến môi trường INGEST_* thắng cấu hình KnowledgeIngestion:*; giá trị ngoài khoảng cho phép dùng mặc định.</summary>
public sealed class KnowledgeIngestionSettings : IKnowledgeIngestionSettings
{
    private readonly IConfiguration _configuration;

    public KnowledgeIngestionSettings(IConfiguration configuration) => _configuration = configuration;

    public KnowledgeIngestionLimits GetLimits() => new(
        GetInt("INGEST_MAX_CHUNKS", "KnowledgeIngestion:MaxChunks", 30, 1, 100),
        GetInt("INGEST_MAX_CHUNK_CHARS", "KnowledgeIngestion:MaxChunkChars", 5000, 100, 10000),
        GetInt("INGEST_MAX_RATIO_PERCENT", "KnowledgeIngestion:MaxRatioPercent", 90, 10, 100),
        GetInt("INGEST_MIN_QUOTA_FLOOR", "KnowledgeIngestion:MinQuotaFloor", 20000, 500, 50000));

    private int GetInt(string envKey, string configKey, int defaultValue, int minValue, int maxValue)
    {
        var raw = Environment.GetEnvironmentVariable(envKey)
               ?? _configuration[configKey]
               ?? _configuration[envKey];
        return int.TryParse(raw, out var val) && val >= minValue && val <= maxValue ? val : defaultValue;
    }
}
