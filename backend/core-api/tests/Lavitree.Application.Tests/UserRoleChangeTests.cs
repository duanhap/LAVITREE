using System.Security.Claims;
using Lavitree.Api.Security;
using Lavitree.Api.Services;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;

namespace Lavitree.Application.Tests;

/// <summary>Đổi vai trò: chỉ nhận ba vai trò, quản trị viên không tự hạ quyền, vé cũ hết dùng được.</summary>
public class UserRoleChangeTests
{
    private static readonly Guid Admin = Guid.NewGuid();
    private static readonly Guid Other = Guid.NewGuid();

    [Theory]
    [InlineData("FARMER")]
    [InlineData("expert")]
    [InlineData(" Admin ")]
    public void Admin_can_give_any_known_role_to_others(string role) => Assert.Null(UserRoles.ValidateChange(Admin, Other, role));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("SUPERADMIN")]
    [InlineData("ADMIN,EXPERT")]
    public void Unknown_role_is_refused(string? role)
    {
        Assert.NotNull(UserRoles.ValidateChange(Admin, Other, role));
        Assert.Null(UserRoles.Normalize(role));
    }

    [Theory]
    [InlineData("FARMER")]
    [InlineData("EXPERT")]
    public void Admin_cannot_demote_self(string role) => Assert.NotNull(UserRoles.ValidateChange(Admin, Admin, role));

    private static async Task<TokenValidatedContext> Validate(string tokenRole, string currentRole, bool forget = false)
    {
        var id = Guid.NewGuid();
        using var cache = new MemoryCache(new MemoryCacheOptions());
        cache.Set($"auth:user-role:{id}", currentRole);
        if (forget) TokenRevocationCheck.Forget(cache, id);
        var services = new ServiceCollection().AddSingleton<IMemoryCache>(cache).BuildServiceProvider();
        var context = new TokenValidatedContext(
            new DefaultHttpContext { RequestServices = services },
            new AuthenticationScheme(JwtBearerDefaults.AuthenticationScheme, null, typeof(JwtBearerHandler)),
            new JwtBearerOptions())
        {
            Principal = new ClaimsPrincipal(new ClaimsIdentity(
                new[] { new Claim(ClaimTypes.NameIdentifier, id.ToString()), new Claim(ClaimTypes.Role, tokenRole) }, "test"))
        };
        await TokenRevocationCheck.ValidateAsync(context);
        return context;
    }

    [Theory]
    [InlineData("ADMIN", "EXPERT")]
    [InlineData("EXPERT", "FARMER")]
    [InlineData("FARMER", "EXPERT")]
    [InlineData("EXPERT", "ADMIN")]
    [InlineData("EXPERT", "")]
    public async Task Old_token_is_refused_after_a_role_change(string tokenRole, string currentRole) =>
        Assert.NotNull((await Validate(tokenRole, currentRole)).Result?.Failure);

    [Theory]
    [InlineData("ADMIN")]
    [InlineData("EXPERT")]
    [InlineData("FARMER")]
    public async Task Token_with_the_current_role_passes(string role) => Assert.Null((await Validate(role, role)).Result);

    [Fact]
    public async Task Forget_makes_the_next_call_read_the_database_again() =>
        // Không còn vai trò đã nhớ thì phải hỏi CSDL (ở đây không đăng ký nên ném lỗi)
        await Assert.ThrowsAsync<InvalidOperationException>(() => Validate("ADMIN", "ADMIN", forget: true));

    [Fact]
    public void Audit_line_says_when_an_expert_did_it()
    {
        using var db = new LavitreeDbContext(new DbContextOptionsBuilder<LavitreeDbContext>().UseNpgsql("Host=khong-ket-noi").Options);
        var expert = AdminAudit.Add(db, EndpointPolicyTests.UserWith("EXPERT"), AdminActions.CaseTakeover, "CASE", null, "Nhận lại ca");
        var admin = AdminAudit.Add(db, EndpointPolicyTests.UserWith("ADMIN"), AdminActions.CaseTakeover, "CASE", null, "Nhận lại ca");
        Assert.Equal("[Chuyên gia] Nhận lại ca", expert.Summary);
        Assert.Equal("Nhận lại ca", admin.Summary);
        Assert.NotNull(expert.ActorUserId);
    }
}
