using System;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Api.Security;
using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Infrastructure.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;

namespace Lavitree.Api.Controllers;

/// <summary>
/// Thống kê vận hành cho trang Tổng quan Admin (TASK-42). Chỉ ADMIN,
/// riêng số việc đang chờ (todo) chuyên gia cũng đọc được, phần của mình.
/// Định nghĩa từng số liệu: xem AdminStatsService.
/// </summary>
[ApiController]
[Route("api/v1/admin/stats")]
[Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
public class AdminStatsController : ControllerBase
{
    private readonly AdminStatsService _stats;
    private readonly ILogger<AdminStatsController> _logger;

    public AdminStatsController(AdminStatsService stats, ILogger<AdminStatsController> logger)
    {
        _stats = stats;
        _logger = logger;
    }

    /// <summary>
    /// GET /api/v1/admin/stats/overview?from=YYYY-MM-DD&amp;to=YYYY-MM-DD (hoặc ?range=7d|30d|90d)
    /// Mặc định 30 ngày gần nhất tính đến hôm nay theo giờ Việt Nam. Tối đa 366 ngày.
    /// </summary>
    [HttpGet("overview")]
    [Authorize(Policy = AuthPolicies.AdminOnly)]
    [ProducesResponseType(typeof(AdminOverviewStatsDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> GetOverview(
        [FromQuery] string? range,
        [FromQuery] string? from,
        [FromQuery] string? to,
        CancellationToken cancellationToken)
    {
        var today = StatsPeriodResolver.TodayInVietnam(DateTime.UtcNow);
        if (!StatsPeriodResolver.TryResolvePeriod(range, from, to, today, out var period, out var error))
        {
            return BadRequest(new { detail = error });
        }

        var sw = Stopwatch.StartNew();
        var result = await _stats.GetOverviewAsync(period, cancellationToken);
        sw.Stop();
        _logger.LogInformation("[AdminStats] overview {From}..{To} ({Days} ngày) tính trong {ElapsedMs} ms",
            result.Range.From, result.Range.To, result.Range.Days, sw.ElapsedMilliseconds);

        return Ok(result);
    }

    /// <summary>GET /api/v1/admin/stats/todo — số việc đang chờ cho menu trái và "Việc cần làm".
    /// Chuyên gia không nhận số về đơn hàng và kho (trả null).</summary>
    [HttpGet("todo")]
    [ProducesResponseType(typeof(AdminTodoCountsDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetTodo(CancellationToken cancellationToken) =>
        Ok(await _stats.GetTodoCountsAsync(includeShop: User.IsAdmin(), cancellationToken));
}
