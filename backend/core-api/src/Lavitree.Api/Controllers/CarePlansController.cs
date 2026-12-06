using System;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Lavitree.Application.DTOs;
using Lavitree.Infrastructure.Persistence;
using Lavitree.Infrastructure.Services;

namespace Lavitree.Api.Controllers;

/// <summary>
/// TASK-38: API Quản lý Kế hoạch chăm vườn (CarePlans & CarePlanSteps).
/// - Public routes (/api/v1/care-plans/*): [Authorize], lọc tuyệt đối theo UserId từ JWT;
///   kế hoạch của người khác hoặc không tồn tại đều trả 404 (chống IDOR và chống dò id).
/// - Internal route (/api/v1/internal/farmers/{userId}/care-plans/{planId}): chỉ cho Agent qua X-Internal-Key fail-closed.
/// </summary>
[ApiController]
public class CarePlansController : ControllerBase
{
    private readonly CarePlanService _carePlanService;
    private readonly LavitreeDbContext _dbContext;
    private readonly IConfiguration _configuration;
    private readonly ILogger<CarePlansController> _logger;

    public CarePlansController(
        CarePlanService carePlanService,
        LavitreeDbContext dbContext,
        IConfiguration configuration,
        ILogger<CarePlansController> logger)
    {
        _carePlanService = carePlanService;
        _dbContext = dbContext;
        _configuration = configuration;
        _logger = logger;
    }

    private Guid? GetAuthenticatedUserId()
    {
        var sub = User.FindFirst(ClaimTypes.NameIdentifier)?.Value
            ?? User.FindFirst("sub")?.Value;
        return Guid.TryParse(sub, out var guid) ? guid : null;
    }

    private IActionResult? ValidateInternalKey()
    {
        var expected = Environment.GetEnvironmentVariable("INTERNAL_API_SECRET")
            ?? _configuration["INTERNAL_API_SECRET"];
        if (string.IsNullOrWhiteSpace(expected))
        {
            _logger.LogError("[CarePlans] INTERNAL_API_SECRET is not configured. Rejecting internal request (fail-closed).");
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new
            {
                detail = "Internal authentication secret is not configured."
            });
        }

        if (!Request.Headers.TryGetValue("X-Internal-Key", out var providedValues))
        {
            return Unauthorized(new { detail = "Missing X-Internal-Key header." });
        }

        var provided = providedValues.ToString();
        var expectedBytes = Encoding.UTF8.GetBytes(expected);
        var providedBytes = Encoding.UTF8.GetBytes(provided);
        if (expectedBytes.Length != providedBytes.Length
            || !CryptographicOperations.FixedTimeEquals(expectedBytes, providedBytes))
        {
            return Unauthorized(new { detail = "Invalid X-Internal-Key." });
        }

