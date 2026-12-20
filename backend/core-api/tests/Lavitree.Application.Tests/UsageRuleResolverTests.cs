using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Xunit;

namespace Lavitree.Application.Tests;

public class UsageRuleResolverTests
{
    private static readonly Disease Scab = new() { Id = 7, PlantId = 3, ClassCode = "Apple___Apple_scab" };

    private static ProductUsageRule Rule(bool verified, int? diseaseId = null) => new()
    {
        PlantId = 3,
        DiseaseId = diseaseId,
        IsVerified = verified,
        DosageInstruction = diseaseId == null ? "liều cây" : "liều bệnh",
        Profile = new UsageProfile { DoseAmount = 50, DoseUnit = "g", WaterLiters = 16 },
    };

    [Fact]
    public void UnverifiedCropDose_IsNotGivenToLavi()
    {
        var bare = UsageRuleResolver.ResolveForDisease(new Product(), new[] { Rule(false) }, Scab);
        Assert.Equal("NONE", bare.Scope);
        Assert.Null(bare.DoseText);
        Assert.Null(bare.DosageInstruction);

        var withLabel = UsageRuleResolver.ResolveForDisease(new Product { DosageInstruction = "liều bao bì" }, new[] { Rule(false) }, Scab);
        Assert.Equal("PACKAGE", withLabel.Scope);
        Assert.Equal("liều bao bì", withLabel.DosageInstruction);
    }

    [Fact]
    public void VerifiedCropDose_IsUsed_WhileDiseaseDoseStillWaits()
    {
        var view = UsageRuleResolver.ResolveForDisease(new Product(), new[] { Rule(false, diseaseId: 7), Rule(true) }, Scab);
        Assert.Equal("PLANT", view.Scope);
        Assert.Equal("liều cây", view.DosageInstruction);
        Assert.True(view.IsVerified);
    }

    [Theory]
    [InlineData("Trên cây Cà chua:\n• Liều lượng: 50 g", "")]
    [InlineData("Công dụng: trừ nấm\nHướng dẫn sử dụng: Trên cây Táo: pha 50 g", "Công dụng: trừ nấm\nHướng dẫn sử dụng:")]
    [InlineData("Pha 1 gói, phun trên cây khi trời mát", "Pha 1 gói, phun trên cây khi trời mát")]
    [InlineData(null, "")]
    public void CropDoseCopiedIntoGeneralDose_IsHidden(string? stored, string shown) =>
        Assert.Equal(shown, UsageRuleResolver.GeneralDosageText(stored));
}
