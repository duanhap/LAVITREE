using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Lavitree.Api.Security;
using Lavitree.Domain.Common;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;

namespace Lavitree.Api.Controllers;

/// <summary>
/// TASK-36 & TASK-37 (DAY27): Luồng phê duyệt phác đồ dự kiến của Trợ lý AI Lavi bởi Kỹ sư nông nghiệp (HITL + Audit Trail).
/// - Farmer: Chỉ gửi (conversation_id, trace_id, farmer_notes); Server tự đối chiếu ChatSessions & ChatMessages đã lưu
///   để lấy DraftAnswer, UserQuestion, DiseaseCode, HarvestDaysLeft, Location (chống giả mạo nội dung/PHI — BUG-301).
/// - Idempotent atomic bằng Unique Index (UserId, ConversationId, TraceId) + xử lý 23505 (BUG-302).
/// - Chống duyệt đè & ghi đè Audit Trail bằng kiểm tra Status == PENDING + PostgreSQL xmin concurrency token (NIT-304).
/// - Rate limit 10 phiếu/10 phút/user + giới hạn tối đa 20 phiếu PENDING/user (NIT-306).
/// </summary>
[ApiController]
[Route("api/v1/plan-approvals")]
public class PlanApprovalsController : ControllerBase
{
    private const int MaxPendingApprovalsPerUser = 20;
    private const string DraftRecommendationTag = "[DRAFT_RECOMMENDATION]";

    private readonly LavitreeDbContext _dbContext;

