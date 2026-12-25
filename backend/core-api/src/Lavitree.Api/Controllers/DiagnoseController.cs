using System.Security.Claims;
using Lavitree.Api.Security;
using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Lavitree.Api.Controllers;

[ApiController]
[Route("api/v1/[controller]")]
public class DiagnoseController : ControllerBase
{
    private readonly IDiagnosisService _diagnosisService;

    public DiagnoseController(IDiagnosisService diagnosisService)
    {
        _diagnosisService = diagnosisService;
    }

    /// <summary>
    /// POST /api/v1/diagnose - Khám lá toàn trình khép kín (SSOT: api-contracts.md Mục 3.1)
    /// </summary>
    [HttpPost]
    [Route("")]
    [EnableRateLimiting("diagnose_policy")]
    [RequestSizeLimit(DiagnosisService.MaxFileSize)]
    [ProducesResponseType(typeof(DiagnoseResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> DiagnoseLeaf(
        [FromForm] IFormFile? image,
        [FromForm] string? notes,
        CancellationToken cancellationToken,
        [FromForm(Name = "harvest_days_left")] int? harvestDaysLeft = null,
        [FromForm(Name = "care_plan_id")] Guid? carePlanId = null,
        [FromForm(Name = "plant")] string? plant = null)
    {
        var isAuthenticated = User.Identity?.IsAuthenticated == true;

        // Client gửi Bearer Token nhưng không hợp lệ hoặc đã hết hạn: trả về 401 chứ không âm thầm coi là Guest.
        // Không ghi VisionInferenceLog: lỗi xác thực, request chưa phải một lượt nhận diện.
        if (!isAuthenticated && HasBearerToken())
        {
            return Unauthorized(new { detail = "Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại." });
        }

        // Fix IDOR: userId chỉ lấy từ JWT, không nhận từ form-data
        var userId = isAuthenticated ? GetUserId() : null;
        var input = image == null ? null : new DiagnosisImage(image.FileName, image.Length, image.OpenReadStream);
        return ToActionResult(await _diagnosisService.DiagnoseAsync(input, notes, userId, harvestDaysLeft, carePlanId, cancellationToken, plant));
    }

    /// <summary>
    /// GET /api/v1/diagnose/class-guide/{classCode} - cách chữa của một mã bệnh và cùng bệnh trên cây khác.
    /// UAT 20/12 lỗi 5: máy nhận đúng bệnh mà sai cây, người dùng chọn lại cây ở trang kết quả. Chỉ đọc danh mục, khách cũng xem được.
    /// </summary>
    [HttpGet("class-guide/{classCode}")]
    [ProducesResponseType(typeof(ClassGuideDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetClassGuide(
        string classCode,
        CancellationToken cancellationToken,
        [FromQuery(Name = "harvest_days_left")] int? harvestDaysLeft = null)
    {
        if (string.IsNullOrWhiteSpace(classCode) || classCode.Length > 100)
            return BadRequest(new { detail = "Mã bệnh không hợp lệ." });
        return ToActionResult(await _diagnosisService.GetClassGuideAsync(classCode.Trim(), harvestDaysLeft, cancellationToken));
    }

    /// <summary>
    /// GET /api/v1/diagnose/history - Lịch sử khám bệnh cá nhân (SSOT: api-contracts.md Mục 3.2)
    /// </summary>
    [HttpGet("history")]
    [Authorize]
    [ProducesResponseType(typeof(DiagnosisHistoryResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> GetHistory(
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 10,
        CancellationToken cancellationToken = default)
    {
        if (GetUserId() is not { } userId) return InvalidTokenIdentity();

        return Ok(await _diagnosisService.GetHistoryAsync(userId, page, pageSize, cancellationToken));
    }

    /// <summary>
    /// GET /api/v1/diagnose/history/{id} - Chi tiết hồ sơ khám bệnh cá nhân (SSOT: screens.md W-08 &amp; BUG-17)
    /// </summary>
    [HttpGet("history/{id:guid}")]
    [Authorize]
    [ProducesResponseType(typeof(DiagnoseResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetHistoryDetail(
        Guid id,
        CancellationToken cancellationToken,
        [FromQuery(Name = "harvest_days_left")] int? harvestDaysLeft = null)
    {
        if (GetUserId() is not { } userId) return InvalidTokenIdentity();

        var isAdmin = string.Equals(User.FindFirst(ClaimTypes.Role)?.Value, "ADMIN", StringComparison.OrdinalIgnoreCase);
        return ToActionResult(await _diagnosisService.GetHistoryDetailAsync(id, userId, isAdmin, harvestDaysLeft, cancellationToken));
    }

    /// <summary>
    /// PATCH /api/v1/diagnose/history/{id}/recovery - Gắn/gỡ kế hoạch & cập nhật tình trạng hồi phục do người dùng chọn (TASK-73 Phần 2)
    /// </summary>
    [HttpPatch("history/{id:guid}/recovery")]
    [Authorize]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> UpdateHistoryRecovery(
        Guid id,
        [FromBody] UpdateDiagnosisRecoveryRequestDto dto,
        CancellationToken cancellationToken)
    {
        if (GetUserId() is not { } userId) return InvalidTokenIdentity();

        return ToActionResult(await _diagnosisService.UpdateRecoveryAsync(id, userId, dto, cancellationToken));
    }

    /// <summary>
    /// POST /api/v1/diagnose/{id}/request-expert
    /// Chuyển ca bệnh khó cho Chuyên gia / Bác sĩ Cây trồng (SSOT: api-contracts.md Mục 3.8)
    /// </summary>
    [HttpPost("{id:guid}/request-expert")]
    [Authorize]
    public async Task<IActionResult> RequestExpert(Guid id, [FromBody] RequestExpertDto dto, CancellationToken cancellationToken) =>
        ToActionResult(await _diagnosisService.RequestExpertAsync(id, GetUserId(), User.IsAdmin(), dto, cancellationToken));

    /// <summary>
    /// GET /api/v1/diagnose/escalations
    /// Danh sách ca bệnh cần chuyên gia thẩm định (Admin / Bác sĩ Cây trồng)
    /// </summary>
    [HttpGet("escalations")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> GetEscalations(
        [FromQuery(Name = "predicted_class")] string? predictedClass,
        [FromQuery(Name = "expert_disease_id")] int? expertDiseaseId,
        [FromQuery(Name = "verdict")] string? verdict,
        CancellationToken cancellationToken,
        [FromQuery(Name = "id")] Guid? id = null) =>
        Ok(await _diagnosisService.GetEscalationsAsync(predictedClass, expertDiseaseId, verdict, id, cancellationToken));

    /// <summary>
    /// PATCH /api/v1/diagnose/{id}/expert-review
    /// Chuyên gia phản hồi hướng dẫn xử lý và kết luận ca bệnh
    /// </summary>
    [HttpPatch("{id:guid}/expert-review")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> ReviewEscalation(Guid id, [FromBody] ExpertReviewDto dto, CancellationToken cancellationToken)
    {
        var result = await _diagnosisService.ReviewAsync(id, GetUserId(), dto, cancellationToken);
        // Chuyên gia khác đang giữ ca: trả 409 kèm tên để giao diện hỏi "nhận lại ca?" rồi gửi lại với take_over=true
        if (result.Status == ServiceStatus.Conflict && result.Value?.AssignedExpertName is { } holder)
            return Conflict(new { code = ExpertThreadRules.AssignedToOtherCode, assigned_expert_name = holder, detail = result.Detail });
        return ToActionResult(result);
    }

    private Guid? GetUserId()
    {
        var subject = User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? User.FindFirst("sub")?.Value;
        return Guid.TryParse(subject, out var userId) ? userId : null;
    }

    private bool HasBearerToken()
    {
        const string scheme = "Bearer ";
        var header = Request.Headers.Authorization.ToString();
        return header.StartsWith(scheme, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(header[scheme.Length..]);
    }

    private UnauthorizedObjectResult InvalidTokenIdentity() =>
        Unauthorized(new { detail = "Định danh người dùng trong token không hợp lệ." });

    private IActionResult ToActionResult<T>(ServiceResult<T> result) where T : class
    {
        var error = new { detail = result.Detail };
        return result.Status switch
        {
            ServiceStatus.Ok => Ok(result.Value),
            ServiceStatus.Invalid => BadRequest(error),
            ServiceStatus.Forbidden => Forbid(),
            ServiceStatus.NotFound => NotFound(error),
            ServiceStatus.Unprocessable => UnprocessableEntity(error),
            ServiceStatus.UpstreamUnavailable => StatusCode(StatusCodes.Status502BadGateway, error),
            ServiceStatus.StorageUnavailable => StatusCode(StatusCodes.Status503ServiceUnavailable, error),
            _ => throw new InvalidOperationException($"ServiceStatus chưa có mã HTTP tương ứng: {result.Status}")
        };
    }
}
