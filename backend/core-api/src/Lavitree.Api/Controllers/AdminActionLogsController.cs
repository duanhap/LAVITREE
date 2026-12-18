using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Api.Security;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Api.Controllers;

/// <summary>GET /api/v1/admin/action-logs — xem ai đã đổi quyền, khóa, sửa kho, nhận lại ca. Chỉ đọc.</summary>
[ApiController]
[Route("api/v1/admin/action-logs")]
[Authorize(Policy = AuthPolicies.AdminOnly)]
public class AdminActionLogsController : ControllerBase
{
    private const int MaxPageSize = 50;
    private readonly LavitreeDbContext _db;

    public AdminActionLogsController(LavitreeDbContext db) => _db = db;

    [HttpGet]
    public async Task<IActionResult> List(
        [FromQuery] string? action = null,
        [FromQuery] int page = 1,
        [FromQuery(Name = "page_size")] int pageSize = 20,
        CancellationToken ct = default)
    {
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, MaxPageSize);
        var query = _db.AdminActionLogs.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(action))
        {
            var wanted = action.Trim().ToUpperInvariant();
            if (!AdminActions.All.Contains(wanted)) return BadRequest(new { detail = "Loại thao tác không hợp lệ." });
            query = query.Where(l => l.Action == wanted);
        }

        var total = await query.CountAsync(ct);
        var items = await query
            .OrderByDescending(l => l.CreatedAt)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(l => new
            {
                id = l.Id,
                created_at = l.CreatedAt,
                actor_name = l.Actor != null ? l.Actor.FullName : null,
                actor_email = l.Actor != null ? l.Actor.Email : null,
                action = l.Action,
                target_type = l.TargetType,
                target_id = l.TargetId,
                summary = l.Summary
            })
            .ToListAsync(ct);
        return Ok(new { total, page, page_size = pageSize, items });
    }
}
