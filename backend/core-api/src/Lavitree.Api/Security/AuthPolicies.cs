using System.Security.Claims;
using Lavitree.Domain.Entities;
using Microsoft.AspNetCore.Authorization;

namespace Lavitree.Api.Security;

/// <summary>Tên policy phân quyền dùng chung (BUG-18).</summary>
public static class AuthPolicies
{
    /// <summary>Chỉ role ADMIN: tài khoản, đơn hàng, kho, giám sát, thống kê, danh mục chất cấm.</summary>
    public const string AdminOnly = "AdminOnly";

    /// <summary>EXPERT hoặc ADMIN: ca chuyên gia, duyệt phác đồ, tri thức, sổ tay, liều thuốc.</summary>
    public const string ExpertOrAdmin = "ExpertOrAdmin";

    /// <summary>Khai báo policy ở một chỗ để Program.cs và bài kiểm thử dùng đúng cùng một luật.</summary>
    public static void Configure(AuthorizationOptions options)
    {
        options.AddPolicy(AdminOnly, policy => policy.RequireAuthenticatedUser().RequireRole(UserRoles.Admin));
        options.AddPolicy(ExpertOrAdmin, policy => policy.RequireAuthenticatedUser().RequireRole(UserRoles.Expert, UserRoles.Admin));
    }
}

public static class ClaimsPrincipalExtensions
{
    /// <summary>
    /// Dùng cho API công khai nhưng Admin thấy thêm dữ liệu.
    /// API chỉ dành cho Admin thì dùng policy AdminOnly, không tự kiểm tra trong hàm.
    /// </summary>
    public static bool IsAdmin(this ClaimsPrincipal user) => HasRole(user, UserRoles.Admin);

    /// <summary>
    /// Chuyên gia hoặc quản trị viên: thấy bài chưa duyệt, ca của nông dân.
    /// API chỉ dành cho hai vai trò này thì dùng policy ExpertOrAdmin.
    /// </summary>
    public static bool IsExpertOrAdmin(this ClaimsPrincipal user) => HasRole(user, UserRoles.Expert) || IsAdmin(user);

    private static bool HasRole(ClaimsPrincipal user, string role) =>
        user.Identity?.IsAuthenticated == true && (user.IsInRole(role) || user.HasClaim("role", role));
}