    private static readonly HashSet<string> ValidReviewStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "APPROVED", "MODIFIED", "REJECTED"
    };

    public PlanApprovalsController(LavitreeDbContext dbContext)
    {
        _dbContext = dbContext;
    }

    private Guid? GetAuthenticatedUserId()
    {
        var sub = User.FindFirst(ClaimTypes.NameIdentifier)?.Value
            ?? User.FindFirst("sub")?.Value;
        return Guid.TryParse(sub, out var guid) ? guid : null;
    }

    private static List<AuditEntryDto> ParseAuditLog(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new List<AuditEntryDto>();
        try
        {
            return JsonSerializer.Deserialize<List<AuditEntryDto>>(json) ?? new List<AuditEntryDto>();
        }
        catch
        {
            return new List<AuditEntryDto>();
        }
    }

    private static bool TryReadMessageMetadata(
        string? metadataJson,
        out string? traceId,
        out string? diseaseCode,
        out string? location,
        out bool hasHarvestDays,
        out int? harvestDaysLeft,
        out bool isDraftMetadata)
    {
        traceId = null;
        diseaseCode = null;
        location = null;
        hasHarvestDays = false;
        harvestDaysLeft = null;
        isDraftMetadata = false;

        if (string.IsNullOrWhiteSpace(metadataJson)) return false;

        try
        {
            using var doc = JsonDocument.Parse(metadataJson);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return false;

            if (root.TryGetProperty("trace_id", out var t) && t.ValueKind == JsonValueKind.String)
                traceId = t.GetString()?.Trim();

            if (root.TryGetProperty("disease_code", out var d) && d.ValueKind == JsonValueKind.String)
                diseaseCode = d.GetString()?.Trim();

            if (root.TryGetProperty("location", out var l) && l.ValueKind == JsonValueKind.String)
                location = l.GetString()?.Trim();

            if (root.TryGetProperty("harvest_days_left", out var h))
            {
                hasHarvestDays = true;
                if (h.ValueKind == JsonValueKind.Number && h.TryGetInt32(out var days))
                    harvestDaysLeft = days;
                else
                    harvestDaysLeft = null;
            }

            if (root.TryGetProperty("is_draft_recommendation", out var draft)
                && draft.ValueKind == JsonValueKind.True)
            {
                isDraftMetadata = true;
            }

            return true;
        }
        catch
        {
            return false;
        }
    }

    private static bool IsUniqueConstraintViolation(DbUpdateException ex)
    {
        var inner = ex.InnerException;
        while (inner != null)
        {
            var sqlStateProp = inner.GetType().GetProperty("SqlState");
            if (sqlStateProp?.GetValue(inner) is string sqlState && sqlState == "23505")
                return true;
            inner = inner.InnerException;
        }
        return false;
    }

    private static object MapApprovalResponse(ChatPlanApproval a, string? farmerName = null, string? farmerPhone = null, string? diseaseNameVi = null) => new
    {
        id = a.Id,
        user_id = a.UserId,
        farmer_name = farmerName,
        farmer_phone = farmerPhone,
        conversation_id = a.ConversationId,
        trace_id = a.TraceId,
        disease_code = a.DiseaseCode,
        disease_name_vi = diseaseNameVi,
        harvest_days_left = a.HarvestDaysLeft,
        location = a.Location,
        user_question = a.UserQuestion,
        draft_answer = a.DraftAnswer,
        farmer_notes = a.FarmerNotes,
        status = a.Status,
        reviewer_notes = a.ReviewerNotes,
        revised_answer = a.RevisedAnswer,
        reviewed_by_name = a.ReviewedByName,
        reviewed_at = a.ReviewedAt,
        audit_log = ParseAuditLog(a.AuditLogJson),
        created_at = a.CreatedAt,
        updated_at = a.UpdatedAt ?? a.CreatedAt
    };

    /// <summary>
    /// POST /api/v1/plan-approvals — Nông dân gửi phác đồ dự kiến của Lavi lên Kỹ sư xác nhận.
    /// Chỉ tin (conversation_id, trace_id, farmer_notes); nội dung phác đồ và ngữ cảnh PHI lấy hoàn toàn từ ChatSessions/ChatMessages đã lưu.
    /// </summary>
    [HttpPost]
    [Authorize]
    [EnableRateLimiting("plan_approval_policy")]
    public async Task<IActionResult> SubmitPlanApproval(
        [FromBody] SubmitPlanApprovalDto payload,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        var convId = (payload.ConversationId ?? string.Empty).Trim();
        var traceId = (payload.TraceId ?? string.Empty).Trim();

        if (string.IsNullOrWhiteSpace(convId) || convId.Length > 100)
            return BadRequest(new { detail = "Thiếu mã phiên hội thoại hợp lệ." });
        if (string.IsNullOrWhiteSpace(traceId) || traceId.Length > 100)
            return BadRequest(new { detail = "Thiếu mã trace_id của câu trả lời cần xác nhận." });

        // 1. Đối chiếu phiên hội thoại thuộc chính UserId lấy từ JWT — không tồn tại hoặc của người khác đều trả 404 (chống dò mã phiên)
        var session = await _dbContext.ChatSessions
            .AsNoTracking()
            .Include(s => s.Messages)
            .FirstOrDefaultAsync(s => !s.IsDeleted && s.ConversationId == convId && s.UserId == userId.Value, ct);

        if (session == null)
        {
            return NotFound(new { detail = "Không tìm thấy phiên hội thoại của bạn." });
        }

        // 2. Tìm tin nhắn assistant trùng trace_id trong lịch sử đã lưu của phiên
        ChatMessage? assistantMsg = null;
        string? msgDiseaseCode = null;
        string? msgLocation = null;
        bool msgHasHarvestDays = false;
        int? msgHarvestDaysLeft = null;
        bool msgIsDraftMeta = false;

        foreach (var msg in session.Messages.Where(m => !m.IsDeleted && m.Role == "assistant").OrderByDescending(m => m.SequenceNumber))
        {
            if (TryReadMessageMetadata(
                    msg.MetadataJson,
                    out var candidateTraceId,
                    out var candidateDisease,
                    out var candidateLocation,
                    out var candidateHasHarvest,
                    out var candidateHarvest,
                    out var candidateIsDraft)
                && string.Equals(candidateTraceId, traceId, StringComparison.Ordinal))
            {
                assistantMsg = msg;
                msgDiseaseCode = candidateDisease;
                msgLocation = candidateLocation;
                msgHasHarvestDays = candidateHasHarvest;
                msgHarvestDaysLeft = candidateHarvest;
                msgIsDraftMeta = candidateIsDraft;
                break;
            }
        }

        if (assistantMsg == null)
        {
            return NotFound(new { detail = "Câu trả lời chưa được lưu, vui lòng thử lại sau vài giây." });
        }

        // 3. Chỉ cho gửi duyệt khi tin nhắn thực sự là phác đồ nháp [DRAFT_RECOMMENDATION]
        var isDraftMessage = msgIsDraftMeta
            || assistantMsg.Content.Contains(DraftRecommendationTag, StringComparison.OrdinalIgnoreCase);
        if (!isDraftMessage)
        {
            return BadRequest(new { detail = "Tin nhắn này không phải phác đồ dự kiến cần Kỹ sư xác nhận." });
        }

        // 4. Chống gửi trùng nhanh (idempotent) trước khi kiểm tra trần PENDING
        var existing = await _dbContext.ChatPlanApprovals
            .AsNoTracking()
            .FirstOrDefaultAsync(
                a => !a.IsDeleted && a.UserId == userId.Value && a.ConversationId == convId && a.TraceId == traceId,
                ct);
        if (existing != null)
        {
            return Ok(MapApprovalResponse(existing));
        }

        // 5. Giới hạn tối đa 20 phiếu PENDING mỗi user (NIT-306)
        var pendingCount = await _dbContext.ChatPlanApprovals
            .AsNoTracking()
            .CountAsync(a => !a.IsDeleted && a.UserId == userId.Value && a.Status == "PENDING", ct);
        if (pendingCount >= MaxPendingApprovalsPerUser)
        {
            return StatusCode(StatusCodes.Status429TooManyRequests, new
            {
                detail = $"Bạn đang có {pendingCount} phác đồ chờ Kỹ sư duyệt (tối đa {MaxPendingApprovalsPerUser} phiếu). Vui lòng đợi Kỹ sư xử lý trước khi gửi thêm."
            });
        }

        var user = await _dbContext.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId.Value && !u.IsDeleted, ct);
        if (user == null) return Unauthorized(new { detail = "Tài khoản không tồn tại." });

        // 6. Lấy câu hỏi gốc từ tin nhắn user ngay trước assistantMsg theo SequenceNumber
        var precedingUserMsg = session.Messages
            .Where(m => !m.IsDeleted && m.Role == "user" && m.SequenceNumber < assistantMsg.SequenceNumber)
            .OrderByDescending(m => m.SequenceNumber)
            .FirstOrDefault();

        var resolvedQuestion = string.IsNullOrWhiteSpace(precedingUserMsg?.Content)
            ? "(Câu hỏi từ phiên trò chuyện với Lavi)"
            : precedingUserMsg.Content.Trim();
        if (resolvedQuestion.Length > 2000)
            resolvedQuestion = resolvedQuestion[..2000];

        var resolvedDisease = !string.IsNullOrWhiteSpace(msgDiseaseCode) ? msgDiseaseCode : session.DiseaseCode;
        var resolvedLocation = !string.IsNullOrWhiteSpace(msgLocation) ? msgLocation : session.Location;
        var resolvedHarvestDays = msgHasHarvestDays
            ? msgHarvestDaysLeft
            : HarvestCountdown.Remaining(session.HarvestDaysLeft, session.LastMessageAt, assistantMsg.CreatedAt);

        var notes = string.IsNullOrWhiteSpace(payload.FarmerNotes)
            ? null
            : payload.FarmerNotes.Trim()[..Math.Min(payload.FarmerNotes.Trim().Length, 500)];

        var initialAudit = new List<AuditEntryDto>
        {
            new()
            {
                Action = "SUBMITTED",
                ActorName = user.FullName,
                ActorRole = user.Role,
                Note = notes ?? "Nông dân yêu cầu Kỹ sư xác nhận phác đồ dự kiến của Lavi.",
                At = DateTime.UtcNow
            }
        };

        var approval = new ChatPlanApproval
        {
            UserId = userId.Value,
            ConversationId = convId,
            TraceId = traceId,
            DiseaseCode = string.IsNullOrWhiteSpace(resolvedDisease) ? null : resolvedDisease[..Math.Min(resolvedDisease.Length, 100)],
            HarvestDaysLeft = resolvedHarvestDays,
            Location = string.IsNullOrWhiteSpace(resolvedLocation) ? null : resolvedLocation[..Math.Min(resolvedLocation.Length, 120)],
            UserQuestion = resolvedQuestion,
            DraftAnswer = assistantMsg.Content,
            FarmerNotes = notes,
            Status = "PENDING",
            AuditLogJson = JsonSerializer.Serialize(initialAudit)
        };

        _dbContext.ChatPlanApprovals.Add(approval);
        try
        {
            await _dbContext.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (IsUniqueConstraintViolation(ex))
        {
            // BUG-302: Hai request đồng thời với cùng (UserId, ConversationId, TraceId) -> trả lại phiếu đã tồn tại (200 OK)
            _dbContext.Entry(approval).State = EntityState.Detached;
            var racedExisting = await _dbContext.ChatPlanApprovals
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    a => !a.IsDeleted && a.UserId == userId.Value && a.ConversationId == convId && a.TraceId == traceId,
                    ct);
            if (racedExisting != null)
            {
                return Ok(MapApprovalResponse(racedExisting, user.FullName, user.Phone));
            }
            throw;
        }

        return CreatedAtAction(nameof(ListMyPlanApprovals), new { conversationId = convId }, MapApprovalResponse(approval, user.FullName, user.Phone));
    }

    /// <summary>
    /// GET /api/v1/plan-approvals/my?conversationId=... — Nông dân xem trạng thái xác nhận các phác đồ của chính mình.
    /// </summary>
    [HttpGet("my")]
    [Authorize]
    public async Task<IActionResult> ListMyPlanApprovals(
        [FromQuery] string? conversationId = null,
        [FromQuery] int limit = 50,
        CancellationToken ct = default)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == null) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        var query = _dbContext.ChatPlanApprovals
            .AsNoTracking()
            .Where(a => !a.IsDeleted && a.UserId == userId.Value);

        if (!string.IsNullOrWhiteSpace(conversationId))
        {
            var trimmedConv = conversationId.Trim();
            query = query.Where(a => a.ConversationId == trimmedConv);
        }

        var safeLimit = Math.Clamp(limit, 1, 100);
        var items = await query
            .OrderByDescending(a => a.CreatedAt)
            .Take(safeLimit)
            .ToListAsync(ct);

        return Ok(new
        {
            total = items.Count,
            items = items.Select(a => MapApprovalResponse(a))
        });
    }

    /// <summary>
    /// GET /api/v1/plan-approvals/admin?status=PENDING — Hàng đợi phê duyệt phác đồ AI cho Kỹ sư / Admin (/admin/escalations).
    /// </summary>
    [HttpGet("admin")]
    [Authorize(Policy = AuthPolicies.AdminOnly)]
    public async Task<IActionResult> ListAdminPlanApprovals(
        [FromQuery] string? status = null,
        [FromQuery] int limit = 50,
        CancellationToken ct = default)
    {
        var query = _dbContext.ChatPlanApprovals
            .AsNoTracking()
            .Include(a => a.User)
            .Where(a => !a.IsDeleted);

        if (!string.IsNullOrWhiteSpace(status) && !status.Equals("ALL", StringComparison.OrdinalIgnoreCase))
        {
            var normalized = status.Trim().ToUpperInvariant();
            query = query.Where(a => a.Status == normalized);
        }

        var safeLimit = Math.Clamp(limit, 1, 100);
        var rows = await query
            .OrderBy(a => a.Status == "PENDING" ? 0 : 1)
            .ThenByDescending(a => a.CreatedAt)
            .Take(safeLimit)
            .ToListAsync(ct);

        var diseaseCodes = rows
            .Select(r => r.DiseaseCode)
            .Where(c => !string.IsNullOrWhiteSpace(c))
            .Distinct()
            .ToList();

        var diseaseMap = diseaseCodes.Count > 0
            ? await _dbContext.Diseases
                .AsNoTracking()
                .Where(d => diseaseCodes.Contains(d.ClassCode))
                .ToDictionaryAsync(d => d.ClassCode, d => d.CommonNameVi, ct)
            : new Dictionary<string, string>();

        var pendingCount = await _dbContext.ChatPlanApprovals
            .AsNoTracking()
            .CountAsync(a => !a.IsDeleted && a.Status == "PENDING", ct);

        return Ok(new
        {
            total = rows.Count,
            pending_count = pendingCount,
            items = rows.Select(a => MapApprovalResponse(
                a,
                farmerName: a.User?.FullName,
                farmerPhone: a.User?.Phone,
                diseaseNameVi: a.DiseaseCode != null && diseaseMap.TryGetValue(a.DiseaseCode, out var vi) ? vi : null
            ))
        });
    }

    /// <summary>
    /// PATCH /api/v1/plan-approvals/{id}/review — Kỹ sư xác nhận (APPROVED), chỉnh sửa (MODIFIED) hoặc từ chối (REJECTED).
    /// Chỉ cho phép duyệt phiếu đang ở trạng thái PENDING và bảo vệ chống ghi đè đồng thời bằng xmin (NIT-304).
    /// </summary>
    [HttpPatch("{id:guid}/review")]
    [Authorize(Policy = AuthPolicies.AdminOnly)]
    public async Task<IActionResult> ReviewPlanApproval(
        Guid id,
        [FromBody] ReviewPlanApprovalDto payload,
        CancellationToken ct = default)
    {
        var adminId = GetAuthenticatedUserId();
        if (adminId == null) return Unauthorized(new { detail = "Không xác định được tài khoản Quản trị viên." });

        var targetStatus = (payload.Status ?? string.Empty).Trim().ToUpperInvariant();
        if (!ValidReviewStatuses.Contains(targetStatus))
            return BadRequest(new { detail = "Trạng thái duyệt phải là APPROVED, MODIFIED hoặc REJECTED." });

        var reviewerNotes = (payload.ReviewerNotes ?? string.Empty).Trim();
        var revisedAnswer = string.IsNullOrWhiteSpace(payload.RevisedAnswer) ? null : payload.RevisedAnswer.Trim();

        if (targetStatus == "MODIFIED" && string.IsNullOrWhiteSpace(revisedAnswer))
            return BadRequest(new { detail = "Khi chọn 'Điều chỉnh phác đồ', vui lòng nhập nội dung phác đồ đã chỉnh sửa." });
        if (targetStatus == "REJECTED" && string.IsNullOrWhiteSpace(reviewerNotes))
            return BadRequest(new { detail = "Khi từ chối phác đồ nháp, vui lòng nêu rõ lý do và khuyến cáo an toàn thay thế." });

        var approval = await _dbContext.ChatPlanApprovals
            .Include(a => a.User)
            .FirstOrDefaultAsync(a => !a.IsDeleted && a.Id == id, ct);

        if (approval == null)
            return NotFound(new { detail = "Không tìm thấy phiếu yêu cầu xác nhận phác đồ." });

        // NIT-304: Không cho phép ghi đè phiếu đã hoàn tất thẩm định
        if (!string.Equals(approval.Status, "PENDING", StringComparison.OrdinalIgnoreCase))
        {
            return Conflict(new
            {
                detail = $"Phiếu này đã được thẩm định với trạng thái '{approval.Status}' và không thể ghi đè."
            });
        }

        var admin = await _dbContext.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == adminId.Value, ct);
        var adminName = admin?.FullName ?? "Kỹ sư BVTV Lavitree";
        var now = DateTime.UtcNow;

        approval.Status = targetStatus;
        approval.ReviewerNotes = string.IsNullOrWhiteSpace(reviewerNotes) ? null : reviewerNotes;
        approval.RevisedAnswer = revisedAnswer;
        approval.ReviewedByUserId = adminId.Value;
        approval.ReviewedByName = adminName;
        approval.ReviewedAt = now;

        var audit = ParseAuditLog(approval.AuditLogJson);
        audit.Add(new AuditEntryDto
        {
            Action = targetStatus,
            ActorName = adminName,
            ActorRole = admin?.Role ?? "ADMIN",
            Note = !string.IsNullOrWhiteSpace(reviewerNotes)
                ? reviewerNotes
                : (targetStatus == "APPROVED" ? "Đã xác nhận phác đồ dự kiến đạt yêu cầu an toàn IPM/PHI." : "Đã điều chỉnh phác đồ chính thức."),
            At = now
        });
        approval.AuditLogJson = JsonSerializer.Serialize(audit);

        try
        {
            await _dbContext.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            // NIT-304: Hai kỹ sư duyệt cùng lúc -> trả 409 Conflict để không mất dòng audit
            return Conflict(new
            {
                detail = "Phiếu vừa được Kỹ sư khác thẩm định đồng thời. Vui lòng tải lại danh sách."
            });
        }

        return Ok(MapApprovalResponse(approval, approval.User?.FullName, approval.User?.Phone));
    }
}

