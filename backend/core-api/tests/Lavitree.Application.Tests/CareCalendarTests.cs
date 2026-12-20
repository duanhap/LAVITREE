using System;
using System.Collections.Generic;
using System.Linq;
using Lavitree.Application.DTOs;
using Lavitree.Application.Scheduling;
using Xunit;

namespace Lavitree.Application.Tests;

public class CareCalendarTests
{
    private static readonly DateOnly From = new(2026, 12, 7);

    private static CarePlanResponse Plan(string? location, params DateOnly?[] dates) => new()
    {
        Id = Guid.NewGuid(),
        Location = location,
        Steps = dates.Select(d => new CarePlanStepResponse { Id = Guid.NewGuid(), ScheduledDate = d }).ToList(),
    };

    [Fact]
    public void RangeError_AcceptsUpTo92Days_RejectsReversedOrLonger()
    {
        Assert.Null(CareCalendar.RangeError(From, From));
        Assert.Null(CareCalendar.RangeError(From, From.AddDays(92)));
        Assert.NotNull(CareCalendar.RangeError(From, From.AddDays(93)));
        Assert.NotNull(CareCalendar.RangeError(From, From.AddDays(-1)));
    }

    [Fact]
    public void KeepStepsInRange_KeepsBoundsAndUndated_DropsOutside()
    {
        var to = From.AddDays(13);
        var plan = Plan("Hà Nội", From.AddDays(-1), From, to, to.AddDays(1), null);
        CareCalendar.KeepStepsInRange(new[] { plan }, From, to);
        Assert.Equal(new DateOnly?[] { From, to, null }, plan.Steps.Select(s => s.ScheduledDate).ToArray());
    }

    [Fact]
    public void KeepStepsInRange_IncludeOverdue_KeepsOldTodoOnly()
    {
        var old = From.AddDays(-60);
        var plan = Plan("Hà Nội", old, old, old, From.AddDays(99));
        plan.Steps[0].Status = "TODO";
        plan.Steps[1].Status = "DONE";
        plan.Steps[2].Status = "SKIPPED";
        plan.Steps[3].Status = "TODO";
        var expected = plan.Steps[0].Id;
        CareCalendar.KeepStepsInRange(new[] { plan }, From, From.AddDays(13), includeOverdue: true);
        Assert.Equal(expected, Assert.Single(plan.Steps).Id);
    }

    [Fact]
    public void GroupByLocation_OneCallPerPlace_IgnoresCaseAndSpaces_SkipsEmpty()
    {
        var a = Plan("Đà Lạt");
        var b = Plan("  đà lạt ");
        var c = Plan("Hà Nội");
        var none = Plan(null);
        var blank = Plan("   ");
        var groups = CareCalendar.GroupByLocation(new[] { a, none, b, c, blank });
        Assert.Equal(2, groups.Count);
        Assert.Equal("Đà Lạt", groups[0].Location);
        Assert.Equal(new List<Guid> { a.Id, b.Id }, groups[0].PlanIds);
        Assert.Equal(new List<Guid> { c.Id }, groups[1].PlanIds);
    }

    [Fact]
    public void GroupByLocation_OnlyLocation_ReturnsThatPlaceEvenPastTheCap()
    {
        var plans = Enumerable.Range(0, CareCalendar.MaxLocations + 3).Select(i => Plan($"Nơi {i}")).ToList();
        var groups = CareCalendar.GroupByLocation(plans, "  nơi 7 ");
        Assert.Single(groups);
        Assert.Equal(new List<Guid> { plans[7].Id }, groups[0].PlanIds);
        Assert.Empty(CareCalendar.GroupByLocation(plans, "Không có"));
        Assert.Equal(CareCalendar.MaxLocations, CareCalendar.GroupByLocation(plans, "  ").Count);
    }

    [Fact]
    public void GroupByLocation_CapsNumberOfPlaces()
    {
        var plans = Enumerable.Range(0, CareCalendar.MaxLocations + 2).Select(i => Plan($"Nơi {i}")).ToList();
        var groups = CareCalendar.GroupByLocation(plans);
        Assert.Equal(CareCalendar.MaxLocations, groups.Count);
        Assert.Equal("Nơi 0", groups[0].Location);
    }
}
