using System;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Infrastructure.Services;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Lavitree.Api.Services;

/// <summary>
/// TASK-69: mỗi ngày lúc 6 giờ sáng giờ Việt Nam, kiểm tra lại dự báo cho bước phun 3 ngày tới của mọi kế hoạch
/// ACTIVE và tạo thẻ đề xuất dời ngày khi nay dự báo mưa. Không tự dời bước nào.
/// </summary>
public sealed class RainRecheckService : BackgroundService
{
    public const int RunHourVn = 6;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<RainRecheckService> _logger;

    public RainRecheckService(IServiceScopeFactory scopeFactory, ILogger<RainRecheckService> logger)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
    }

    /// <summary>Lần chạy kế tiếp (UTC): <paramref name="hourVn"/> giờ sáng giờ Việt Nam, sau <paramref name="nowUtc"/>.</summary>
    internal static DateTime NextRunUtc(DateTime nowUtc, int hourVn = RunHourVn)
    {
        var nowVn = nowUtc.AddHours(7);
        var runVn = nowVn.Date.AddHours(hourVn);
        if (runVn <= nowVn) runVn = runVn.AddDays(1);
        return DateTime.SpecifyKind(runVn.AddHours(-7), DateTimeKind.Utc);
    }

    /// <summary>Một lần kiểm tra cho mọi người dùng; kiểm thử và dịch vụ nền gọi chung.</summary>
    public async Task RunOnceAsync(CancellationToken ct)
    {
        using var scope = _scopeFactory.CreateScope();
        var service = scope.ServiceProvider.GetRequiredService<CarePlanService>();
        var result = await service.RunRainRecheckAsync(null, write: true, ct);
        _logger.LogInformation(
            "Rain recheck: {Checked} spray steps checked, {Created} proposals created, {Kept} kept, {Expired} expired.",
            result.CheckedSteps, result.Created, result.Kept, result.Expired);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            var delay = NextRunUtc(DateTime.UtcNow) - DateTime.UtcNow;
            try
            {
                await Task.Delay(delay > TimeSpan.Zero ? delay : TimeSpan.FromMinutes(1), stoppingToken);
                await RunOnceAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                // Lỗi một lần chạy không được dừng dịch vụ; ngày mai chạy lại
                _logger.LogWarning("Rain recheck failed: {ErrorType}: {Error}", ex.GetType().Name, ex.Message);
            }
        }
    }
}