public class AuditEntryDto
{
    [JsonPropertyName("action")]
    public string Action { get; set; } = string.Empty;

    [JsonPropertyName("actor_name")]
    public string ActorName { get; set; } = string.Empty;

    [JsonPropertyName("actor_role")]
    public string ActorRole { get; set; } = string.Empty;

    [JsonPropertyName("note")]
    public string? Note { get; set; }

    [JsonPropertyName("at")]
    public DateTime At { get; set; }
}

/// <summary>
/// BUG-301: Client chỉ được gửi conversation_id, trace_id (bắt buộc) và farmer_notes (tùy chọn).
/// Mọi nội dung phác đồ và ngữ cảnh PHI đều do Server đọc từ ChatSessions/ChatMessages đã lưu.
/// </summary>
public class SubmitPlanApprovalDto
{
    [JsonPropertyName("conversation_id")]
    public string ConversationId { get; set; } = string.Empty;

    [JsonPropertyName("trace_id")]
    public string TraceId { get; set; } = string.Empty;

    [JsonPropertyName("farmer_notes")]
    public string? FarmerNotes { get; set; }
}

public class ReviewPlanApprovalDto
{
    [JsonPropertyName("status")]
    public string Status { get; set; } = "APPROVED";

    [JsonPropertyName("reviewer_notes")]
    public string? ReviewerNotes { get; set; }

    [JsonPropertyName("revised_answer")]
    public string? RevisedAnswer { get; set; }
}
