using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Lavitree.Application.Services;
using Lavitree.Domain.Common;
using Lavitree.Domain.Entities;
using Lavitree.Api.Security;
using Lavitree.Infrastructure.Persistence;

namespace Lavitree.Api.Controllers;

/// <summary>
/// TASK-14: Persistent Chat Memory (STM), Context Compaction Summary & Farmer Profile / Episodic LTM.
/// - Public routes (/api/v1/chat/*): Yêu cầu JWT [Authorize], lọc nghiêm ngặt theo UserId từ claims (chống IDOR).
/// - Internal routes (/api/v1/internal/*): Chỉ dùng nội bộ cho agent-service qua X-Internal-Key (fail-closed)
///   và bị chặn 404 tại nginx.conf ngoài Internet.
/// </summary>
[ApiController]
public class ChatHistoryController : ControllerBase
{
    private readonly LavitreeDbContext _dbContext;
    private readonly IConfiguration _configuration;
    private readonly ILogger<ChatHistoryController> _logger;

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    public ChatHistoryController(
        LavitreeDbContext dbContext,
        IConfiguration configuration,
        ILogger<ChatHistoryController> logger)
    {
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
        InternalApiKeyGuard.Validate(Request, _configuration, _logger, "ChatHistory");

    /// <summary>Khóa theo conversation_id đến hết transaction: ghi lượt và xóa phiên không chen nhau.</summary>
    private Task LockConversationAsync(string conversationId, CancellationToken ct) =>
        _dbContext.Database.ExecuteSqlAsync(
            $"SELECT pg_advisory_xact_lock(hashtextextended({conversationId}, 0))", ct);

    /// <summary>Phiên đã xóa thì mã đó không được dùng lại (kể cả bởi người khác).</summary>
    private Task<bool> IsDeletedConversationAsync(string conversationId, CancellationToken ct) =>
        _dbContext.ChatSessions.AsNoTracking().AnyAsync(s => s.IsDeleted && s.ConversationId == conversationId, ct);

    private static List<string> ParsePrimaryCrops(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new List<string>();
        try
        {
            return JsonSerializer.Deserialize<List<string>>(json) ?? new List<string>();
        }
        catch
        {
            return new List<string>();
        }
    }

    private static object? ParseMetadataJson(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            return JsonSerializer.Deserialize<JsonElement>(json);
        }
        catch
        {
            return null;
        }
    }

    // =========================================================================
    // PUBLIC USER ROUTES (JWT [Authorize] — STRICT OWNER ISOLATION)
    // =========================================================================

    [HttpGet("api/v1/chat/sessions")]
    [Authorize]
    public async Task<IActionResult> ListSessions([FromQuery] int limit = 30, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        var safeLimit = Math.Clamp(limit, 1, 100);
        var now = DateTime.UtcNow;
        var sessions = await _dbContext.ChatSessions
            .AsNoTracking()
            .Where(s => !s.IsDeleted && s.UserId == userId.Value)
            .OrderByDescending(s => s.LastMessageAt)
            .Take(safeLimit)
            .Select(s => new
            {
                conversation_id = s.ConversationId,
                title = s.Title,
                summary = s.Summary,
                disease_code = s.DiseaseCode,
                location = s.Location,
                harvest_days_left = HarvestCountdown.Remaining(s.HarvestDaysLeft, s.LastMessageAt, now),
                turn_count = s.TurnCount,
                created_at = s.CreatedAt,
                updated_at = s.UpdatedAt ?? s.LastMessageAt,
                last_message_at = s.LastMessageAt
            })
            .ToListAsync(ct);

        return Ok(new { total = sessions.Count, items = sessions });
    }

