using System;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Lavitree.Api.Security;
using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;

namespace Lavitree.Api.Controllers;

/// <summary>
/// TASK-14: Persistent Chat Memory (STM), Context Compaction Summary & Farmer Profile / Episodic LTM.
/// - Public routes (/api/v1/chat/*): Yêu cầu JWT [Authorize], lọc nghiêm ngặt theo UserId từ claims (chống IDOR).
/// - Internal routes (/api/v1/internal/*): Chỉ dùng nội bộ cho agent-service qua X-Internal-Key (fail-closed)
///   và bị chặn 404 tại nginx.conf ngoài Internet.
/// Nghiệp vụ nằm ở IChatHistoryService; controller chỉ xác thực và đổi kết quả thành mã HTTP.
/// </summary>
[ApiController]
public class ChatHistoryController : ControllerBase
{
    private readonly IChatHistoryService _chatHistory;
    private readonly IConfiguration _configuration;
    private readonly ILogger<ChatHistoryController> _logger;

    public ChatHistoryController(
        IChatHistoryService chatHistory,
        IConfiguration configuration,
        ILogger<ChatHistoryController> logger)
    {
        _chatHistory = chatHistory;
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
        InternalApiKeyGuard.Validate(Request, _configuration, _logger, "ChatHistory");

    private IActionResult UnknownAccount() => Unauthorized(new { detail = "Không xác định được tài khoản." });

    private IActionResult ToActionResult<T>(ServiceResult<T> result) where T : class => result.Status switch
    {
        ServiceStatus.Ok => Ok(result.Value),
        ServiceStatus.NotFound => NotFound(new { detail = result.Detail }),
        ServiceStatus.Gone => StatusCode(StatusCodes.Status410Gone, new { detail = result.Detail }),
        ServiceStatus.Forbidden => StatusCode(StatusCodes.Status403Forbidden, new { detail = result.Detail }),
        _ => BadRequest(new { detail = result.Detail })
    };

    // =========================================================================
    // PUBLIC USER ROUTES (JWT [Authorize] — STRICT OWNER ISOLATION)
    // =========================================================================

    [HttpGet("api/v1/chat/sessions")]
    [Authorize]
    public async Task<IActionResult> ListSessions([FromQuery] int limit = 30, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return UnknownAccount();

        return Ok(await _chatHistory.ListSessionsAsync(userId.Value, limit, ct));
    }

    [HttpGet("api/v1/chat/sessions/{conversationId}")]
    [Authorize]
    public async Task<IActionResult> GetSessionDetail(string conversationId, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return UnknownAccount();

        return ToActionResult(await _chatHistory.GetSessionAsync(userId.Value, conversationId, ct));
    }

    [HttpDelete("api/v1/chat/sessions/{conversationId}")]
    [Authorize]
    public async Task<IActionResult> DeleteSession(string conversationId, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return UnknownAccount();

        return ToActionResult(await _chatHistory.DeleteSessionAsync(userId.Value, conversationId, ct));
    }

    [HttpGet("api/v1/chat/profile")]
    [Authorize]
    public async Task<IActionResult> GetMyProfile(CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return UnknownAccount();

        return Ok(await _chatHistory.GetProfileAsync(userId.Value, ct));
    }

    [HttpPut("api/v1/chat/profile")]
    [Authorize]
    public async Task<IActionResult> UpsertMyProfile(
        [FromBody] UpsertFarmerProfileDto payload,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return UnknownAccount();

        return Ok(await _chatHistory.UpsertProfileAsync(userId.Value, payload, ct));
    }

    // =========================================================================
    // INTERNAL AGENT-SERVICE ROUTES (X-Internal-Key, BLOCKED AT NGINX)
    // =========================================================================

    [HttpGet("api/v1/internal/chat/sessions/{conversationId}")]
    public async Task<IActionResult> InternalGetSession(
        string conversationId,
        [FromQuery] Guid? userId = null,
        [FromQuery] int recentMessages = 20,
        CancellationToken ct = default)
    {
        var authErr = ValidateInternalKey();
        if (authErr != null) return authErr;

        return ToActionResult(await _chatHistory.GetSessionForAgentAsync(conversationId, userId, recentMessages, ct));
    }

    [HttpPost("api/v1/internal/chat/sessions/{conversationId}/turns")]
    public async Task<IActionResult> InternalAppendTurn(
        string conversationId,
        [FromBody] InternalAppendTurnDto payload,
        CancellationToken ct = default)
    {
        var authErr = ValidateInternalKey();
        if (authErr != null) return authErr;

        return ToActionResult(await _chatHistory.AppendTurnAsync(conversationId, payload, ct));
    }

    [HttpGet("api/v1/internal/farmers/{userId:guid}/diagnosis-history")]
    public async Task<IActionResult> InternalGetFarmerDiagnosisHistory(
        Guid userId,
        [FromQuery] int limit = 5,
        CancellationToken ct = default)
    {
        var authErr = ValidateInternalKey();
        if (authErr != null) return authErr;

        return Ok(await _chatHistory.GetDiagnosisHistoryAsync(userId, limit, ct));
    }

    [HttpGet("api/v1/internal/farmers/{userId:guid}/profile")]
    public async Task<IActionResult> InternalGetFarmerProfile(Guid userId, CancellationToken ct = default)
    {
        var authErr = ValidateInternalKey();
        if (authErr != null) return authErr;

        return Ok(await _chatHistory.GetProfileForAgentAsync(userId, ct));
    }
}
