using System.Linq;
using System.Security.Claims;
using Lavitree.Api.Services;
using Lavitree.Domain.Entities;
using Xunit;

namespace Lavitree.Application.Tests;

public class AdminAuditTests
{
    [Fact]
    public void Summary_is_single_line_and_capped()
    {
        Assert.Equal("a b", AdminAudit.Clip(" a\nb "));
        var longText = new string('x', 500);
        var clipped = AdminAudit.Clip(longText);
        Assert.Equal(AdminAudit.MaxSummaryLength, clipped.Length);
        Assert.EndsWith("…", clipped);
        Assert.Equal(string.Empty, AdminAudit.Clip(null));
    }

    [Fact]
    public void Every_action_code_fits_the_column()
    {
        Assert.All(AdminActions.All, a => Assert.InRange(a.Length, 1, 40));
        Assert.Equal(AdminActions.All.Length, AdminActions.All.Distinct().Count());
    }

    [Fact]
    public void Actor_comes_from_the_token()
    {
        var id = System.Guid.NewGuid();
        var user = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim(ClaimTypes.NameIdentifier, id.ToString()) }));
        Assert.Equal(id, AdminAudit.ActorId(user));
        Assert.Null(AdminAudit.ActorId(new ClaimsPrincipal(new ClaimsIdentity())));
    }
}