    [HttpGet("api/v1/chat/sessions/{conversationId}")]
    [Authorize]
    public async Task<IActionResult> GetSessionDetail(string conversationId, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        var session = await _dbContext.ChatSessions
            .AsNoTracking()
            .Include(s => s.Messages.Where(m => !m.IsDeleted).OrderBy(m => m.SequenceNumber))
            .FirstOrDefaultAsync(
                s => !s.IsDeleted && s.ConversationId == conversationId && s.UserId == userId.Value,
                ct);

        if (session == null)
        {
            return NotFound(new { detail = "Không tìm thấy phiên hội thoại." });
        }

        return Ok(new
        {
            conversation_id = session.ConversationId,
            title = session.Title,
            summary = session.Summary,
            disease_code = session.DiseaseCode,
            location = session.Location,
            harvest_days_left = HarvestCountdown.Remaining(session.HarvestDaysLeft, session.LastMessageAt, DateTime.UtcNow),
            turn_count = session.TurnCount,
            created_at = session.CreatedAt,
            updated_at = session.UpdatedAt ?? session.LastMessageAt,
            last_message_at = session.LastMessageAt,
            messages = session.Messages.OrderBy(m => m.SequenceNumber).Select(m => new
            {
                id = m.Id,
                role = m.Role,
                content = m.Content,
                metadata = ParseMetadataJson(m.MetadataJson),
                // TASK-71: Core quyết định câu nào có nút gửi chuyên gia (kể cả tin nhắn cũ), web chỉ hiện theo
                expert_review = m.Role == "assistant" ? ExpertReviewEligibility.Decide(m.MetadataJson, m.Content) : null,
                sequence_number = m.SequenceNumber,
                created_at = m.CreatedAt
            })
        });
    }

    [HttpDelete("api/v1/chat/sessions/{conversationId}")]
    [Authorize]
    public async Task<IActionResult> DeleteSession(string conversationId, CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        await using var transaction = await _dbContext.Database.BeginTransactionAsync(ct);
        await LockConversationAsync(conversationId, ct);

        var session = await _dbContext.ChatSessions
            .FirstOrDefaultAsync(
                s => !s.IsDeleted && s.ConversationId == conversationId && s.UserId == userId.Value,
                ct);

        if (session == null)
        {
            return NotFound(new { detail = "Không tìm thấy phiên hội thoại." });
        }

        session.IsDeleted = true;
        await _dbContext.SaveChangesAsync(ct);
        await _dbContext.ChatMessages
            .Where(m => m.ChatSessionId == session.Id && !m.IsDeleted)
            .ExecuteUpdateAsync(set => set
                .SetProperty(m => m.IsDeleted, true)
                .SetProperty(m => m.UpdatedAt, DateTime.UtcNow), ct);
        await transaction.CommitAsync(ct);
        return Ok(new { deleted = true, conversation_id = conversationId });
    }

    [HttpGet("api/v1/chat/profile")]
    [Authorize]
    public async Task<IActionResult> GetMyProfile(CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        var profile = await _dbContext.FarmerProfiles
            .AsNoTracking()
            .FirstOrDefaultAsync(p => !p.IsDeleted && p.UserId == userId.Value, ct);

        if (profile == null)
        {
            return Ok(new
            {
                default_location = (string?)null,
                primary_crops = Array.Empty<string>(),
                is_vietgap = false,
                is_organic = false,
                farm_notes = (string?)null,
                updated_at = (DateTime?)null
            });
        }

        return Ok(new
        {
            default_location = profile.DefaultLocation,
            primary_crops = ParsePrimaryCrops(profile.PrimaryCropsJson),
            is_vietgap = profile.IsVietGap,
            is_organic = profile.IsOrganic,
            farm_notes = profile.FarmNotes,
            updated_at = profile.UpdatedAt ?? profile.CreatedAt
        });
    }

