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
}