        return null;
    }

    private IActionResult MapValidationError(CarePlanValidationException ex) =>
        StatusCode(ex.StatusCode, new
        {
            detail = ex.Message,
            field = ex.Field,
            last_safe_spray_date = ex.LastSafeSprayDate,
            conflicting_steps = ex.ConflictingSteps
        });

    // =========================================================================
    // PUBLIC USER ROUTES (JWT [Authorize] — STRICT OWNER ISOLATION, 404 ON MISS)
    // =========================================================================

    [HttpGet("api/v1/care-plans/plants")]
    [Authorize]
    public async Task<IActionResult> ListPlantCategories(CancellationToken ct = default)
    {
        var plants = await _dbContext.PlantCategories
            .AsNoTracking()
            .Where(p => !p.IsDeleted)
            .OrderBy(p => p.Name)
            .Select(p => new { id = p.Id, name = p.Name })
            .ToListAsync(ct);

        return Ok(new { total = plants.Count, items = plants });
    }

    [HttpGet("api/v1/care-plans")]
    [Authorize]
    public async Task<IActionResult> ListMyCarePlans(
        [FromQuery] string? status = "ACTIVE",
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        try
        {
            var items = await _carePlanService.ListForUserAsync(userId.Value, status, ct);
            return Ok(new { total = items.Count, items });
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }

    [HttpGet("api/v1/care-plans/{id:guid}")]
    [Authorize]
    public async Task<IActionResult> GetMyCarePlan(Guid id, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        var plan = await _carePlanService.GetByIdForUserAsync(userId.Value, id, ct);
        if (plan == null)
            return NotFound(new { detail = "Không tìm thấy kế hoạch chăm vườn." });

        return Ok(plan);
    }

    [HttpPost("api/v1/care-plans")]
    [Authorize]
    [EnableRateLimiting("care_plan_policy")]
    public async Task<IActionResult> CreateCarePlan(
        [FromBody] CreateCarePlanRequest payload,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        try
        {
            var created = await _carePlanService.CreateAsync(userId.Value, payload, ct);
            return CreatedAtAction(nameof(GetMyCarePlan), new { id = created.Id }, created);
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }

    [HttpPatch("api/v1/care-plans/{id:guid}")]
    [Authorize]
    [EnableRateLimiting("care_plan_policy")]
    public async Task<IActionResult> UpdateCarePlan(
        Guid id,
        [FromBody] UpdateCarePlanRequest payload,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        try
        {
            var updated = await _carePlanService.UpdateAsync(userId.Value, id, payload, ct);
            if (updated == null)
                return NotFound(new { detail = "Không tìm thấy kế hoạch chăm vườn." });

            return Ok(updated);
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
        catch (DbUpdateConcurrencyException)
        {
            return Conflict(new
            {
                detail = "Kế hoạch vừa được cập nhật ở cửa sổ khác. Vui lòng tải lại trước khi lưu."
            });
        }
    }

    [HttpDelete("api/v1/care-plans/{id:guid}")]
    [Authorize]
    [EnableRateLimiting("care_plan_policy")]
    public async Task<IActionResult> DeleteCarePlan(Guid id, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        var deleted = await _carePlanService.SoftDeleteAsync(userId.Value, id, ct);
        if (!deleted)
            return NotFound(new { detail = "Không tìm thấy kế hoạch chăm vườn." });

        return NoContent();
    }

    [HttpPost("api/v1/care-plans/{id:guid}/steps")]
    [Authorize]
    [EnableRateLimiting("care_plan_policy")]
    public async Task<IActionResult> AddStep(
        Guid id,
        [FromBody] CreateCarePlanStepRequest payload,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        try
        {
            var updated = await _carePlanService.AddStepAsync(userId.Value, id, payload, ct);
            if (updated == null)
                return NotFound(new { detail = "Không tìm thấy kế hoạch chăm vườn." });

            return CreatedAtAction(nameof(GetMyCarePlan), new { id = updated.Id }, updated);
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }

    [HttpPatch("api/v1/care-plans/{id:guid}/steps/{stepId:guid}")]
    [Authorize]
    [EnableRateLimiting("care_plan_policy")]
    public async Task<IActionResult> UpdateStep(
        Guid id,
        Guid stepId,
        [FromBody] UpdateCarePlanStepRequest payload,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        try
        {
            var updated = await _carePlanService.UpdateStepAsync(userId.Value, id, stepId, payload, ct);
            if (updated == null)
                return NotFound(new { detail = "Không tìm thấy kế hoạch hoặc bước cần sửa." });

            return Ok(updated);
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }

    [HttpDelete("api/v1/care-plans/{id:guid}/steps/{stepId:guid}")]
    [Authorize]
    [EnableRateLimiting("care_plan_policy")]
    public async Task<IActionResult> DeleteStep(
        Guid id,
        Guid stepId,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        var updated = await _carePlanService.DeleteStepAsync(userId.Value, id, stepId, ct);
        if (updated == null)
            return NotFound(new { detail = "Không tìm thấy kế hoạch hoặc bước cần xóa." });

        return Ok(updated);
    }

    // =========================================================================
    // INTERNAL ROUTE FOR AGENT SERVICE (X-Internal-Key FAIL-CLOSED, BLOCKED BY NGINX)
    // =========================================================================

    [HttpGet("api/v1/internal/farmers/{userId:guid}/care-plans/{planId:guid}")]
    public async Task<IActionResult> InternalGetFarmerCarePlan(
        Guid userId,
        Guid planId,
        CancellationToken ct = default)
    {
        var authErr = ValidateInternalKey();
        if (authErr != null) return authErr;

        var plan = await _carePlanService.GetByIdForUserAsync(userId, planId, ct);
        if (plan == null)
        {
            return NotFound(new { detail = "Care plan not found for this user." });
        }

        return Ok(plan);
    }
}
