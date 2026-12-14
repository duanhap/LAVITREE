using System;
using System.Collections.Generic;
using System.Linq;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Services;
using Xunit;

namespace Lavitree.Application.Tests;

/// <summary>loi-code/02: chỉ số kế hoạch (hạn cuối phun, cảnh báo PHI_VIOLATION) theo cùng biên với Lavi.</summary>
public class CarePlanPhiBoundaryTests
{
    private static readonly DateOnly Today = new(2026, 12, 14);
    private static readonly DateOnly Harvest = new(2026, 12, 24);

    private static (CarePlan Plan, Dictionary<int, Product> Products) Plan(DateOnly sprayDate)
    {
        var product = new Product { Id = 1, Name = "Ridomil Gold 68WG", PhiDays = 7, MedicineType = "Hóa học", IsAllowed = true };
        var plan = new CarePlan { HarvestDate = Harvest };
        plan.Steps.Add(new CarePlanStep { StepOrder = 1, StepType = "SPRAY", Title = "Phun Ridomil", ScheduledDate = sprayDate, ProductId = 1, Status = "TODO" });
        return (plan, new Dictionary<int, Product> { [1] = product });
    }

    [Fact]
    public void SprayWithExactlyPhiDaysLeft_IsViolation()
    {
        var (plan, products) = Plan(Harvest.AddDays(-7));
        var m = CarePlanValidator.ComputeDerivedMetrics(plan, products, Today);
        Assert.Contains(m.PhiWarnings, w => w.Code == "PHI_VIOLATION");
        Assert.Equal(Harvest.AddDays(-8), m.LastSafeSprayDate);
    }

    [Fact]
    public void SprayWithOneMoreDay_IsOk()
    {
        var (plan, products) = Plan(Harvest.AddDays(-8));
        var m = CarePlanValidator.ComputeDerivedMetrics(plan, products, Today);
        Assert.DoesNotContain(m.PhiWarnings, w => w.Code == "PHI_VIOLATION");
        Assert.Equal(new DateOnly(2026, 12, 16), m.LastSafeSprayDate);
    }
}