    [HttpPut("api/v1/chat/profile")]
    [Authorize]
    public async Task<IActionResult> UpsertMyProfile(
        [FromBody] UpsertFarmerProfileDto payload,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        var cleanedCrops = (payload.PrimaryCrops ?? new List<string>())
            .Select(c => (c ?? string.Empty).Trim())
            .Where(c => c.Length > 0 && c.Length <= 80)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(20)
            .ToList();

        var location = string.IsNullOrWhiteSpace(payload.DefaultLocation)
            ? null
            : payload.DefaultLocation.Trim()[..Math.Min(payload.DefaultLocation.Trim().Length, 120)];
        var notes = string.IsNullOrWhiteSpace(payload.FarmNotes)
            ? null
            : payload.FarmNotes.Trim()[..Math.Min(payload.FarmNotes.Trim().Length, 500)];

        var profile = await _dbContext.FarmerProfiles
            .FirstOrDefaultAsync(p => !p.IsDeleted && p.UserId == userId.Value, ct);

        if (profile == null)
        {
            profile = new FarmerProfile
            {
                UserId = userId.Value,
                DefaultLocation = location,
                PrimaryCropsJson = JsonSerializer.Serialize(cleanedCrops),
                IsVietGap = payload.IsVietGap,
                IsOrganic = payload.IsOrganic,
                FarmNotes = notes
            };
            _dbContext.FarmerProfiles.Add(profile);
        }
        else
        {
            profile.DefaultLocation = location;
            profile.PrimaryCropsJson = JsonSerializer.Serialize(cleanedCrops);
            profile.IsVietGap = payload.IsVietGap;
            profile.IsOrganic = payload.IsOrganic;
            profile.FarmNotes = notes;
        }

        await _dbContext.SaveChangesAsync(ct);

        return Ok(new
        {
            default_location = profile.DefaultLocation,
            primary_crops = cleanedCrops,
            is_vietgap = profile.IsVietGap,
            is_organic = profile.IsOrganic,
            farm_notes = profile.FarmNotes,
            updated_at = profile.UpdatedAt ?? profile.CreatedAt
        });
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

        var session = await _dbContext.ChatSessions
            .AsNoTracking()
            .FirstOrDefaultAsync(s => !s.IsDeleted && s.ConversationId == conversationId, ct);

        if (session == null)
        {
            if (await IsDeletedConversationAsync(conversationId, ct))
            {
                return StatusCode(StatusCodes.Status410Gone, new { detail = "Conversation was deleted." });
            }
            return NotFound(new { detail = "Session not found." });
        }

        if (userId.HasValue && session.UserId != userId.Value)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                detail = "Conversation belongs to another user."
            });
        }

        var safeLimit = Math.Clamp(recentMessages, 2, 60);
        var messages = await _dbContext.ChatMessages
            .AsNoTracking()
            .Where(m => !m.IsDeleted && m.ChatSessionId == session.Id)
            .OrderByDescending(m => m.SequenceNumber)
            .Take(safeLimit)
            .OrderBy(m => m.SequenceNumber)
            .Select(m => new
            {
                role = m.Role,
                content = m.Content,
                sequence_number = m.SequenceNumber,
                created_at = m.CreatedAt
            })
            .ToListAsync(ct);

        return Ok(new
        {
            conversation_id = session.ConversationId,
            user_id = session.UserId,
            title = session.Title,
            summary = session.Summary,
            disease_code = session.DiseaseCode,
            location = session.Location,
            harvest_days_left = HarvestCountdown.Remaining(session.HarvestDaysLeft, session.LastMessageAt, DateTime.UtcNow),
            turn_count = session.TurnCount,
            messages
        });
    }

    [HttpPost("api/v1/internal/chat/sessions/{conversationId}/turns")]
    public async Task<IActionResult> InternalAppendTurn(
        string conversationId,
        [FromBody] InternalAppendTurnDto payload,
        CancellationToken ct = default)
    {
        var authErr = ValidateInternalKey();
        if (authErr != null) return authErr;

        if (string.IsNullOrWhiteSpace(conversationId) || conversationId.Length > 100)
        {
            return BadRequest(new { detail = "Invalid conversationId." });
        }
        if (payload.UserId == Guid.Empty)
        {
            return BadRequest(new { detail = "user_id is required." });
        }
        if (string.IsNullOrWhiteSpace(payload.UserMessage) || string.IsNullOrWhiteSpace(payload.AgentResponse))
        {
            return BadRequest(new { detail = "user_message and agent_response are required." });
        }

        await using var transaction = await _dbContext.Database.BeginTransactionAsync(ct);
        await LockConversationAsync(conversationId, ct);

        var session = await _dbContext.ChatSessions
            .FirstOrDefaultAsync(s => !s.IsDeleted && s.ConversationId == conversationId, ct);

        if (session == null && await IsDeletedConversationAsync(conversationId, ct))
        {
            return StatusCode(StatusCodes.Status410Gone, new { detail = "Conversation was deleted." });
        }

        if (session != null && session.UserId != payload.UserId)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                detail = "Cannot write to another user's chat session."
            });
        }

        var now = DateTime.UtcNow;
        if (session == null)
        {
            var userExists = await _dbContext.Users.AsNoTracking().AnyAsync(u => u.Id == payload.UserId && !u.IsDeleted, ct);
            if (!userExists)
            {
                return NotFound(new { detail = "User not found." });
            }

            var defaultTitle = string.IsNullOrWhiteSpace(payload.Title)
                ? payload.UserMessage.Trim()[..Math.Min(payload.UserMessage.Trim().Length, 60)]
                : payload.Title.Trim()[..Math.Min(payload.Title.Trim().Length, 200)];

            session = new ChatSession
            {
                ConversationId = conversationId,
                UserId = payload.UserId,
                Title = defaultTitle,
                Summary = payload.Summary,
                DiseaseCode = payload.DiseaseCode,
                Location = payload.Location,
                HarvestDaysLeft = payload.HarvestDaysLeft,
                TurnCount = 0,
                LastMessageAt = now
            };
            _dbContext.ChatSessions.Add(session);
        }
        else
        {
            if (payload.Summary != null) session.Summary = payload.Summary;
            if (!string.IsNullOrWhiteSpace(payload.DiseaseCode)) session.DiseaseCode = payload.DiseaseCode;
            if (!string.IsNullOrWhiteSpace(payload.Location)) session.Location = payload.Location;
            // LastMessageAt là mốc của số ngày: lượt không gửi lại số ngày thì phải trừ dần trước khi dời mốc
            session.HarvestDaysLeft = payload.HarvestDaysLeft
                ?? HarvestCountdown.Remaining(session.HarvestDaysLeft, session.LastMessageAt, now);
            session.LastMessageAt = now;
        }

        var maxSeq = await _dbContext.ChatMessages
            .Where(m => m.ChatSessionId == session.Id)
            .Select(m => (int?)m.SequenceNumber)
            .MaxAsync(ct) ?? 0;

        string? serializedMeta = null;
        if (payload.AssistantMetadata.HasValue && payload.AssistantMetadata.Value.ValueKind != JsonValueKind.Null)
        {
            serializedMeta = payload.AssistantMetadata.Value.GetRawText();
        }

        _dbContext.ChatMessages.Add(new ChatMessage
        {
            ChatSessionId = session.Id,
            Role = "user",
            Content = payload.UserMessage,
            SequenceNumber = maxSeq + 1
        });
        _dbContext.ChatMessages.Add(new ChatMessage
        {
            ChatSessionId = session.Id,
            Role = "assistant",
            Content = payload.AgentResponse,
            MetadataJson = serializedMeta,
            SequenceNumber = maxSeq + 2
        });

        session.TurnCount += 1;
        await _dbContext.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);

        return Ok(new
        {
            conversation_id = session.ConversationId,
            turn_count = session.TurnCount,
            has_summary = !string.IsNullOrWhiteSpace(session.Summary)
        });
    }

    [HttpGet("api/v1/internal/farmers/{userId:guid}/diagnosis-history")]
    public async Task<IActionResult> InternalGetFarmerDiagnosisHistory(
        Guid userId,
        [FromQuery] int limit = 5,
        CancellationToken ct = default)
    {
        var authErr = ValidateInternalKey();
        if (authErr != null) return authErr;

        var safeLimit = Math.Clamp(limit, 1, 10);
        var rawRecords = await _dbContext.DiagnosisRecords
            .AsNoTracking()
            .Include(r => r.Disease)
                .ThenInclude(d => d.Plant)
            .Include(r => r.CarePlan)
            .Where(r => !r.IsDeleted && r.UserId == userId)
            .OrderByDescending(r => r.CreatedAt)
            .Take(safeLimit)
            .Select(r => new
            {
                diagnosis_id = r.Id,
                diagnosed_at = r.CreatedAt,
                class_code = r.Disease.ClassCode,
                disease_name = r.Disease.CommonNameVi,
                plant_name = r.Disease.Plant.Name,
                confidence = Math.Round(r.Confidence, 4),
                is_uncertain = r.IsUncertain,
                has_active_plan = r.CarePlanId.HasValue && (r.CarePlan == null || !r.CarePlan.IsDeleted),
                raw_recovery_status = r.RecoveryStatus,
                notes = r.Notes,
                requires_expert = r.RequiresExpert
            })
            .ToListAsync(ct);

        var records = rawRecords.Select(r => new
        {
            r.diagnosis_id,
            r.diagnosed_at,
            r.class_code,
            r.disease_name,
            r.plant_name,
            r.confidence,
            r.is_uncertain,
            recovery_status = Lavitree.Application.Services.DiagnosisRecoveryRules.NormalizeDisplayRecoveryStatus(
                !string.IsNullOrWhiteSpace(r.class_code) && r.class_code.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase),
                r.has_active_plan,
                r.raw_recovery_status),
            r.notes,
            r.requires_expert
        }).ToList();

        return Ok(new
        {
            user_id = userId,
            total = records.Count,
            records
        });
    }

    [HttpGet("api/v1/internal/farmers/{userId:guid}/profile")]
    public async Task<IActionResult> InternalGetFarmerProfile(Guid userId, CancellationToken ct = default)
    {
        var authErr = ValidateInternalKey();
        if (authErr != null) return authErr;

        var profile = await _dbContext.FarmerProfiles
            .AsNoTracking()
            .FirstOrDefaultAsync(p => !p.IsDeleted && p.UserId == userId, ct);

        if (profile == null)
        {
            return Ok(new
            {
                user_id = userId,
                exists = false,
                default_location = (string?)null,
                primary_crops = Array.Empty<string>(),
                is_vietgap = false,
                is_organic = false,
                farm_notes = (string?)null
            });
        }

        return Ok(new
        {
            user_id = userId,
            exists = true,
            default_location = profile.DefaultLocation,
            primary_crops = ParsePrimaryCrops(profile.PrimaryCropsJson),
            is_vietgap = profile.IsVietGap,
            is_organic = profile.IsOrganic,
            farm_notes = profile.FarmNotes
        });
    }
}

