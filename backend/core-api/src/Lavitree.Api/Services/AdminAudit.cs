using System;
using System.Security.Claims;
using Lavitree.Api.Security;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;

namespace Lavitree.Api.Services;

/// <summary>
/// Ghi một dòng nhật ký thao tác nhạy cảm (quản trị viên hoặc chuyên gia) vào DbContext. Dòng được lưu cùng SaveChanges của thao tác,
/// nên thao tác thất bại thì không có nhật ký, và đã lưu thao tác thì chắc chắn có nhật ký.
/// </summary>
public static class AdminAudit
{
    public const int MaxSummaryLength = 300;

    /// <summary>
    /// Người không phải quản trị viên thì ghi rõ vai trò lúc làm vào mô tả: đổi vai trò về sau không làm sai dòng cũ.
    /// </summary>
    public static AdminActionLog Add(
        LavitreeDbContext db, ClaimsPrincipal user, string action, string targetType, object? targetId, string summary)
    {
        var entry = new AdminActionLog
        {
            ActorUserId = ActorId(user),
            Action = action,
            TargetType = targetType,
            TargetId = targetId?.ToString(),
            Summary = Clip(user.IsAdmin() ? summary : $"[Chuyên gia] {summary}")
        };
        db.AdminActionLogs.Add(entry);
        return entry;
    }

    public static Guid? ActorId(ClaimsPrincipal user)
    {
        var raw = user.FindFirstValue(ClaimTypes.NameIdentifier) ?? user.FindFirstValue("sub");
        return Guid.TryParse(raw, out var id) ? id : null;
    }

    public static string Clip(string? summary)
    {
        var text = (summary ?? string.Empty).Replace('\n', ' ').Replace('\r', ' ').Trim();
        return text.Length <= MaxSummaryLength ? text : text[..(MaxSummaryLength - 1)] + "…";
    }
}
