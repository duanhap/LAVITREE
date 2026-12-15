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
using Lavitree.Api.Security;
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
[ConcurrencyConflictFilter]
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

    private IActionResult? ValidateInternalKey() =>
        InternalApiKeyGuard.Validate(Request, _configuration, _logger, "CarePlans");

    private IActionResult MapValidationError(CarePlanValidationException ex) =>
        StatusCode(ex.StatusCode, new
        {
            detail = ex.Message,
            error_code = ex.ErrorCode,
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

    /// <summary>
    /// GET /api/v1/care-plans/{id}/timeline - Dòng thời gian hành trình hồi phục của kế hoạch (TASK-73 Phần 2)
    /// </summary>
    [HttpGet("api/v1/care-plans/{id:guid}/timeline")]
    [Authorize]
    public async Task<IActionResult> GetCarePlanTimeline(Guid id, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        var plan = await _dbContext.CarePlans
            .AsNoTracking()
            .Include(p => p.Plant)
            .Include(p => p.Steps.Where(s => !s.IsDeleted))
                .ThenInclude(s => s.Product)
            .FirstOrDefaultAsync(p => p.Id == id && p.UserId == userId.Value && !p.IsDeleted, ct);

        if (plan == null)
            return NotFound(new { detail = "Không tìm thấy kế hoạch chăm vườn." });

        var diagnoses = await _dbContext.DiagnosisRecords
            .AsNoTracking()
            .Where(r => r.CarePlanId == id && r.UserId == userId.Value && !r.IsDeleted)
            .Include(r => r.Disease)
                .ThenInclude(d => d.Plant)
            .Include(r => r.ExpertDisease)
            .OrderBy(r => r.CreatedAt)
            .ToListAsync(ct);

        var diagIds = diagnoses.Select(d => d.Id).ToList();
        var expertThreads = diagIds.Count == 0
            ? new Dictionary<Guid, Lavitree.Domain.Entities.ExpertThread>()
            : await _dbContext.ExpertThreads
                .AsNoTracking()
                .Where(t => !t.IsDeleted && t.DiagnosisRecordId != null && diagIds.Contains(t.DiagnosisRecordId.Value))
                .Include(t => t.Messages.Where(m => m.Kind == "CONCLUSION"))
                .ToDictionaryAsync(t => t.DiagnosisRecordId!.Value, ct);

        var diagDtos = diagnoses.Select(r =>
        {
            var classCode = r.Disease?.ClassCode ?? string.Empty;
            var isHealthy = classCode.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase);
            var expertDiseaseName = r.ExpertDisease == null
                ? null
                : (!string.IsNullOrWhiteSpace(r.ExpertDisease.CommonNameVi)
                    ? r.ExpertDisease.CommonNameVi
                    : r.ExpertDisease.ClassCode);

            return new
            {
                id = r.Id,
                created_at = r.CreatedAt,
                original_image_url = r.OriginalImageUrl,
                gradcam_image_url = r.GradCamImageUrl,
                plant_name = r.Disease?.Plant?.Name ?? "Cây trồng",
                disease_name = r.Disease?.CommonNameVi ?? classCode,
                class_code = classCode,
                confidence = r.Confidence,
                is_uncertain = r.IsUncertain,
                recovery_status = isHealthy ? null : r.RecoveryStatus,
                notes = r.Notes,
                expert_notes = r.ExpertNotes,
                expert_verdict = r.ExpertVerdict,
                expert_disease_name = expertDiseaseName,
            };
        }).ToList();

        var doneSteps = plan.Steps
            .Where(s => s.Status == "DONE")
            .OrderBy(s => s.DoneAt ?? (s.ScheduledDate.HasValue
                ? s.ScheduledDate.Value.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc)
                : s.CreatedAt))
            .Select(s => new
            {
                id = s.Id,
                title = s.Title,
                step_type = s.StepType,
                scheduled_date = s.ScheduledDate?.ToString("yyyy-MM-dd"),
                done_at = s.DoneAt,
                product_name = s.Product?.Name,
            })
            .ToList();

        var events = new List<object>();

        foreach (var d in diagnoses)
        {
            var classCode = d.Disease?.ClassCode ?? string.Empty;
            var isHealthy = classCode.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase);
            events.Add(new
            {
                kind = "DIAGNOSIS",
                occurred_at = d.CreatedAt,
                sort_key = d.CreatedAt,
                diagnosis_id = (Guid?)d.Id,
                title = d.Disease?.CommonNameVi ?? classCode,
                subtitle = isHealthy ? "Không phát hiện dấu hiệu bệnh" : d.RecoveryStatus,
                image_url = d.OriginalImageUrl,
                gradcam_url = d.GradCamImageUrl,
                class_code = classCode,
                confidence = (float?)d.Confidence,
                recovery_status = isHealthy ? null : d.RecoveryStatus,
            });

            if (d.ExpertReviewedAt.HasValue || !string.IsNullOrWhiteSpace(d.ExpertNotes))
            {
                var at = d.ExpertReviewedAt ?? d.CreatedAt;
                events.Add(new
                {
                    kind = "EXPERT_CONCLUSION",
                    occurred_at = at,
                    sort_key = at,
                    diagnosis_id = (Guid?)d.Id,
                    title = "Kết luận của chuyên gia",
                    subtitle = d.ExpertNotes ?? (d.ExpertDisease?.CommonNameVi ?? "Đã xem ca khám"),
                    image_url = (string?)null,
                    gradcam_url = (string?)null,
                    class_code = d.ExpertDisease?.ClassCode,
                    confidence = (float?)null,
                    recovery_status = (string?)null,
                });
            }
            else if (expertThreads.TryGetValue(d.Id, out var thread))
            {
                var conclusionMsg = thread.Messages.OrderByDescending(m => m.CreatedAt).FirstOrDefault();
                if (conclusionMsg != null)
                {
                    events.Add(new
                    {
                        kind = "EXPERT_CONCLUSION",
                        occurred_at = conclusionMsg.CreatedAt,
                        sort_key = conclusionMsg.CreatedAt,
                        diagnosis_id = (Guid?)d.Id,
                        title = "Kết luận của chuyên gia",
                        subtitle = conclusionMsg.Body,
                        image_url = (string?)null,
                        gradcam_url = (string?)null,
                        class_code = (string?)null,
                        confidence = (float?)null,
                        recovery_status = (string?)null,
                    });
                }
            }
        }

        foreach (var s in doneSteps)
        {
            var at = s.done_at ?? (DateTime.TryParse(s.scheduled_date, out var parsed)
                ? DateTime.SpecifyKind(parsed, DateTimeKind.Utc)
                : DateTime.UtcNow);
            events.Add(new
            {
                kind = "STEP_DONE",
                occurred_at = at,
                sort_key = at,
                diagnosis_id = (Guid?)null,
                title = s.title,
                subtitle = s.product_name != null ? $"Đã hoàn thành · {s.product_name}" : "Đã hoàn thành",
                image_url = (string?)null,
                gradcam_url = (string?)null,
                class_code = (string?)null,
                confidence = (float?)null,
                recovery_status = (string?)null,
            });
        }

        if (plan.HarvestDate.HasValue)
        {
            var harvestDt = plan.HarvestDate.Value.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            events.Add(new
            {
                kind = "HARVEST_MILESTONE",
                occurred_at = harvestDt,
                sort_key = harvestDt,
                diagnosis_id = (Guid?)null,
                title = "Dự kiến thu hoạch",
                subtitle = plan.HarvestDate.Value.ToString("dd/MM/yyyy"),
                image_url = (string?)null,
                gradcam_url = (string?)null,
                class_code = (string?)null,
                confidence = (float?)null,
                recovery_status = (string?)null,
            });
        }

        var orderedEvents = events
            .OrderBy(e => ((dynamic)e).sort_key)
            .ToList();

        return Ok(new
        {
            plan_id = plan.Id,
            plan_title = plan.Title,
            plant_id = plan.PlantId,
            plant_name = plan.Plant?.Name,
            harvest_date = plan.HarvestDate?.ToString("yyyy-MM-dd"),
            diagnoses = diagDtos,
            completed_steps = doneSteps,
            events = orderedEvents,
        });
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
    // TASK-39: PROPOSALS & REVISIONS (USER JWT — STRICT OWNER ISOLATION)
    // =========================================================================

    [HttpGet("api/v1/care-plans/proposals")]
    [Authorize]
    public async Task<IActionResult> ListMyProposals(
        [FromQuery] string? status = "PENDING",
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        var items = await _carePlanService.ListProposalsForUserAsync(userId.Value, status, ct);
        return Ok(new { total = items.Count, items });
    }

    [HttpPost("api/v1/care-plan-proposals/{id:guid}/apply")]
    [Authorize]
    [EnableRateLimiting("care_plan_policy")]
    public async Task<IActionResult> ApplyProposal(Guid id, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        try
        {
            var result = await _carePlanService.ApplyProposalAsync(userId.Value, id, ct);
            if (result == null)
                return NotFound(new { detail = "Không tìm thấy đề xuất thay đổi kế hoạch." });
            return Ok(result);
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
        catch (DbUpdateConcurrencyException)
        {
            return Conflict(new
            {
                detail = "Kế hoạch hoặc đề xuất vừa thay đổi đồng thời. Vui lòng tải lại trước khi áp dụng.",
                error_code = "PLAN_CONFLICT"
            });
        }
    }

    [HttpPost("api/v1/care-plan-proposals/{id:guid}/dismiss")]
    [Authorize]
    [EnableRateLimiting("care_plan_policy")]
    public async Task<IActionResult> DismissProposal(Guid id, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        try
        {
            var result = await _carePlanService.DismissProposalAsync(userId.Value, id, ct);
            if (result == null)
                return NotFound(new { detail = "Không tìm thấy đề xuất thay đổi kế hoạch." });
            return Ok(result);
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }

    [HttpGet("api/v1/care-plans/{id:guid}/revisions")]
    [Authorize]
    public async Task<IActionResult> ListPlanRevisions(Guid id, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        var items = await _carePlanService.ListRevisionsForPlanAsync(userId.Value, id, ct);
        if (items == null)
            return NotFound(new { detail = "Không tìm thấy kế hoạch chăm vườn." });

        return Ok(new { total = items.Count, items });
    }

    [HttpPost("api/v1/care-plans/{id:guid}/revisions/{revisionId:guid}/undo")]
    [Authorize]
    [EnableRateLimiting("care_plan_policy")]
    public async Task<IActionResult> UndoRevision(
        Guid id,
        Guid revisionId,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        try
        {
            var ownsPlan = await _dbContext.CarePlans
                .AsNoTracking()
                .AnyAsync(p => p.Id == id && p.UserId == userId.Value, ct);
            if (!ownsPlan)
                return NotFound(new { detail = "Không tìm thấy kế hoạch chăm vườn." });

            var revExists = await _dbContext.CarePlanRevisions
                .AsNoTracking()
                .AnyAsync(r => r.Id == revisionId && r.CarePlanId == id && r.UserId == userId.Value && !r.IsDeleted, ct);
            if (!revExists)
                return NotFound(new { detail = "Không tìm thấy lịch sử sửa đổi cần hoàn tác." });

            var updated = await _carePlanService.UndoRevisionAsync(userId.Value, id, revisionId, ct);
            return Ok(new { undone = true, plan = updated });
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }

    // =========================================================================
    // INTERNAL ROUTES FOR AGENT SERVICE (X-Internal-Key FAIL-CLOSED, BLOCKED BY NGINX)
    // =========================================================================

    [HttpGet("api/v1/internal/farmers/{userId:guid}/care-plans")]
    public async Task<IActionResult> InternalListFarmerCarePlans(
        Guid userId,
        [FromQuery] string? status = "ACTIVE",
        CancellationToken ct = default)
    {
        var authErr = ValidateInternalKey();
        if (authErr != null) return authErr;

        try
        {
            var items = await _carePlanService.ListSummariesForUserAsync(userId, status, ct);
            return Ok(new { total = items.Count, items });
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }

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

    [HttpPost("api/v1/internal/farmers/{userId:guid}/care-plans/{planId:guid}/agent-edits")]
    public async Task<IActionResult> InternalAgentEditCarePlan(
        Guid userId,
        Guid planId,
        [FromBody] AgentCarePlanEditRequest payload,
        CancellationToken ct = default)
    {
        var authErr = ValidateInternalKey();
        if (authErr != null) return authErr;

        try
        {
            var result = await _carePlanService.ApplyAgentDirectEditsAsync(userId, planId, payload, ct);
            if (result == null)
                return NotFound(new { detail = "Care plan not found for this user." });
            return Ok(result);
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }

    [HttpPost("api/v1/internal/farmers/{userId:guid}/care-plan-proposals")]
    public async Task<IActionResult> InternalCreateCarePlanProposal(
        Guid userId,
        [FromBody] CreateCarePlanProposalRequest payload,
        CancellationToken ct = default)
    {
        var authErr = ValidateInternalKey();
        if (authErr != null) return authErr;

        try
        {
            var result = await _carePlanService.CreateProposalAsync(userId, payload, ct);
            if (result == null)
                return NotFound(new { detail = "Care plan not found for this user." });
            return Created($"/api/v1/care-plan-proposals/{result.Id}", result);
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }

    // =========================================================================
    // TASK-49: BỘ LẬP LỊCH (CÀI ĐẶT NGÀY BẬN, XEM TRƯỚC, ÁP DỤNG, ĐỀ XUẤT QUA LAVI)
    // =========================================================================

    [HttpGet("api/v1/care-schedule/preferences")]
    [Authorize]
    public async Task<IActionResult> GetSchedulePreferences(CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        return Ok(await _carePlanService.GetSchedulePreferencesAsync(userId.Value, ct));
    }

    [HttpPut("api/v1/care-schedule/preferences")]
    [Authorize]
    [EnableRateLimiting("care_plan_policy")]
    public async Task<IActionResult> SaveSchedulePreferences(
        [FromBody] CareSchedulePreferencesDto payload,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        try
        {
            return Ok(await _carePlanService.SaveSchedulePreferencesAsync(userId.Value, payload, ct));
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }

    /// <summary>
    /// TASK-70: lịch chung. Bước của mọi kế hoạch đang chạy trong khoảng ngày (tối đa 92 ngày) và dự báo theo buổi
    /// gom theo địa điểm. Chỉ đọc. plan_id của người khác (hoặc không còn chạy) trả 404.
    /// weather_location: chỉ lấy dự báo của địa điểm đó (trang Tài khoản đang lọc một địa điểm), không bị giới hạn 5 địa điểm.
    /// </summary>
    [HttpGet("api/v1/care-plans/calendar")]
    [Authorize]
    [EnableRateLimiting("care_calendar_read_policy")]
    public async Task<IActionResult> GetCalendar(
        [FromQuery] DateOnly from,
        [FromQuery] DateOnly to,
        [FromQuery(Name = "plan_id")] Guid? planId,
        [FromQuery(Name = "weather_location")] string? weatherLocation,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        try
        {
            var calendar = await _carePlanService.GetCalendarAsync(userId.Value, from, to, planId, ct, weatherLocation?.Length > 200 ? weatherLocation[..200] : weatherLocation);
            if (calendar == null) return NotFound(new { detail = "Không tìm thấy kế hoạch chăm vườn." });
            return Ok(calendar);
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }

    /// <summary>Thời tiết buổi sáng / chiều từng ngày cho lịch tuần (chỉ đọc). Kế hoạch của người khác trả 404.</summary>
    [HttpGet("api/v1/care-plans/{id:guid}/weather-slots")]
    [Authorize]
    public async Task<IActionResult> GetWeatherSlots(Guid id, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        var weather = await _carePlanService.GetPlanWeatherAsync(userId.Value, id, ct);
        if (weather == null) return NotFound(new { detail = "Không tìm thấy kế hoạch chăm vườn." });
        return Ok(weather);
    }

    /// <summary>
    /// TASK-69: kết quả kiểm tra lại mưa cho các bước phun 3 ngày tới của chính người dùng (chỉ tính, không ghi),
    /// kèm mọi thẻ dời vì mưa đang chờ trên tất cả kế hoạch. Web: khung "Dời lịch vì dự báo mưa" dùng lại được ở nhiều trang.
    /// </summary>
    [HttpGet("api/v1/care-plans/rain-recheck")]
    [Authorize]
    [EnableRateLimiting("care_calendar_read_policy")]
    public async Task<IActionResult> GetRainRecheck(CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        var result = await _carePlanService.RunRainRecheckAsync(userId.Value, write: false, ct);
        result.Pending = await _carePlanService.ListPendingRainRechecksAsync(userId.Value, ct);
        return Ok(result);
    }

    /// <summary>
    /// TASK-69: chạy ngay kiểm tra lại mưa cho chính người dùng (giống lần chạy 6 giờ sáng): tạo thẻ đề xuất dời,
    /// không bao giờ tự dời bước. Chống trùng theo bước + ngày cũ + ngày mới.
    /// </summary>
    [HttpPost("api/v1/care-plans/rain-recheck")]
    [Authorize]
    [EnableRateLimiting("care_schedule_preview_policy")]
    public async Task<IActionResult> RunRainRecheck(CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        return Ok(await _carePlanService.RunRainRecheckAsync(userId.Value, write: true, ct));
    }

    /// <summary>Bản nháp lịch: không ghi DB.</summary>
    [HttpPost("api/v1/care-plans/{id:guid}/schedule-preview")]
    [Authorize]
    [EnableRateLimiting("care_schedule_preview_policy")]
    public async Task<IActionResult> PreviewSchedule(
        Guid id,
        [FromBody] SchedulePreviewRequest payload,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        try
        {
            var preview = await _carePlanService.PreviewScheduleAsync(userId.Value, id, payload, ct);
            if (preview == null) return NotFound(new { detail = "Không tìm thấy kế hoạch chăm vườn." });
            return Ok(preview);
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }

    /// <summary>Server tính lại bản nháp; khác bản đã xem thì 409 SCHEDULE_STALE kèm bản nháp mới.</summary>
    [HttpPost("api/v1/care-plans/{id:guid}/schedule-apply")]
    [Authorize]
    [EnableRateLimiting("care_plan_policy")]
    public async Task<IActionResult> ApplySchedule(
        Guid id,
        [FromBody] ScheduleApplyRequest payload,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        try
        {
            var result = await _carePlanService.ApplyScheduleAsync(userId.Value, id, payload, ct);
            if (result == null) return NotFound(new { detail = "Không tìm thấy kế hoạch chăm vườn." });
            return Ok(result);
        }
        catch (ScheduleStaleException ex)
        {
            return Conflict(new { detail = ex.Message, error_code = "SCHEDULE_STALE", preview = ex.Preview });
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
        catch (DbUpdateConcurrencyException)
        {
            return Conflict(new
            {
                detail = "Kế hoạch vừa được cập nhật ở cửa sổ khác. Vui lòng tải lại trước khi áp dụng.",
                error_code = "PLAN_CONFLICT"
            });
        }
    }

    /// <summary>Agent: tạo bản nháp lịch và lưu thành thẻ đề xuất nhóm B. userId lấy từ ContextVar phía Agent.</summary>
    [HttpPost("api/v1/internal/farmers/{userId:guid}/care-plans/{planId:guid}/schedule-proposals")]
    public async Task<IActionResult> InternalCreateScheduleProposal(
        Guid userId,
        Guid planId,
        [FromBody] InternalScheduleProposalRequest payload,
        CancellationToken ct = default)
    {
        var authErr = ValidateInternalKey();
        if (authErr != null) return authErr;
        try
        {
            var result = await _carePlanService.CreateScheduleProposalAsync(userId, planId, payload, ct);
            if (result == null) return NotFound(new { detail = "Care plan not found for this user." });
            return result.Proposal == null ? Ok(result) : Created($"/api/v1/care-plan-proposals/{result.Proposal.Id}", result);
        }
        catch (CarePlanValidationException ex)
        {
            return MapValidationError(ex);
        }
    }
}
