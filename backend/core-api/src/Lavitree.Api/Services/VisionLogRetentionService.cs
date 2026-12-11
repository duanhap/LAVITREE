using System;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Infrastructure.Persistence;
using Lavitree.Infrastructure.Services;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Lavitree.Api.Services;

/// <summary>
/// TASK-44: dọn VisionInferenceLogs quá hạn giữ (VISION_LOG_RETENTION_DAYS, mặc định 90) mỗi ngày một lần,
/// xóa theo lô 5000 dòng để không khóa bảng lâu. Lần chạy đầu sau khi khởi động
/// VISION_LOG_RETENTION_INITIAL_DELAY_SECONDS (mặc định 300 s, để không tranh tài nguyên lúc khởi động).
/// </summary>
public sealed class VisionLogRetentionService : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromDays(1);
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<VisionLogRetentionService> _logger;

    public VisionLogRetentionService(IServiceScopeFactory scopeFactory, ILogger<VisionLogRetentionService> logger)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var delaySeconds = int.TryParse(Environment.GetEnvironmentVariable("VISION_LOG_RETENTION_INITIAL_DELAY_SECONDS"), out var d) && d >= 0 ? d : 300;
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(delaySeconds), stoppingToken);
        }
        catch (OperationCanceledException)
        {
            return;
        }

        using var timer = new PeriodicTimer(Interval);
        do
        {
            await RunOnceAsync(stoppingToken);
        }
        while (await WaitNextAsync(timer, stoppingToken));
    }

    private static async Task<bool> WaitNextAsync(PeriodicTimer timer, CancellationToken ct)
    {
        try { return await timer.WaitForNextTickAsync(ct); }
        catch (OperationCanceledException) { return false; }
    }

    private async Task RunOnceAsync(CancellationToken stoppingToken)
    {
        var days = VisionLogRetention.RetentionDaysFromEnv();
        var cutoff = DateTime.UtcNow.AddDays(-days);
        try
        {
            using var scope = _scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<LavitreeDbContext>();
            var deleted = await VisionLogRetention.PurgeAsync(db, cutoff, VisionLogRetention.DefaultBatchSize, stoppingToken);
            _logger.LogInformation("[VisionLogRetention] Đã xóa {Deleted} dòng VisionInferenceLogs cũ hơn {Days} ngày (trước {Cutoff:o}).",
                deleted, days, cutoff);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[VisionLogRetention] Dọn log thất bại, thử lại lần sau: {Error}", ex.Message);
        }
    }
}
