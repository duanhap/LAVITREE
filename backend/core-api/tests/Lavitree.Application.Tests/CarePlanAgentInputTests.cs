using Lavitree.Application.DTOs;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Services;

namespace Lavitree.Application.Tests;

/// <summary>Lavi từng tạo kế hoạch sai loài cây (đoán ID) và sai năm (không biết hôm nay).</summary>
public class CarePlanAgentInputTests
{
    private static readonly Dictionary<int, string> Catalog = new()
    {
        [1] = "Anh đào (Cherry)",
        [2] = "Bí đỏ / Bí ngô",
        [3] = "Cà chua",
        [4] = "Cam / Cây có múi",
        [5] = "Đào",
        [8] = "Khoai tây",
        [10] = "Ngô (Bắp)",
    };

    [Theory]
    [InlineData("Cà chua", 3)]
    [InlineData("  cây CÀ  chua ", 3)]
    [InlineData("ca chua", 3)]
    [InlineData("khoai tây", 8)]
    [InlineData("bắp", 10)]
    [InlineData("Ngô (Bắp)", 10)]
    [InlineData("cây có múi", 4)]
    [InlineData("đào", 5)]
    [InlineData("dao", 5)]
    [InlineData("anh đào", 1)]
    [InlineData("bắp cải", null)]
    [InlineData("cà phê", null)]
    [InlineData("", null)]
    public void FindId_OnlyAcceptsFullNames(string input, int? expected) =>
        Assert.Equal(expected, PlantNameMatcher.FindId(input, Catalog));

    private static readonly DateOnly Today = new(2026, 12, 13);

    private static void Validate(CarePlanOperationDto op, CarePlan? plan = null) =>
        CarePlanValidator.ValidateAgentDatesNotPast(new[] { op }, plan, Today);

    [Fact]
    public void PastDates_AreRejected()
    {
        var past = new DateOnly(2025, 12, 14);
        var ops = new[]
        {
            new CarePlanOperationDto { Op = "add_step", ScheduledDate = past },
            new CarePlanOperationDto { Op = "update_plan", HarvestDate = past },
            new CarePlanOperationDto
            {
                Op = "create_plan",
                Steps = new() { new CreateCarePlanStepRequest { Title = "Tỉa lá", ScheduledDate = past } }
            },
        };
        foreach (var op in ops)
        {
            var ex = Assert.Throws<CarePlanValidationException>(() => Validate(op));
            Assert.Equal("DATE_IN_PAST", ex.ErrorCode);
            Assert.Contains("13/12/2026", ex.Message);
        }
    }

    [Fact]
    public void TodayFutureAndFinishedSteps_AreAccepted()
    {
        Validate(new CarePlanOperationDto { Op = "add_step", ScheduledDate = Today });
        Validate(new CarePlanOperationDto { Op = "update_plan", HarvestDate = Today.AddDays(30) });
        Validate(new CarePlanOperationDto { Op = "add_step", Status = "DONE", ScheduledDate = Today.AddDays(-2) });

        var step = new CarePlanStep { Title = "Đã tỉa", Status = "DONE" };
        var plan = new CarePlan { Steps = new List<CarePlanStep> { step } };
        Validate(new CarePlanOperationDto { Op = "update_step", StepId = step.Id, ScheduledDate = Today.AddDays(-1) }, plan);
    }
}
