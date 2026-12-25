using System;

namespace Lavitree.Domain.Entities;

/// <summary>
/// Nhật ký thao tác nhạy cảm của admin (đổi quyền, khóa, đặt lại mật khẩu, sửa kho, nhận lại ca người khác).
/// Chỉ thêm, không sửa, không xóa mềm. Không lưu mật khẩu hay dữ liệu nhạy cảm, chỉ mô tả ngắn.
/// </summary>
public class AdminActionLog
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>Admin thực hiện. Xóa tài khoản admin thì giữ dòng nhật ký (null).</summary>
    public Guid? ActorUserId { get; set; }
    public User? Actor { get; set; }

    /// <summary>Xem <see cref="AdminActions"/>.</summary>
    public string Action { get; set; } = string.Empty;

    /// <summary>USER, PRODUCT, CASE, PLAN, DIAGNOSIS.</summary>
    public string TargetType { get; set; } = string.Empty;
    public string? TargetId { get; set; }

    /// <summary>Một câu tiếng Việt cho người đọc, ví dụ "a@b.vn: FARMER → ADMIN".</summary>
    public string Summary { get; set; } = string.Empty;
}

public static class AdminActions
{
    public const string UserRole = "USER_ROLE";
    public const string UserCreate = "USER_CREATE";
    public const string UserLock = "USER_LOCK";
    public const string UserUnlock = "USER_UNLOCK";
    public const string UserResetPassword = "USER_RESET_PASSWORD";
    public const string ProductStock = "PRODUCT_STOCK";
    public const string ProductAllowed = "PRODUCT_ALLOWED";
    public const string DoseSave = "DOSE_SAVE";
    public const string DoseDelete = "DOSE_DELETE";
    public const string CaseTakeover = "CASE_TAKEOVER";

    public static readonly string[] All =
    {
        UserRole, UserCreate, UserLock, UserUnlock, UserResetPassword, ProductStock, ProductAllowed, DoseSave, DoseDelete, CaseTakeover
    };
}
