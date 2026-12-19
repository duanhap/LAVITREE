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

    private IActionResult Missing() => NotFound(new { detail = "Không tìm thấy ca tư vấn này." });

    /// <summary>Ca còn hiệu lực: ca khám hoặc phiếu chat chưa bị xóa.</summary>
    private IQueryable<ExpertThread> Live() => _db.ExpertThreads.Where(t => !t.IsDeleted
        && (t.DiagnosisRecord == null || !t.DiagnosisRecord.IsDeleted)
        && (t.PlanApproval == null || !t.PlanApproval.IsDeleted));

    /// <summary>Vai của người gọi trên ca này; null = không được vào. Chủ ca luôn là nông dân, kể cả khi có quyền quản trị.</summary>
    private string? RoleOn(ExpertThread thread, Guid userId) =>
        thread.UserId == userId ? ExpertThreadRules.Farmer : User.IsAdmin() ? ExpertThreadRules.Expert : null;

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
                kind = r.Thread.DiagnosisRecordId != null ? "diagnosis" : "chat",
                status = r.Thread.Status,
                unread = r.Unread,
                last_activity_at = r.Thread.LastActivityAt,
                farmer_name = asExpert ? r.Thread.User.FullName : null,
                farmer_phone = asExpert ? r.Thread.User.Phone : null,
                assigned_expert_id = asExpert ? r.Thread.AssignedExpertId : null,
                assigned_expert_name = asExpert && r.Thread.AssignedExpert != null ? r.Thread.AssignedExpert.FullName : null,
                diagnosis_id = r.Thread.DiagnosisRecordId,
                approval_id = r.Thread.PlanApprovalId,
                title = r.Thread.DiagnosisRecord != null
                    ? r.Thread.DiagnosisRecord.Disease.Plant.Name + " · " + r.Thread.DiagnosisRecord.Disease.CommonNameVi
                    : r.Thread.PlanApproval!.UserQuestion,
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
    [Authorize(Policy = AuthPolicies.AdminOnly)]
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
        var scope = ExpertThreadRules.ExpertQueueFor(Live(), adminId);
        // Tìm theo tên, SĐT nông dân, tên bệnh hoặc câu hỏi (không phân biệt hoa thường)
        var term = ExpertThreadRules.NormalizeSearch(q);
        if (term != null)
        {
            var like = $"%{term}%";
            scope = scope.Where(t =>
                EF.Functions.ILike(t.User.FullName, like)
                || (t.User.Phone != null && EF.Functions.ILike(t.User.Phone, like))
                || (t.DiagnosisRecord != null && EF.Functions.ILike(t.DiagnosisRecord.Disease.CommonNameVi, like))
                || (t.PlanApproval != null && EF.Functions.ILike(t.PlanApproval.UserQuestion, like)));
        }
        return await ListAsync(scope, asExpert: true, normalized, unread, page, pageSize, ct, assignedFilter, adminId);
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
        if (ownerId == null || (ownerId != userId && !User.IsAdmin())) return Missing();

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
            kind = thread.DiagnosisRecordId != null ? "diagnosis" : "chat",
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
            messages = rows.Select(MapMessage)
        });
    }

    /// <summary>POST /api/v1/expert-threads/{id}/messages — nhắn tin. Nông dân nhắn sau khi đã chốt thì ca được mở lại.</summary>
    [HttpPost("{id:guid}/messages")]
    [EnableRateLimiting("expert_message_policy")]
    public Task<IActionResult> Send(Guid id, [FromBody] SendExpertMessageDto dto, CancellationToken ct = default) =>
        SendAsync(id, dto.Body, dto.ClientId, null, ct);

    /// <summary>POST /api/v1/expert-threads/{id}/messages/image — tin nhắn kèm ảnh (multipart: image, body, client_id).</summary>
    [HttpPost("{id:guid}/messages/image")]
    [EnableRateLimiting("expert_message_policy")]
    [RequestSizeLimit(MaxImageBytes + 64 * 1024)]
    public Task<IActionResult> SendImage(Guid id, [FromForm] IFormFile? image, [FromForm] string? body, [FromForm(Name = "client_id")] string? clientId, CancellationToken ct = default) =>
        image == null || image.Length == 0
            ? Task.FromResult<IActionResult>(BadRequest(new { detail = "Vui lòng chọn một ảnh." }))
            : SendAsync(id, body, clientId, image, ct);

    private async Task<IActionResult> SendAsync(Guid id, string? body, string? clientId, IFormFile? image, CancellationToken ct)
    {
        var (thread, role) = await LoadAsync(id, ct);
        if (thread == null) return Missing();
        if (ExpertThreadRules.ValidateBody(body, image != null) is { } invalid) return BadRequest(new { detail = invalid });
        if (clientId != null && !ClientIdPattern.IsMatch(clientId)) return BadRequest(new { detail = "Mã lần gửi không hợp lệ." });

        var userId = CurrentUserId()!.Value;
        if (clientId != null && await FindSentAsync(id, userId, clientId, ct) is { } sent) return Ok(new { status = thread.Status, message = MapMessage(sent) });
        if (role == ExpertThreadRules.Expert && thread.AssignedExpertId is { } owner && owner != userId)
            return await AssignedElsewhereAsync(owner, ct);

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
        var message = _threads.Append(thread, userId, name ?? "Người dùng", role, ExpertThreadRules.Text, (body ?? string.Empty).Trim(), imageUrl, clientId);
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
    [Authorize(Policy = AuthPolicies.AdminOnly)]
    [EnableRateLimiting("expert_message_policy")]
    public async Task<IActionResult> Conclude(Guid id, [FromBody] SendExpertMessageDto dto, CancellationToken ct = default)
    {
        if (CurrentUserId() is not { } userId) return Unauthorized(new { detail = "Không xác định được tài khoản." });
        var thread = await Live().Include(t => t.PlanApproval).FirstOrDefaultAsync(t => t.Id == id, ct);
        if (thread == null) return Missing();
        if (thread.PlanApproval == null) return BadRequest(new { detail = "Ca khám ảnh: chốt ở phần kết luận của ca khám." });
        if (thread.PlanApproval.Status == "PENDING") return Conflict(new { detail = "Phiếu này chưa có quyết định đầu tiên. Hãy duyệt, sửa hoặc từ chối trước." });
        if (ExpertThreadRules.ValidateBody(dto.Body, false) is { } invalid) return BadRequest(new { detail = invalid });

        if (thread.AssignedExpertId is { } owner && owner != userId) return await AssignedElsewhereAsync(owner, ct);
        if (thread.AssignedExpertId == null && !await TryClaimAsync(thread.Id, userId, force: false, ct))
        {
            var taker = await _db.ExpertThreads.Where(t => t.Id == thread.Id).Select(t => t.AssignedExpertId).FirstOrDefaultAsync(ct);
            if (taker is { } other && other != userId) return await AssignedElsewhereAsync(other, ct);
        }
        var name = await _db.Users.Where(u => u.Id == userId).Select(u => u.FullName).FirstOrDefaultAsync(ct) ?? "Chuyên gia Lavitree";
        var body = dto.Body!.Trim();
        var message = _threads.Append(thread, userId, name, ExpertThreadRules.Expert, ExpertThreadRules.Conclusion, body);

        // Nhật ký duyệt chỉ nối thêm; quyết định đầu tiên trên phiếu giữ nguyên
        var audit = PlanApprovalsController.ParseAuditLog(thread.PlanApproval.AuditLogJson);
        audit.Add(new AuditEntryDto { Action = "FOLLOW_UP_CONCLUSION", ActorName = name, ActorRole = "ADMIN", Note = body, At = message.CreatedAt });
        thread.PlanApproval.AuditLogJson = JsonSerializer.Serialize(audit);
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
    [Authorize(Policy = AuthPolicies.AdminOnly)]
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
    [Authorize(Policy = AuthPolicies.AdminOnly)]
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
}

public class MarkExpertReadDto
{
    [JsonPropertyName("message_id")]
    public long MessageId { get; set; }
}
