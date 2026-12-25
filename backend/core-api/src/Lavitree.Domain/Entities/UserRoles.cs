using System;
using System.Linq;

namespace Lavitree.Domain.Entities;

/// <summary>
/// Ba vai trò của tài khoản. Nông dân tự đăng ký; chuyên gia và quản trị viên do quản trị viên gán.
/// Vai trò lạ (không nằm trong danh sách) không được thêm quyền gì.
/// </summary>
public static class UserRoles
{
    /// <summary>Nông dân: khám lá, chat, kế hoạch, đơn hàng của chính mình.</summary>
    public const string Farmer = "FARMER";
    /// <summary>Chuyên gia: trả lời và kết luận ca, duyệt phác đồ, tri thức, sổ tay và liều thuốc.</summary>
    public const string Expert = "EXPERT";
    /// <summary>Quản trị viên: tài khoản, đơn hàng, kho, giám sát; làm được cả việc của chuyên gia.</summary>
    public const string Admin = "ADMIN";

    public static readonly string[] All = { Farmer, Expert, Admin };

    /// <summary>Chuẩn hóa vai trò gửi lên; null = không hợp lệ.</summary>
    public static string? Normalize(string? role)
    {
        var value = (role ?? string.Empty).Trim().ToUpperInvariant();
        return All.Contains(value) ? value : null;
    }

    /// <summary>
    /// Kiểm tra một lần đổi vai trò. Trả về câu báo lỗi, null = được đổi.
    /// Quyền gọi API (chỉ ADMIN) đã chặn ở policy; ở đây chặn vai trò lạ và quản trị viên tự hạ quyền
    /// (để hệ thống luôn còn ít nhất một quản trị viên).
    /// </summary>
    public static string? ValidateChange(Guid? actorId, Guid targetId, string? role)
    {
        var wanted = Normalize(role);
        if (wanted == null) return "Vai trò chỉ chấp nhận FARMER, EXPERT hoặc ADMIN.";
        if (actorId == targetId && wanted != Admin) return "Không thể tự hạ quyền tài khoản đang đăng nhập.";
        return null;
    }
}