public class UpsertFarmerProfileDto
{
    [JsonPropertyName("default_location")]
    public string? DefaultLocation { get; set; }

    [JsonPropertyName("primary_crops")]
    public List<string>? PrimaryCrops { get; set; }

    [JsonPropertyName("is_vietgap")]
    public bool IsVietGap { get; set; }

    [JsonPropertyName("is_organic")]
    public bool IsOrganic { get; set; }

    [JsonPropertyName("farm_notes")]
    public string? FarmNotes { get; set; }
}

public class InternalAppendTurnDto
{
    [JsonPropertyName("user_id")]
    public Guid UserId { get; set; }

    [JsonPropertyName("user_message")]
    public string UserMessage { get; set; } = string.Empty;

    [JsonPropertyName("agent_response")]
    public string AgentResponse { get; set; } = string.Empty;

    [JsonPropertyName("title")]
    public string? Title { get; set; }

    [JsonPropertyName("summary")]
    public string? Summary { get; set; }

    [JsonPropertyName("disease_code")]
    public string? DiseaseCode { get; set; }

    [JsonPropertyName("location")]
    public string? Location { get; set; }

    [JsonPropertyName("harvest_days_left")]
    public int? HarvestDaysLeft { get; set; }

    [JsonPropertyName("assistant_metadata")]
    public JsonElement? AssistantMetadata { get; set; }
}
