using System;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Lavitree.Infrastructure.Services;

public interface IVisionInferenceLogWriter
{
    /// <summary>Ghi 1 dòng log. KHÔNG BAO GIỜ ném lỗi: lỗi chỉ LogWarning để không làm hỏng request của nông dân.</summary>
    Task WriteAsync(VisionInferenceLog log);
}

/// <summary>
/// TASK-44: ghi VisionInferenceLog bằng DbContext RIÊNG (scope mới), vì DbContext của request có thể đang
/// hỏng (SaveChanges lưu DiagnosisRecord vừa lỗi, entity lỗi còn trong ChangeTracker).
/// Có timeout ngắn để DB chậm không giữ request của nông dân quá lâu.
/// </summary>
public sealed class VisionInferenceLogWriter : IVisionInferenceLogWriter
{
    private static readonly TimeSpan WriteTimeout = TimeSpan.FromSeconds(2);
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<VisionInferenceLogWriter> _logger;

    public VisionInferenceLogWriter(IServiceScopeFactory scopeFactory, ILogger<VisionInferenceLogWriter> logger)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
    }

    public async Task WriteAsync(VisionInferenceLog log)
    {
        try
        {
            using var cts = new CancellationTokenSource(WriteTimeout);
            await using var scope = _scopeFactory.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<LavitreeDbContext>();
            db.VisionInferenceLogs.Add(log);
            await db.SaveChangesAsync(cts.Token);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "[VisionLog] Không ghi được log nhận diện ảnh (outcome {Outcome}). Bỏ qua, request vẫn trả bình thường.", log.Outcome);
        }
    }
}

/// <summary>TASK-44: xóa log quá hạn theo lô (dùng bởi VisionLogRetentionService).</summary>
public static class VisionLogRetention
{
    public const int DefaultRetentionDays = 90;
    public const int DefaultBatchSize = 5000;

    public static int RetentionDaysFromEnv()
    {
        var raw = Environment.GetEnvironmentVariable("VISION_LOG_RETENTION_DAYS");
        return int.TryParse(raw, out var d) && d >= 1 ? d : DefaultRetentionDays;
    }

    /// <summary>Xóa các dòng CreatedAt &lt; cutoffUtc, mỗi lô tối đa batchSize dòng. Trả tổng số dòng đã xóa.</summary>
    public static async Task<int> PurgeAsync(LavitreeDbContext db, DateTime cutoffUtc, int batchSize, CancellationToken ct)
    {
        var total = 0;
        while (!ct.IsCancellationRequested)
        {
            var deleted = await db.Database.ExecuteSqlInterpolatedAsync($@"
                DELETE FROM ""VisionInferenceLogs""
                WHERE ""Id"" IN (
                  SELECT ""Id"" FROM ""VisionInferenceLogs""
                  WHERE ""CreatedAt"" < {cutoffUtc}
                  LIMIT {batchSize})", ct);
            total += deleted;
            if (deleted < batchSize) break;
        }
        return total;
    }
}
