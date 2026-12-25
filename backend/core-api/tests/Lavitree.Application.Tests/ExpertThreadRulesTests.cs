using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Xunit;

namespace Lavitree.Application.Tests;

public class ExpertThreadRulesTests
{
    [Theory]
    // Nông dân bổ sung khi đang chờ: vẫn chờ. Hỏi lại sau khi chốt: mở lại.
    [InlineData("WAITING", "FARMER", "TEXT", "WAITING")]
    [InlineData("DISCUSSING", "FARMER", "TEXT", "DISCUSSING")]
    [InlineData("CLOSED", "FARMER", "TEXT", "DISCUSSING")]
    [InlineData("WAITING", "EXPERT", "TEXT", "DISCUSSING")]
    [InlineData("CLOSED", "EXPERT", "TEXT", "CLOSED")]
    [InlineData("WAITING", "EXPERT", "CONCLUSION", "CLOSED")]
    [InlineData("DISCUSSING", "EXPERT", "CONCLUSION", "CLOSED")]
    public void Next_status(string current, string role, string kind, string expected) =>
        Assert.Equal(expected, ExpertThreadRules.NextStatus(current, role, kind));

    [Fact]
    public void Only_the_farmer_reopens_a_closed_case()
    {
        Assert.True(ExpertThreadRules.Reopens("CLOSED", "FARMER", "TEXT"));
        Assert.False(ExpertThreadRules.Reopens("CLOSED", "EXPERT", "TEXT"));
        Assert.False(ExpertThreadRules.Reopens("DISCUSSING", "FARMER", "TEXT"));
    }

    [Fact]
    public void Body_is_required_unless_there_is_an_image_and_has_a_limit()
    {
        Assert.NotNull(ExpertThreadRules.ValidateBody("   ", false));
        Assert.Null(ExpertThreadRules.ValidateBody(null, true));
        Assert.Null(ExpertThreadRules.ValidateBody(new string('a', ExpertThreadRules.MaxBodyLength), false));
        Assert.NotNull(ExpertThreadRules.ValidateBody(new string('a', ExpertThreadRules.MaxBodyLength + 1), false));
    }

    [Fact]
    public void Conclusion_text_stands_on_its_own()
    {
        Assert.StartsWith("Không nên làm theo", ExpertThreadRules.PlanConclusionText("REJECTED", null, "Sắp hái."));
        Assert.Equal("Dùng Trichoderma.\n\nSắp hái.", ExpertThreadRules.PlanConclusionText("MODIFIED", " Dùng Trichoderma. ", "Sắp hái."));
        Assert.Contains("Đốm vòng", ExpertThreadRules.DiagnosisConclusionText("INCORRECT", "Đốm vòng", "Cắt lá."));
        Assert.Equal("Cắt lá.", ExpertThreadRules.DiagnosisConclusionText(null, null, "Cắt lá."));
    }

    [Fact]
    public void Expert_queue_hides_cases_the_expert_opened_as_a_farmer()
    {
        var admin = Guid.NewGuid();
        var farmer = Guid.NewGuid();
        var threads = new[]
        {
            new ExpertThread { UserId = admin, User = new User { Role = "EXPERT" } },
            new ExpertThread { UserId = farmer, User = new User { Role = "FARMER" } },
            new ExpertThread { UserId = Guid.NewGuid(), User = new User { Role = "ADMIN" } }, // ca thử của quản trị viên
        }.AsQueryable();

        var queue = ExpertThreadRules.ExpertQueueFor(threads, admin).ToList();

        Assert.Single(queue);
        Assert.Equal(farmer, queue[0].UserId);
    }

    [Fact]
    public void Claim_rules()
    {
        var me = Guid.NewGuid();
        var other = Guid.NewGuid();
        Assert.Equal(ExpertThreadRules.ClaimOutcome.Claimed, ExpertThreadRules.Claim(null, me, force: false));
        Assert.Equal(ExpertThreadRules.ClaimOutcome.AlreadyMine, ExpertThreadRules.Claim(me, me, force: false));
        Assert.Equal(ExpertThreadRules.ClaimOutcome.TakenByOther, ExpertThreadRules.Claim(other, me, force: false));
        Assert.Equal(ExpertThreadRules.ClaimOutcome.TakenOver, ExpertThreadRules.Claim(other, me, force: true));
    }

    [Fact]
    public void Only_an_expert_reply_on_an_unassigned_case_claims_it()
    {
        Assert.True(ExpertThreadRules.AutoClaimsOnReply("EXPERT", null));
        Assert.False(ExpertThreadRules.AutoClaimsOnReply("EXPERT", Guid.NewGuid()));
        Assert.False(ExpertThreadRules.AutoClaimsOnReply("FARMER", null));
    }

    [Theory]
    [InlineData(null, null)]
    [InlineData("", null)]
    [InlineData("all", null)]
    [InlineData("ME", "me")]
    [InlineData(" none ", "none")]
    [InlineData("someone", "invalid")]
    public void Assigned_filter(string? input, string? expected) =>
        Assert.Equal(expected, ExpertThreadRules.NormalizeAssignedFilter(input));

    [Fact]
    public void Held_by_other_only_when_someone_else_holds_the_case()
    {
        var me = Guid.NewGuid();
        Assert.False(ExpertThreadRules.HeldByOther(null, me));
        Assert.False(ExpertThreadRules.HeldByOther(me, me));
        Assert.True(ExpertThreadRules.HeldByOther(Guid.NewGuid(), me));
    }

    [Theory]
    [InlineData(null, null)]
    [InlineData("   ", null)]
    [InlineData(" Nguyễn  Văn ", "Nguyễn Văn")]
    [InlineData("09%12_3", "09 12 3")]
    [InlineData("%%", null)]
    public void Search_term_is_trimmed_and_wildcard_free(string? input, string? expected) =>
        Assert.Equal(expected, ExpertThreadRules.NormalizeSearch(input));

    [Fact]
    public void Case_card_always_stands_before_its_first_message()
    {
        var created = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc);
        Assert.Equal(created, ExpertThreadRules.CaseOpenedAt(created, null));
        Assert.Equal(created, ExpertThreadRules.CaseOpenedAt(created, created.AddMinutes(5)));
        Assert.True(ExpertThreadRules.CaseOpenedAt(created, created) < created);
        Assert.True(ExpertThreadRules.CaseOpenedAt(created, created.AddDays(-14)) < created.AddDays(-14));
    }
}
