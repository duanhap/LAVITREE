using System;
using System.Diagnostics;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Api.Security;
using Lavitree.Application.DTOs;
using Lavitree.Infrastructure.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;

namespace Lavitree.Api.Controllers;

/// <summary>
/// TASK-44: giám sát Nhận diện ảnh cho tab "Nhận diện ảnh" của trang Quan sát AI. Chỉ ADMIN.
/// Định nghĩa từng số liệu: xem VisionStatsService. Trả JSON snake_case (giống API giám sát agent TASK-43).
/// </summary>
[ApiController]
[Route("api/v1/admin/stats/vision")]
[Authorize(Policy = AuthPolicies.AdminOnly)]
public class VisionStatsController : ControllerBase
{
    private static readonly JsonSerializerOptions SnakeCase = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
    };

    private readonly VisionStatsService _stats;
    private readonly ILogger<VisionStatsController> _logger;

    public VisionStatsController(VisionStatsService stats, ILogger<VisionStatsController> logger)
    {
        _stats = stats;
        _logger = logger;
    }

    /// <summary>GET /api/v1/admin/stats/vision?hours=24&amp;bucket=auto (hours 1..2160; bucket auto|5m|15m|1h|6h|1d)</summary>
    [HttpGet("")]
    [ProducesResponseType(typeof(VisionStatsDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> GetStats([FromQuery] int? hours, [FromQuery] string? bucket, CancellationToken ct)
    {
        var h = hours ?? 24;
        if (h < 1 || h > VisionStatsService.MaxHours)
        {
            return BadRequest(new { detail = $"hours phải trong khoảng 1..{VisionStatsService.MaxHours} (tối đa 90 ngày, bằng hạn giữ log)." });
        }

        VisionStatsDto result;
        var sw = Stopwatch.StartNew();
        try
        {
            result = await _stats.GetStatsAsync(h, bucket, DateTime.UtcNow, ct);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { detail = ex.Message });
        }
        sw.Stop();
        _logger.LogInformation("[VisionStats] hours={Hours} bucket={Bucket} requests={Requests} tính trong {ElapsedMs} ms",
            h, result.Bucket, result.Kpis.Requests, sw.ElapsedMilliseconds);
        return new JsonResult(result, SnakeCase);
    }

    /// <summary>GET /api/v1/admin/stats/vision/alerts: cảnh báo đang kích hoạt, cùng cấu trúc TASK-43.</summary>
    [HttpGet("alerts")]
    [ProducesResponseType(typeof(VisionAlertsResponseDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetAlerts(CancellationToken ct)
    {
        var result = await _stats.GetAlertsAsync(DateTime.UtcNow, ct);
        return new JsonResult(result, SnakeCase);
    }
}
