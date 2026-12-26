using Lavitree.Api.Services;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Api.Security;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;
using Lavitree.Infrastructure.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Lavitree.Api.Controllers;

/// <summary>
/// TASK-71 phần 2: trao đổi hai chiều giữa nông dân và chuyên gia trên từng ca.
/// Chỉ chủ ca và quản trị viên đọc, viết được; người khác luôn nhận 404 để không dò được mã ca.
/// </summary>
[ApiController]
[Authorize]
[Route("api/v1/expert-threads")]
public class ExpertThreadsController : ControllerBase
{
    private const string BucketName = "lavitree-diagnoses";
    private const long MaxImageBytes = 10 * 1024 * 1024;
    private static readonly Dictionary<string, string> ImageTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".jpg"] = "image/jpeg", [".jpeg"] = "image/jpeg", [".png"] = "image/png", [".webp"] = "image/webp"
    };
    private static readonly Regex ClientIdPattern = new("^[A-Za-z0-9-]{8,64}$", RegexOptions.Compiled);

    private readonly LavitreeDbContext _db;
    private readonly ExpertThreadService _threads;
    private readonly IMinioStorageService _storage;

    public ExpertThreadsController(LavitreeDbContext db, ExpertThreadService threads, IMinioStorageService storage)
    {
        _db = db;
        _threads = threads;
        _storage = storage;
    }

    private Guid? CurrentUserId() =>
        Guid.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? User.FindFirst("sub")?.Value, out var id) ? id : null;

    /// <summary>Quản trị viên xem được mọi ca của nông dân nhưng không trả lời thay chuyên gia.</summary>
    private IActionResult ViewOnly() => StatusCode(StatusCodes.Status403Forbidden, new { detail = "Quản trị viên chỉ xem ca. Chuyên gia là người trả lời nông dân." });

    private IActionResult Missing() => NotFound(new { detail = "Không tìm thấy ca tư vấn này." });

    /// <summary>Ca còn hiệu lực: ca khám hoặc phiếu chat chưa bị xóa.</summary>
    private IQueryable<ExpertThread> Live() => _db.ExpertThreads.Where(t => !t.IsDeleted
        && (t.DiagnosisRecord == null || !t.DiagnosisRecord.IsDeleted)
        && (t.PlanApproval == null || !t.PlanApproval.IsDeleted));

    /// <summary>Vai của người gọi trên ca này; null = không được vào. Chủ ca luôn là nông dân, kể cả khi là chuyên gia hoặc quản trị viên.</summary>
    private string? RoleOn(ExpertThread thread, Guid userId) =>
        thread.UserId == userId ? ExpertThreadRules.Farmer : User.IsExpertOrAdmin() ? ExpertThreadRules.Expert : null;

    private async Task<(ExpertThread? Thread, string Role)> LoadAsync(Guid id, CancellationToken ct)
    {
        var userId = CurrentUserId();
        if (userId == null) return (null, string.Empty);
        var thread = await Live().FirstOrDefaultAsync(t => t.Id == id, ct);
        var role = thread == null ? null : RoleOn(thread, userId.Value);
        return role == null ? (null, string.Empty) : (thread, role);
    }

    private static object MapMessage(ExpertThreadMessage m) => new
    {
        id = m.Id,
        sender_role = m.SenderRole,
        sender_name = m.SenderName,
        kind = m.Kind,
        body = m.Body,
        image_url = m.ImageUrl,
        client_id = m.ClientId,
        thread_id = m.ThreadId,
        reply_to_id = m.ReplyToId,
        created_at = m.CreatedAt
    };

    private async Task<IActionResult> ListAsync(IQueryable<ExpertThread> scope, bool asExpert, string? status, bool unreadOnly, int page, int pageSize, CancellationToken ct, string? assigned = null, Guid? meId = null)
    {
        var size = Math.Clamp(pageSize, 1, ExpertThreadRules.MaxPageSize);
        var pageNo = Math.Clamp(page, 1, 10_000);
        var other = asExpert ? ExpertThreadRules.Farmer : ExpertThreadRules.Expert;

        var rows = scope.Select(t => new
        {
            Thread = t,
            Unread = t.Messages.Count(m => m.SenderRole == other && m.Kind != ExpertThreadRules.Reopened
                && ((asExpert ? t.ExpertLastReadAt : t.FarmerLastReadAt) == null
                    || m.CreatedAt > (asExpert ? t.ExpertLastReadAt : t.FarmerLastReadAt)))
        });

        var counts = await rows.GroupBy(r => r.Thread.Status)
            .Select(g => new { Status = g.Key, Count = g.Count() }).ToListAsync(ct);
        var unreadThreads = await rows.CountAsync(r => r.Unread > 0, ct);
        int? mineOpen = null, unassignedOpen = null;
        if (asExpert && meId is { } me)
        {
            // Đếm ca còn mở (chưa chốt) cho hai nút lọc "Ca của tôi" và "Chưa ai nhận"
            mineOpen = await rows.CountAsync(r => r.Thread.AssignedExpertId == me && r.Thread.Status != ExpertThreadRules.Closed, ct);
            unassignedOpen = await rows.CountAsync(r => r.Thread.AssignedExpertId == null && r.Thread.Status != ExpertThreadRules.Closed, ct);
        }

        var filtered = rows;
        if (status != null) filtered = filtered.Where(r => r.Thread.Status == status);
        if (unreadOnly) filtered = filtered.Where(r => r.Unread > 0);
        if (assigned == "me" && meId is { } mine) filtered = filtered.Where(r => r.Thread.AssignedExpertId == mine);
        if (assigned == "none") filtered = filtered.Where(r => r.Thread.AssignedExpertId == null);
        var total = await filtered.CountAsync(ct);

        var items = await filtered
            .OrderByDescending(r => r.Unread > 0)
            .ThenByDescending(r => r.Thread.LastActivityAt)
            .ThenBy(r => r.Thread.Id)
            .Skip((pageNo - 1) * size).Take(size)
            .Select(r => new
            {
                id = r.Thread.Id,
                kind = r.Thread.DiagnosisRecordId != null ? "diagnosis" : r.Thread.PlanApprovalId != null ? "chat" : "general",
                status = r.Thread.Status,
                unread = r.Unread,
                last_activity_at = r.Thread.LastActivityAt,
                farmer_id = asExpert ? r.Thread.UserId : (Guid?)null,
                farmer_name = asExpert ? r.Thread.User.FullName : null,
                farmer_phone = asExpert ? r.Thread.User.Phone : null,
                assigned_expert_id = asExpert ? r.Thread.AssignedExpertId : null,
                assigned_expert_name = asExpert && r.Thread.AssignedExpert != null ? r.Thread.AssignedExpert.FullName : null,
                diagnosis_id = r.Thread.DiagnosisRecordId,
                approval_id = r.Thread.PlanApprovalId,
                title = r.Thread.DiagnosisRecord != null
                    ? ((r.Thread.DiagnosisRecord.ExpertVerdict == ExpertVerdicts.Incorrect && r.Thread.DiagnosisRecord.ExpertOtherDisease != null)
                        ? r.Thread.DiagnosisRecord.ExpertOtherPlant + " · " + r.Thread.DiagnosisRecord.ExpertOtherDisease
                        : (r.Thread.DiagnosisRecord.ExpertVerdict == ExpertVerdicts.Incorrect && r.Thread.DiagnosisRecord.ExpertDisease != null && r.Thread.DiagnosisRecord.ExpertDiseaseId != r.Thread.DiagnosisRecord.DiseaseId)
                        ? r.Thread.DiagnosisRecord.ExpertDisease!.Plant.Name + " · " + r.Thread.DiagnosisRecord.ExpertDisease.CommonNameVi
                        : r.Thread.DiagnosisRecord.Disease.Plant.Name + " · " + r.Thread.DiagnosisRecord.Disease.CommonNameVi)
                    : r.Thread.PlanApproval != null ? r.Thread.PlanApproval.UserQuestion
                    // Ca "Hỏi chung": hiện tin nông dân nhắn gần nhất thay cho tiêu đề chung chung (UAT 21/12)
                    : r.Thread.Messages.Where(m => m.SenderRole == ExpertThreadRules.Farmer && m.Kind == ExpertThreadRules.Text && m.Body != "")
                        .OrderByDescending(m => m.CreatedAt).Select(m => m.Body).FirstOrDefault() ?? ExpertThreadRules.GeneralTitle,
                image_url = r.Thread.DiagnosisRecord != null ? r.Thread.DiagnosisRecord.OriginalImageUrl : null,
                conversation_id = r.Thread.PlanApproval != null ? r.Thread.PlanApproval.ConversationId : null,
                trace_id = r.Thread.PlanApproval != null ? r.Thread.PlanApproval.TraceId : null,
                // Nông dân có thể đã xóa cuộc trò chuyện; ca tư vấn thì vẫn còn
                conversation_exists = r.Thread.PlanApproval != null && _db.ChatSessions.Any(s =>
                    !s.IsDeleted && s.UserId == r.Thread.UserId && s.ConversationId == r.Thread.PlanApproval.ConversationId),
                last_message = r.Thread.Messages.Where(m => m.Kind != ExpertThreadRules.Reopened).OrderByDescending(m => m.Id)
                    .Select(m => new { sender_role = m.SenderRole, kind = m.Kind, body = m.Body.Length > 240 ? m.Body.Substring(0, 240) : m.Body, has_image = m.ImageUrl != null })
                    .FirstOrDefault()
            })
            .AsNoTracking()
            .ToListAsync(ct);

        return Ok(new
        {
            total,
            page = pageNo,
            page_size = size,
            unread_threads = unreadThreads,
            mine_open = mineOpen,
            unassigned_open = unassignedOpen,
            status_counts = new
            {
                waiting = counts.FirstOrDefault(c => c.Status == ExpertThreadRules.Waiting)?.Count ?? 0,
                discussing = counts.FirstOrDefault(c => c.Status == ExpertThreadRules.Discussing)?.Count ?? 0,
                closed = counts.FirstOrDefault(c => c.Status == ExpertThreadRules.Closed)?.Count ?? 0
            },
            items
        });
    }

    /// <summary>GET /api/v1/expert-threads/mine — mọi ca của nông dân, ca có tin mới lên đầu.</summary>
    [HttpGet("mine")]
    public async Task<IActionResult> Mine([FromQuery] int page = 1, [FromQuery(Name = "page_size")] int pageSize = 20, CancellationToken ct = default)
    {
        if (CurrentUserId() is not { } userId) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        await _threads.EnsureMissingAsync(userId, ct);
        return await ListAsync(Live().Where(t => t.UserId == userId), asExpert: false, null, false, page, pageSize, ct);
    }

    /// <summary>GET /api/v1/expert-threads/admin?status=&amp;unread=true — hàng chờ của chuyên gia.</summary>
    [HttpGet("admin")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> ForExpert(
        [FromQuery] string? status = null, [FromQuery] bool unread = false, [FromQuery] string? assigned = null, [FromQuery] string? q = null,
        [FromQuery] int page = 1, [FromQuery(Name = "page_size")] int pageSize = 20, CancellationToken ct = default)
    {
        var assignedFilter = ExpertThreadRules.NormalizeAssignedFilter(assigned);
        if (assignedFilter == "invalid") return BadRequest(new { detail = "Bộ lọc người xử lý không hợp lệ." });
        var normalized = string.IsNullOrWhiteSpace(status) ? null : status.Trim().ToUpperInvariant();
        if (normalized != null && !ExpertThreadRules.IsStatus(normalized)) return BadRequest(new { detail = "Trạng thái lọc không hợp lệ." });
        if (CurrentUserId() is not { } adminId) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        await _threads.EnsureMissingAsync(null, ct);
        var scope = SearchCases(ExpertThreadRules.ExpertQueueFor(Live(), adminId), q);
        return await ListAsync(scope, asExpert: true, normalized, unread, page, pageSize, ct, assignedFilter, adminId);
    }

    /// <summary>
    /// GET /api/v1/expert-threads/farmers?view=open|mine|closed|all|pending|done&amp;q= — hàng chờ gom theo nông dân: mỗi người một khối,
    /// trong khối là các vấn đề đã hỏi. Khối hiện đủ mọi ca của người đó khớp bộ lọc.
    /// </summary>
    [HttpGet("farmers")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> Farmers(
        [FromQuery] string? view = null, [FromQuery] string? q = null, [FromQuery] int page = 1,
        [FromQuery(Name = "page_size")] int pageSize = 20, CancellationToken ct = default)
    {
        if (CurrentUserId() is not { } adminId) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        var mode = string.IsNullOrWhiteSpace(view) ? "open" : view.Trim().ToLowerInvariant();
        if (mode is not ("open" or "mine" or "closed" or "all" or "pending" or "done")) return BadRequest(new { detail = "Bộ lọc không hợp lệ." });
        await _threads.EnsureMissingAsync(null, ct);

        var queue = ExpertThreadRules.ExpertQueueFor(Live(), adminId);
        var counts = new
        {
            open = await queue.CountAsync(t => t.Status != ExpertThreadRules.Closed, ct),
            mine = await queue.CountAsync(t => t.AssignedExpertId == adminId && t.Status != ExpertThreadRules.Closed, ct),
            closed = await queue.CountAsync(t => t.Status == ExpertThreadRules.Closed, ct),
            // Đếm theo nông dân cho bộ lọc "Cần xử lý": người còn ít nhất một ca chưa chốt
            farmers_pending = await _db.Users.CountAsync(u => queue.Any(t => t.UserId == u.Id && t.Status != ExpertThreadRules.Closed), ct)
        };
        var scope = SearchCases(queue, q);
        scope = mode switch
        {
            "open" => scope.Where(t => t.Status != ExpertThreadRules.Closed),
            "mine" => scope.Where(t => t.AssignedExpertId == adminId && t.Status != ExpertThreadRules.Closed),
            "closed" => scope.Where(t => t.Status == ExpertThreadRules.Closed),
            _ => scope
        };

        var size = Math.Clamp(pageSize, 1, ExpertThreadRules.MaxPageSize);
        var pageNo = Math.Clamp(page, 1, 10_000);
        // pending/done lọc theo NÔNG DÂN (khối vẫn hiện đủ mọi ca): còn ít nhất một ca chưa chốt / mọi ca đã chốt (UAT 21/12)
        var farmers = mode switch
        {
            "pending" => _db.Users.Where(u => scope.Any(t => t.UserId == u.Id && t.Status != ExpertThreadRules.Closed)),
            "done" => _db.Users.Where(u => scope.Any(t => t.UserId == u.Id) && !scope.Any(t => t.UserId == u.Id && t.Status != ExpertThreadRules.Closed)),
            _ => _db.Users.Where(u => scope.Any(t => t.UserId == u.Id))
        };
        var total = await farmers.CountAsync(ct);
        var people = await farmers
            .OrderByDescending(u => scope.Where(t => t.UserId == u.Id).Max(t => t.LastActivityAt))
            .ThenBy(u => u.Id)
            .Skip((pageNo - 1) * size).Take(size)
            .Select(u => new { u.Id, u.FullName, u.Phone })
            .AsNoTracking()
            .ToListAsync(ct);
        var ids = people.Select(p => p.Id).ToList();
        var cases = await scope.Where(t => ids.Contains(t.UserId))
            .OrderByDescending(t => t.LastActivityAt)
            .Select(t => new
            {
                t.UserId,
                Case = new
                {
                    id = t.Id,
                    kind = t.DiagnosisRecordId != null ? "diagnosis" : t.PlanApprovalId != null ? "chat" : "general",
                    status = t.Status,
                    unread = t.Messages.Count(m => m.SenderRole == ExpertThreadRules.Farmer && m.Kind != ExpertThreadRules.Reopened
                        && (t.ExpertLastReadAt == null || m.CreatedAt > t.ExpertLastReadAt)),
                    last_activity_at = t.LastActivityAt,
                    assigned_expert_id = t.AssignedExpertId,
                    assigned_expert_name = t.AssignedExpert != null ? t.AssignedExpert.FullName : null,
                    title = t.DiagnosisRecord != null
                        ? ((t.DiagnosisRecord.ExpertVerdict == ExpertVerdicts.Incorrect && t.DiagnosisRecord.ExpertOtherDisease != null)
                        ? t.DiagnosisRecord.ExpertOtherPlant + " · " + t.DiagnosisRecord.ExpertOtherDisease
                        : (t.DiagnosisRecord.ExpertVerdict == ExpertVerdicts.Incorrect && t.DiagnosisRecord.ExpertDisease != null && t.DiagnosisRecord.ExpertDiseaseId != t.DiagnosisRecord.DiseaseId)
                        ? t.DiagnosisRecord.ExpertDisease!.Plant.Name + " · " + t.DiagnosisRecord.ExpertDisease.CommonNameVi
                        : t.DiagnosisRecord.Disease.Plant.Name + " · " + t.DiagnosisRecord.Disease.CommonNameVi)
                        : t.PlanApproval != null ? t.PlanApproval.UserQuestion
                    // Ca "Hỏi chung": hiện tin nông dân nhắn gần nhất thay cho tiêu đề chung chung (UAT 21/12)
                    : t.Messages.Where(m => m.SenderRole == ExpertThreadRules.Farmer && m.Kind == ExpertThreadRules.Text && m.Body != "")
                        .OrderByDescending(m => m.CreatedAt).Select(m => m.Body).FirstOrDefault() ?? ExpertThreadRules.GeneralTitle,
                    image_url = t.DiagnosisRecord != null ? t.DiagnosisRecord.OriginalImageUrl : null
                }
            })
            .AsNoTracking()
            .ToListAsync(ct);
        var byFarmer = cases.ToLookup(c => c.UserId, c => c.Case);
        return Ok(new
        {
            total,
            page = pageNo,
            page_size = size,
            counts,
            items = people.Select(p => new { farmer_id = p.Id, farmer_name = p.FullName, farmer_phone = p.Phone, cases = byFarmer[p.Id] })
        });
    }

    /// <summary>Tìm theo tên, SĐT nông dân, tên bệnh, câu hỏi hoặc tin nhắn. Không phân biệt hoa thường, có dấu hay không dấu.</summary>
    private static IQueryable<ExpertThread> SearchCases(IQueryable<ExpertThread> scope, string? q)
    {
        var term = ExpertThreadRules.NormalizeSearch(q);
        if (term == null) return scope;
        var like = $"%{term}%";
        return scope.Where(t =>
            EF.Functions.ILike(EF.Functions.Unaccent(t.User.FullName), EF.Functions.Unaccent(like))
            || (t.User.Phone != null && EF.Functions.ILike(t.User.Phone, like))
            || (t.DiagnosisRecord != null && (EF.Functions.ILike(EF.Functions.Unaccent(t.DiagnosisRecord.Disease.CommonNameVi), EF.Functions.Unaccent(like))
                || (t.DiagnosisRecord.ExpertOtherDisease != null && EF.Functions.ILike(EF.Functions.Unaccent(t.DiagnosisRecord.ExpertOtherDisease), EF.Functions.Unaccent(like)))
                || (t.DiagnosisRecord.ExpertDisease != null && EF.Functions.ILike(EF.Functions.Unaccent(t.DiagnosisRecord.ExpertDisease.CommonNameVi), EF.Functions.Unaccent(like)))))
            || (t.PlanApproval != null && EF.Functions.ILike(EF.Functions.Unaccent(t.PlanApproval.UserQuestion), EF.Functions.Unaccent(like)))
            // Danh sách hiện câu nhắn gần nhất, nên gõ chữ đang nhìn thấy phải ra (UAT 26/12)
            || t.Messages.Any(m => EF.Functions.ILike(EF.Functions.Unaccent(m.Body), EF.Functions.Unaccent(like))));
    }

    /// <summary>GET /api/v1/expert-threads/unread-count — số ca có tin mới của nông dân đang đăng nhập (cho số đỏ).</summary>
    [HttpGet("unread-count")]
    public async Task<IActionResult> UnreadCount(CancellationToken ct = default)
    {
        if (CurrentUserId() is not { } userId) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        await _threads.EnsureMissingAsync(userId, ct);
        var count = await Live().Where(t => t.UserId == userId).CountAsync(t => t.Messages.Any(m =>
            m.SenderRole == ExpertThreadRules.Expert && (t.FarmerLastReadAt == null || m.CreatedAt > t.FarmerLastReadAt)), ct);
        return Ok(new { unread_threads = count });
    }

    /// <summary>GET /api/v1/expert-threads/by-case?diagnosis_id= | approval_id= — mở cuộc trao đổi từ ca khám hoặc phiếu chat.</summary>
    [HttpGet("by-case")]
    public async Task<IActionResult> ByCase(
        [FromQuery(Name = "diagnosis_id")] Guid? diagnosisId, [FromQuery(Name = "approval_id")] Guid? approvalId, CancellationToken ct = default)
    {
        if ((diagnosisId == null) == (approvalId == null)) return BadRequest(new { detail = "Cần đúng một mã ca." });
        if (CurrentUserId() is not { } userId) return Unauthorized(new { detail = "Không xác định được tài khoản." });

        // Kiểm tra chủ ca trước khi tạo, để người ngoài không tạo được dòng nào
        var ownerId = diagnosisId != null
            ? await _db.DiagnosisRecords.Where(r => r.Id == diagnosisId && !r.IsDeleted).Select(r => r.UserId).FirstOrDefaultAsync(ct)
            : await _db.ChatPlanApprovals.Where(a => a.Id == approvalId && !a.IsDeleted).Select(a => (Guid?)a.UserId).FirstOrDefaultAsync(ct);
        if (ownerId == null || (ownerId != userId && !User.IsExpertOrAdmin())) return Missing();

        var thread = diagnosisId != null
            ? await _threads.ForDiagnosisAsync(diagnosisId.Value, ct)
            : await _threads.ForApprovalAsync(approvalId!.Value, ct);
        return thread == null ? Missing() : await ThreadPageAsync(thread, RoleOn(thread, userId)!, null, null, 30, ct);
    }

    /// <summary>GET /api/v1/expert-threads/{id}/messages?before=&amp;after=&amp;limit= — trang tin, cũ trước mới sau.</summary>
    [HttpGet("{id:guid}/messages")]
    public async Task<IActionResult> Messages(Guid id, [FromQuery] long? before, [FromQuery] long? after, [FromQuery] int limit = 30, CancellationToken ct = default)
    {
        var (thread, role) = await LoadAsync(id, ct);
        return thread == null ? Missing() : await ThreadPageAsync(thread, role, before, after, limit, ct);
    }

    /// <summary>
    /// GET /api/v1/expert-threads/timeline?farmer_id=&amp;before_id=&amp;after_id=&amp;limit= — mọi ca của MỘT nông dân trong một đoạn chat:
    /// danh sách thẻ ca (tóm tắt ngữ cảnh) và tin nhắn của tất cả các ca, cũ trước mới sau.
    /// Bỏ trống farmer_id = đoạn chat của chính mình; xem của người khác thì phải là chuyên gia hoặc quản trị viên.
    /// </summary>
    /// <summary>
    /// POST /api/v1/expert-threads/general?farmer_id= — ca "Hỏi chung" của nông dân (chưa có thì tạo).
    /// Tin nhắn thường trong đoạn chat chung vào ca này, không mở lại ca khám đã chốt (UAT 21/12).
    /// Nông dân gọi cho chính mình; chuyên gia gọi kèm farmer_id để nhắn trước cho một nông dân.
    /// </summary>
    [HttpPost("general")]
    [EnableRateLimiting("expert_message_policy")]
    public async Task<IActionResult> General([FromQuery(Name = "farmer_id")] Guid? farmerId, CancellationToken ct = default)
    {
        if (CurrentUserId() is not { } userId) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        var ownerId = farmerId ?? userId;
        if (ownerId != userId && !User.IsExpertOrAdmin()) return Missing();
        if (ownerId != userId && !User.IsExpert()) return ViewOnly();
        if (ownerId != userId && !await _db.Users.AnyAsync(u => u.Id == ownerId && !u.IsDeleted, ct)) return Missing();

        // Mỗi nông dân một ca "Hỏi chung" dùng mãi: đã trả lời (đóng) thì nhắn tiếp vẫn vào ca đó, không sinh ca mới
        var open = await Live().Where(t => t.UserId == ownerId && t.DiagnosisRecordId == null && t.PlanApprovalId == null)
            .OrderByDescending(t => t.LastActivityAt).FirstOrDefaultAsync(ct);
        if (open == null)
        {
            open = new ExpertThread { UserId = ownerId, Status = ExpertThreadRules.Waiting, LastActivityAt = DateTime.UtcNow };
            _db.ExpertThreads.Add(open);
            await _db.SaveChangesAsync(ct);
        }
        return Ok(new { id = open.Id, status = open.Status, kind = "general" });
    }

    [HttpGet("timeline")]
    public async Task<IActionResult> Timeline(
        [FromQuery(Name = "farmer_id")] Guid? farmerId, [FromQuery(Name = "before_id")] long? beforeId,
        [FromQuery(Name = "after_id")] long? afterId, [FromQuery] int limit = 50, CancellationToken ct = default)
    {
        if (CurrentUserId() is not { } userId) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        var ownerId = farmerId ?? userId;
        if (ownerId != userId && !User.IsExpertOrAdmin()) return Missing();
        var role = ownerId == userId ? ExpertThreadRules.Farmer : ExpertThreadRules.Expert;
        var asExpert = role == ExpertThreadRules.Expert;
        var other = asExpert ? ExpertThreadRules.Farmer : ExpertThreadRules.Expert;
        await _threads.EnsureMissingAsync(ownerId, ct);

        var scope = Live().Where(t => t.UserId == ownerId);
        var rows = await scope.AsNoTracking()
            .OrderByDescending(t => t.LastActivityAt)
            .Take(ExpertThreadRules.MaxTimelineCases)
            .Select(t => new
            {
                t.Id, t.Status, t.CreatedAt, t.LastActivityAt, t.AssignedExpertId,
                AssignedName = t.AssignedExpert != null ? t.AssignedExpert.FullName : null,
                LastReadAt = asExpert ? t.ExpertLastReadAt : t.FarmerLastReadAt,
                FirstMessageAt = t.Messages.Min(m => (DateTime?)m.CreatedAt),
                Unread = t.Messages.Count(m => m.SenderRole == other && m.Kind != ExpertThreadRules.Reopened
                    && ((asExpert ? t.ExpertLastReadAt : t.FarmerLastReadAt) == null
                        || m.CreatedAt > (asExpert ? t.ExpertLastReadAt : t.FarmerLastReadAt))),
                t.DiagnosisRecordId,
                Diagnosis = t.DiagnosisRecord == null ? null : new
                {
                    Plant = (t.DiagnosisRecord.ExpertVerdict == ExpertVerdicts.Incorrect && t.DiagnosisRecord.ExpertOtherDisease != null) ? t.DiagnosisRecord.ExpertOtherPlant! : (t.DiagnosisRecord.ExpertVerdict == ExpertVerdicts.Incorrect && t.DiagnosisRecord.ExpertDisease != null && t.DiagnosisRecord.ExpertDiseaseId != t.DiagnosisRecord.DiseaseId) ? t.DiagnosisRecord.ExpertDisease!.Plant.Name : t.DiagnosisRecord.Disease.Plant.Name,
                    Disease = (t.DiagnosisRecord.ExpertVerdict == ExpertVerdicts.Incorrect && t.DiagnosisRecord.ExpertOtherDisease != null) ? t.DiagnosisRecord.ExpertOtherDisease! : (t.DiagnosisRecord.ExpertVerdict == ExpertVerdicts.Incorrect && t.DiagnosisRecord.ExpertDisease != null && t.DiagnosisRecord.ExpertDiseaseId != t.DiagnosisRecord.DiseaseId) ? t.DiagnosisRecord.ExpertDisease!.CommonNameVi : t.DiagnosisRecord.Disease.CommonNameVi,
                    FirstGuess = t.DiagnosisRecord.Disease.CommonNameVi,
                    t.DiagnosisRecord.OriginalImageUrl, t.DiagnosisRecord.Confidence, t.DiagnosisRecord.IsUncertain,
                    t.DiagnosisRecord.Notes, t.DiagnosisRecord.CreatedAt
                },
                t.PlanApprovalId,
                Approval = t.PlanApproval == null ? null : new
                {
                    t.PlanApproval.UserQuestion, t.PlanApproval.DraftAnswer, t.PlanApproval.FarmerNotes,
                    t.PlanApproval.HarvestDaysLeft, t.PlanApproval.Location, t.PlanApproval.ContextSnapshotJson,
                    t.PlanApproval.Status, t.PlanApproval.CreatedAt, t.PlanApproval.ConversationId, t.PlanApproval.TraceId,
                    ConversationExists = _db.ChatSessions.Any(s =>
                        !s.IsDeleted && s.UserId == t.UserId && s.ConversationId == t.PlanApproval.ConversationId)
                }
            })
            .ToListAsync(ct);

        var ids = rows.Select(r => r.Id).ToList();
        var size = Math.Clamp(limit, 1, ExpertThreadRules.MaxPageSize);
        var query = _db.ExpertThreadMessages.AsNoTracking().Where(m => ids.Contains(m.ThreadId));
        List<ExpertThreadMessage> messages;
        var more = false;
        if (afterId != null)
        {
            messages = await query.Where(m => m.Id > afterId).OrderBy(m => m.Id).Take(size).ToListAsync(ct);
        }
        else
        {
            // Sắp theo giờ gửi, không theo mã: kết luận cũ được chép vào sau nên mã lớn mà giờ nhỏ
            if (beforeId != null)
            {
                var pivot = await query.Where(m => m.Id == beforeId).Select(m => (DateTime?)m.CreatedAt).FirstOrDefaultAsync(ct);
                if (pivot == null) return BadRequest(new { detail = "Tin nhắn không thuộc đoạn chat này." });
                query = query.Where(m => m.CreatedAt < pivot || (m.CreatedAt == pivot && m.Id < beforeId));
            }
            messages = await query.OrderByDescending(m => m.CreatedAt).ThenByDescending(m => m.Id).Take(size + 1).ToListAsync(ct);
            more = messages.Count > size;
            messages = messages.Take(size).Reverse().ToList();
        }
        var quoted = await QuotedOutsideAsync(messages, ids, ct);
        var farmer = asExpert
            ? await _db.Users.Where(u => u.Id == ownerId).Select(u => new { u.FullName, u.Phone }).FirstOrDefaultAsync(ct)
            : null;

        return Ok(new
        {
            my_role = role,
            farmer_name = farmer?.FullName,
            farmer_phone = farmer?.Phone,
            has_more = more,
            cases = rows.Select(r => new
            {
                id = r.Id,
                kind = r.Diagnosis != null ? "diagnosis" : r.PlanApprovalId != null ? "chat" : "general",
                status = r.Status,
                unread = r.Unread,
                opened_at = ExpertThreadRules.CaseOpenedAt(r.Approval?.CreatedAt ?? r.CreatedAt, r.FirstMessageAt),
                last_activity_at = r.LastActivityAt,
                my_last_read_at = r.LastReadAt,
                assigned_expert_id = asExpert ? r.AssignedExpertId : null,
                assigned_expert_name = asExpert ? r.AssignedName : null,
                diagnosis_id = r.DiagnosisRecordId,
                approval_id = r.PlanApprovalId,
                plant_name = r.Diagnosis?.Plant,
                disease_name = r.Diagnosis?.Disease,
                // Bệnh máy đoán lúc đầu; disease_name có thể đã đổi theo chuyên gia
                first_guess = r.Diagnosis?.FirstGuess,
                image_url = r.Diagnosis?.OriginalImageUrl,
                confidence = r.Diagnosis?.Confidence,
                is_uncertain = r.Diagnosis?.IsUncertain,
                diagnosed_at = r.Diagnosis?.CreatedAt,
                notes = r.Diagnosis != null ? r.Diagnosis.Notes : r.Approval?.FarmerNotes,
                question = r.Approval?.UserQuestion,
                lavi_answer = r.Approval?.DraftAnswer,
                harvest_days_left = r.Approval?.HarvestDaysLeft,
                location = r.Approval?.Location,
                approval_status = r.Approval?.Status,
                conversation_id = r.Approval?.ConversationId,
                conversation_exists = r.Approval?.ConversationExists ?? false,
                trace_id = r.Approval?.TraceId,
                context = PlanApprovalsController.ParseContext(r.Approval?.ContextSnapshotJson)
            }),
            messages = messages.Select(MapMessage),
            quoted = quoted.Select(MapMessage)
        });
    }

    /// <summary>Tin được trích dẫn nằm ở trang cũ hơn thì gửi kèm, để khung trích luôn có chữ.</summary>
    private async Task<List<ExpertThreadMessage>> QuotedOutsideAsync(IReadOnlyCollection<ExpertThreadMessage> messages, List<Guid> threadIds, CancellationToken ct)
    {
        var loaded = messages.Select(m => m.Id).ToHashSet();
        var quotedIds = messages.Where(m => m.ReplyToId != null && !loaded.Contains(m.ReplyToId.Value)).Select(m => m.ReplyToId!.Value).Distinct().ToList();
        return quotedIds.Count == 0
            ? new List<ExpertThreadMessage>()
            : await _db.ExpertThreadMessages.AsNoTracking().Where(m => quotedIds.Contains(m.Id) && threadIds.Contains(m.ThreadId)).ToListAsync(ct);
    }

    private async Task<IActionResult> ThreadPageAsync(ExpertThread thread, string role, long? before, long? after, int limit, CancellationToken ct)
    {
        var size = Math.Clamp(limit, 1, ExpertThreadRules.MaxPageSize);
        var query = _db.ExpertThreadMessages.AsNoTracking().Where(m => m.ThreadId == thread.Id);
        List<ExpertThreadMessage> rows;
        bool more;
        if (after != null)
        {
            rows = await query.Where(m => m.Id > after).OrderBy(m => m.Id).Take(size).ToListAsync(ct);
            more = false;
        }
        else
        {
            if (before != null) query = query.Where(m => m.Id < before);
            rows = await query.OrderByDescending(m => m.Id).Take(size + 1).ToListAsync(ct);
            more = rows.Count > size;
            rows = rows.Take(size).Reverse().ToList();
        }
        return Ok(new
        {
            id = thread.Id,
            kind = thread.DiagnosisRecordId != null ? "diagnosis" : thread.PlanApprovalId != null ? "chat" : "general",
            status = thread.Status,
            my_role = role,
            has_more = more,
            my_last_read_at = role == ExpertThreadRules.Expert ? thread.ExpertLastReadAt : thread.FarmerLastReadAt,
            // Chỉ chuyên gia thấy ai đang xử lý; nông dân không cần biết
            assigned_expert_id = role == ExpertThreadRules.Expert ? thread.AssignedExpertId : null,
            assigned_expert_name = role == ExpertThreadRules.Expert && thread.AssignedExpertId != null
                ? await _db.Users.Where(u => u.Id == thread.AssignedExpertId).Select(u => u.FullName).FirstOrDefaultAsync(ct)
                : null,
            assigned_at = role == ExpertThreadRules.Expert ? thread.AssignedAt : null,
            messages = rows.Select(MapMessage),
            quoted = (await QuotedOutsideAsync(rows, new List<Guid> { thread.Id }, ct)).Select(MapMessage)
        });
    }

    /// <summary>POST /api/v1/expert-threads/{id}/messages — nhắn tin. Nông dân nhắn sau khi đã chốt thì ca được mở lại.</summary>
    [HttpPost("{id:guid}/messages")]
    [EnableRateLimiting("expert_message_policy")]
    public Task<IActionResult> Send(Guid id, [FromBody] SendExpertMessageDto dto, CancellationToken ct = default) =>
        SendAsync(id, dto.Body, dto.ClientId, null, dto.ReplyToId, ct);

    /// <summary>POST /api/v1/expert-threads/{id}/messages/image — tin nhắn kèm ảnh (multipart: image, body, client_id).</summary>
    [HttpPost("{id:guid}/messages/image")]
    [EnableRateLimiting("expert_message_policy")]
    [RequestSizeLimit(MaxImageBytes + 64 * 1024)]
    public Task<IActionResult> SendImage(Guid id, [FromForm] IFormFile? image, [FromForm] string? body, [FromForm(Name = "client_id")] string? clientId, [FromForm(Name = "reply_to_id")] long? replyToId, CancellationToken ct = default) =>
        image == null || image.Length == 0
            ? Task.FromResult<IActionResult>(BadRequest(new { detail = "Vui lòng chọn một ảnh." }))
            : SendAsync(id, body, clientId, image, replyToId, ct);

    private async Task<IActionResult> SendAsync(Guid id, string? body, string? clientId, IFormFile? image, long? replyToId, CancellationToken ct)
    {
        var (thread, role) = await LoadAsync(id, ct);
        if (thread == null) return Missing();
        if (role == ExpertThreadRules.Expert && !User.IsExpert()) return ViewOnly();
        if (ExpertThreadRules.ValidateBody(body, image != null) is { } invalid) return BadRequest(new { detail = invalid });
        if (clientId != null && !ClientIdPattern.IsMatch(clientId)) return BadRequest(new { detail = "Mã lần gửi không hợp lệ." });

        var userId = CurrentUserId()!.Value;
        if (clientId != null && await FindSentAsync(id, userId, clientId, ct) is { } sent) return Ok(new { status = thread.Status, message = MapMessage(sent) });
        if (role == ExpertThreadRules.Expert && thread.AssignedExpertId is { } owner && owner != userId)
            return await AssignedElsewhereAsync(owner, ct);
        // Chỉ trích dẫn được tin trong cùng ca, để không lộ nội dung ca khác
        if (!await CanReplyToAsync(id, replyToId, ct)) return BadRequest(new { detail = "Tin được trả lời không thuộc ca này." });

        string? imageUrl = null, objectName = null;
        if (image != null)
        {
            var extension = Path.GetExtension(image.FileName);
            if (image.Length > MaxImageBytes || string.IsNullOrEmpty(extension) || !ImageTypes.TryGetValue(extension, out var contentType))
                return BadRequest(new { detail = "Ảnh vượt quá 10MB hoặc định dạng không hỗ trợ (JPG, PNG, WEBP)." });
            byte[] clean;
            try
            {
                // Cùng đường với ảnh khám: nhận dạng theo nội dung tệp và bỏ vị trí GPS trước khi lưu
                await using var input = image.OpenReadStream();
                clean = await ImageMetadataStripper.StripAsync(input, ct);
            }
            catch (InvalidDataException)
            {
                return UnprocessableEntity(new { detail = "Tệp hình ảnh bị lỗi cấu trúc hoặc không thể giải mã." });
            }
            objectName = $"expert_{Guid.NewGuid()}{extension.ToLowerInvariant()}";
            try
            {
                using var stream = new MemoryStream(clean);
                imageUrl = await _storage.UploadFileAsync(BucketName, objectName, stream, contentType, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return StatusCode(StatusCodes.Status503ServiceUnavailable, new { detail = "Chưa lưu được ảnh. Vui lòng thử lại sau." });
            }
        }

        var name = await _db.Users.Where(u => u.Id == userId).Select(u => u.FullName).FirstOrDefaultAsync(ct);
        if (ExpertThreadRules.AutoClaimsOnReply(role, thread.AssignedExpertId) && !await TryClaimAsync(thread.Id, userId, force: false, ct))
        {
            // Vừa có người khác nhận trong lúc đang gõ
            if (objectName != null) await TryDeleteAsync(objectName);
            var taker = await _db.ExpertThreads.Where(t => t.Id == thread.Id).Select(t => t.AssignedExpertId).FirstOrDefaultAsync(ct);
            if (taker is { } other && other != userId) return await AssignedElsewhereAsync(other, ct);
        }
        var message = _threads.Append(thread, userId, name ?? "Người dùng", role, ExpertThreadRules.Text, (body ?? string.Empty).Trim(), imageUrl, clientId, replyToId);
        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex)
        {
            if (objectName != null) await TryDeleteAsync(objectName);
            if (clientId != null && ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                _db.ChangeTracker.Clear();
                if (await FindSentAsync(id, userId, clientId, ct) is { } raced) return Ok(new { status = thread.Status, message = MapMessage(raced) });
            }
            throw;
        }
        return StatusCode(StatusCodes.Status201Created, new { status = thread.Status, message = MapMessage(message) });
    }

    private async Task<bool> CanReplyToAsync(Guid threadId, long? replyToId, CancellationToken ct) =>
        replyToId is not { } target
        || await _db.ExpertThreadMessages.AnyAsync(m => m.Id == target && m.ThreadId == threadId && m.Kind != ExpertThreadRules.Reopened, ct);

    private Task<ExpertThreadMessage?> FindSentAsync(Guid threadId, Guid userId, string clientId, CancellationToken ct) =>
        _db.ExpertThreadMessages.AsNoTracking().FirstOrDefaultAsync(m => m.ThreadId == threadId && m.SenderUserId == userId && m.ClientId == clientId, ct);

    private async Task TryDeleteAsync(string objectName)
    {
        try { await _storage.DeleteFileAsync(BucketName, objectName, CancellationToken.None); }
        catch (Exception) { /* Ảnh thừa trong kho không ảnh hưởng người dùng */ }
    }

    /// <summary>
    /// POST /api/v1/expert-threads/{id}/conclusion — chuyên gia chốt lại một phiếu chat đã được trả lời trước đó.
    /// Lần trả lời đầu vẫn qua /plan-approvals/{id}/review; ca khám ảnh qua /diagnose/{id}/expert-review.
    /// </summary>
    [HttpPost("{id:guid}/conclusion")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    [EnableRateLimiting("expert_message_policy")]
    public async Task<IActionResult> Conclude(Guid id, [FromBody] SendExpertMessageDto dto, CancellationToken ct = default)
    {
        if (CurrentUserId() is not { } userId) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        var thread = await Live().Include(t => t.PlanApproval).FirstOrDefaultAsync(t => t.Id == id, ct);
        if (thread == null) return Missing();
        if (thread.DiagnosisRecordId != null) return BadRequest(new { detail = "Ca khám ảnh: chốt ở phần kết luận của ca khám." });
        if (thread.PlanApproval != null && thread.PlanApproval.Status == "PENDING") return Conflict(new { detail = "Phiếu này chưa có quyết định đầu tiên. Hãy duyệt, sửa hoặc từ chối trước." });
        if (ExpertThreadRules.ValidateBody(dto.Body, false) is { } invalid) return BadRequest(new { detail = invalid });

        if (!await CanReplyToAsync(id, dto.ReplyToId, ct)) return BadRequest(new { detail = "Tin được trả lời không thuộc ca này." });
        if (thread.AssignedExpertId is { } owner && owner != userId) return await AssignedElsewhereAsync(owner, ct);
        if (thread.AssignedExpertId == null && !await TryClaimAsync(thread.Id, userId, force: false, ct))
        {
            var taker = await _db.ExpertThreads.Where(t => t.Id == thread.Id).Select(t => t.AssignedExpertId).FirstOrDefaultAsync(ct);
            if (taker is { } other && other != userId) return await AssignedElsewhereAsync(other, ct);
        }
        var actor = await _db.Users.Where(u => u.Id == userId).Select(u => new { u.FullName, u.Role }).FirstOrDefaultAsync(ct);
        var name = actor?.FullName ?? "Chuyên gia Lavitree";
        var role = actor?.Role ?? UserRoles.Expert;
        var body = dto.Body!.Trim();
        var message = _threads.Append(thread, userId, name, ExpertThreadRules.Expert, ExpertThreadRules.Conclusion, body, replyToId: dto.ReplyToId);

        // Nhật ký duyệt chỉ nối thêm; quyết định đầu tiên trên phiếu giữ nguyên. Ca "Hỏi chung" không có phiếu.
        if (thread.PlanApproval != null)
        {
            var audit = PlanApprovalsController.ParseAuditLog(thread.PlanApproval.AuditLogJson);
            audit.Add(new AuditEntryDto { Action = "FOLLOW_UP_CONCLUSION", ActorName = name, ActorRole = role, Note = body, At = message.CreatedAt });
            thread.PlanApproval.AuditLogJson = JsonSerializer.Serialize(audit);
        }
        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            return Conflict(new { detail = "Phiếu vừa được chuyên gia khác cập nhật. Vui lòng tải lại." });
        }
        return StatusCode(StatusCodes.Status201Created, new { status = thread.Status, message = MapMessage(message) });
    }

    /// <summary>
    /// POST /api/v1/expert-threads/{id}/claim?force= — nhận xử lý ca. Ca của người khác chỉ nhận lại khi force=true
    /// (giao diện hỏi lại trước). Một câu UPDATE có điều kiện: hai người bấm cùng lúc thì chỉ một người thắng.
    /// </summary>
    [HttpPost("{id:guid}/claim")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> ClaimCase(Guid id, [FromQuery] bool force = false, CancellationToken ct = default)
    {
        var (thread, role) = await LoadAsync(id, ct);
        if (thread == null) return Missing();
        if (role != ExpertThreadRules.Expert) return BadRequest(new { detail = "Đây là ca của chính bạn, không nhận xử lý được." });
        var me = CurrentUserId()!.Value;
        var previous = thread.AssignedExpertId;

        if (!await TryClaimAsync(id, me, force, ct))
        {
            var owner = await _db.ExpertThreads.Where(t => t.Id == id).Select(t => t.AssignedExpertId).FirstOrDefaultAsync(ct);
            if (owner is { } other && other != me) return await AssignedElsewhereAsync(other, ct);
        }
        else if (force && previous is { } prior && prior != me)
        {
            var priorName = await _db.Users.Where(u => u.Id == prior).Select(u => u.FullName).FirstOrDefaultAsync(ct) ?? "chuyên gia khác";
            AdminAudit.Add(_db, User, AdminActions.CaseTakeover, "CASE", id, $"Nhận lại ca đang do {priorName} xử lý");
            await _db.SaveChangesAsync(ct);
        }
        var name = await _db.Users.Where(u => u.Id == me).Select(u => u.FullName).FirstOrDefaultAsync(ct);
        return Ok(new { assigned_expert_id = me, assigned_expert_name = name });
    }

    /// <summary>DELETE /api/v1/expert-threads/{id}/claim — trả ca về "chưa ai nhận". Chỉ người đang giữ ca làm được.</summary>
    [HttpDelete("{id:guid}/claim")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> ReleaseCase(Guid id, CancellationToken ct = default)
    {
        var (thread, role) = await LoadAsync(id, ct);
        if (thread == null || role != ExpertThreadRules.Expert) return Missing();
        var me = CurrentUserId()!.Value;
        var changed = await _db.ExpertThreads.Where(t => t.Id == id && t.AssignedExpertId == me)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.AssignedExpertId, (Guid?)null).SetProperty(t => t.AssignedAt, (DateTime?)null), ct);
        return changed == 0 ? Conflict(new { detail = "Bạn không giữ ca này." }) : NoContent();
    }

    /// <summary>Gán ca cho mình. Không force: chỉ khi ca chưa ai nhận hoặc đã là của mình. Trả về true nếu sau lệnh ca là của mình.</summary>
    private async Task<bool> TryClaimAsync(Guid threadId, Guid me, bool force, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var query = _db.ExpertThreads.Where(t => t.Id == threadId);
        if (!force) query = query.Where(t => t.AssignedExpertId == null || t.AssignedExpertId == me);
        var changed = await query.ExecuteUpdateAsync(s => s
            .SetProperty(t => t.AssignedAt, t => t.AssignedExpertId == me ? t.AssignedAt : now)
            .SetProperty(t => t.AssignedExpertId, me), ct);
        return changed > 0;
    }

    private async Task<IActionResult> AssignedElsewhereAsync(Guid owner, CancellationToken ct)
    {
        var name = await _db.Users.Where(u => u.Id == owner).Select(u => u.FullName).FirstOrDefaultAsync(ct) ?? "Chuyên gia khác";
        return Conflict(new { code = ExpertThreadRules.AssignedToOtherCode, assigned_expert_name = name, detail = $"{name} đang xử lý ca này." });
    }

    /// <summary>POST /api/v1/expert-threads/{id}/read — đã đọc tới tin này. Mốc chỉ tiến, không lùi.</summary>
    [HttpPost("{id:guid}/read")]
    public async Task<IActionResult> MarkRead(Guid id, [FromBody] MarkExpertReadDto dto, CancellationToken ct = default)
    {
        var (thread, role) = await LoadAsync(id, ct);
        if (thread == null) return Missing();
        // Quản trị viên chỉ xem: không xóa dấu "tin mới" của chuyên gia
        if (role == ExpertThreadRules.Expert && !User.IsExpert()) return NoContent();
        var at = await _db.ExpertThreadMessages.Where(m => m.ThreadId == id && m.Id == dto.MessageId).Select(m => (DateTime?)m.CreatedAt).FirstOrDefaultAsync(ct);
        if (at == null) return BadRequest(new { detail = "Tin nhắn không thuộc ca này." });
        if (role == ExpertThreadRules.Expert)
            await _db.ExpertThreads.Where(t => t.Id == id && (t.ExpertLastReadAt == null || t.ExpertLastReadAt < at))
                .ExecuteUpdateAsync(s => s.SetProperty(t => t.ExpertLastReadAt, at), ct);
        else
            await _db.ExpertThreads.Where(t => t.Id == id && (t.FarmerLastReadAt == null || t.FarmerLastReadAt < at))
                .ExecuteUpdateAsync(s => s.SetProperty(t => t.FarmerLastReadAt, at), ct);
        return NoContent();
    }
}

public class SendExpertMessageDto
{
    [JsonPropertyName("body")]
    public string? Body { get; set; }

    [JsonPropertyName("client_id")]
    public string? ClientId { get; set; }

    [JsonPropertyName("reply_to_id")]
    public long? ReplyToId { get; set; }
}

public class MarkExpertReadDto
{
    [JsonPropertyName("message_id")]
    public long MessageId { get; set; }
}
