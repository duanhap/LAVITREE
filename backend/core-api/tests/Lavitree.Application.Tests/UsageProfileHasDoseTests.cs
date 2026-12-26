using Lavitree.Domain.Entities;
using Xunit;

namespace Lavitree.Application.Tests;

public class UsageProfileHasDoseTests
{
    [Fact]
    public void HasDose_NeedsAnActualDose()
    {
        Assert.False(new UsageProfile().HasDose);
        Assert.False(new UsageProfile { Method = "Phun ướt đều hai mặt lá", IntervalDays = new NumberRange { Min = 7, Max = 10 } }.HasDose);
        Assert.False(new UsageProfile { DoseAmount = 50 }.HasDose); // thiếu đơn vị
        Assert.False(new UsageProfile { DoseAmount = 0, DoseUnit = "g" }.HasDose);
        Assert.False(new UsageProfile { DoseText = "  " }.HasDose);

        Assert.True(new UsageProfile { DoseAmount = 50, DoseUnit = "g", WaterLiters = 16 }.HasDose);
        Assert.True(new UsageProfile { DosePerArea = new AreaDose { Min = 500, Max = 700, Unit = "kg/ha" } }.HasDose);
        Assert.True(new UsageProfile { DosePerArea = new AreaDose { Max = 2, Unit = "kg/ha" } }.HasDose);
        Assert.True(new UsageProfile { DoseText = "250 g / 200 lít nước" }.HasDose);
    }

    // UAT 26/12: 50000 g / 0 lít từng lưu được
    [Theory]
    [InlineData(50000, "g", 0, false)]
    [InlineData(50000, "g", 16, false)]
    [InlineData(5, "kg", 16, false)]
    [InlineData(0, "g", 16, false)]
    [InlineData(50, "g", -1, false)]
    [InlineData(50, "g", 16, true)]
    [InlineData(1, "kg", 10, true)]
    [InlineData(500, "gói", 1, true)]
    public void Validate_RejectsImpossibleMix(double amount, string unit, double water, bool ok)
    {
        var errors = new UsageProfile { DoseAmount = (decimal)amount, DoseUnit = unit, WaterLiters = (decimal)water }.Validate();
        Assert.Equal(ok, errors.Count == 0);
    }

    [Fact]
    public void Validate_AllowsDoseWithoutWater() =>
        Assert.Empty(new UsageProfile { DoseAmount = 50000, DoseUnit = "g" }.Validate());
}
