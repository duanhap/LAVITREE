using Lavitree.Application.Services;
using Xunit;

namespace Lavitree.Application.Tests;

/// <summary>
/// B3 (TASK-68): cùng bảng ca với web (harvestRule.test.mjs) và Lavi (pre_filter_medicines),
/// để trang kết quả khám, Core và Lavi nói cùng một điều về thuốc hóa học trước khi hái.
/// </summary>
public class HarvestPhiRuleTests
{
    [Theory]
    [InlineData("Hóa học", 7, null, HarvestPhiRule.NeedsDate)]     // chưa biết ngày hái
    [InlineData("Hóa học", 7, 0, HarvestPhiRule.Blocked)]          // "Dưới 1 tuần"
    [InlineData("Hóa học", 7, 7, HarvestPhiRule.Blocked)]          // "1–2 tuần" (cận dưới 7) = cách ly: chặn
    [InlineData("Hóa học", 7, 8, HarvestPhiRule.Usable)]
    [InlineData("Hóa học", 14, 14, HarvestPhiRule.Blocked)]        // "2–4 tuần"
    [InlineData("Hóa học", 14, 30, HarvestPhiRule.Usable)]         // "Hơn 1 tháng"
    [InlineData("Hóa học", null, 60, HarvestPhiRule.Blocked)]      // thiếu thời gian cách ly: không an toàn
    [InlineData("Hóa học", null, null, HarvestPhiRule.NeedsDate)]
    [InlineData("Sinh học", 0, null, HarvestPhiRule.Always)]       // sinh học 0 ngày: luôn dùng được
    [InlineData("Sinh học", 0, 0, HarvestPhiRule.Always)]
    [InlineData("Sinh học", 3, null, HarvestPhiRule.NeedsDate)]    // sinh học có cách ly: theo luật chung
    [InlineData("Sinh học", 3, 3, HarvestPhiRule.Blocked)]
    [InlineData("Vật tư canh tác", null, null, HarvestPhiRule.Always)]
    public void ClassifyProduct_MatchesLaviRule(string type, int? phi, int? days, string expected)
    {
        Assert.Equal(expected, HarvestPhiRule.ClassifyProduct(type, phi, days));
    }

    [Theory]
    [InlineData(null, 0)]
    [InlineData("", 0)]
    [InlineData("Không", 0)]
    [InlineData("Không cần cách ly", 0)]
    [InlineData("7 ngày", 7)]
    [InlineData("7-14 ngày", 14)]
    [InlineData("theo nhãn thuốc", 999)]
    public void ParseIsolationDays_TakesLargestNumber(string? text, int expected)
    {
        Assert.Equal(expected, HarvestPhiRule.ParseIsolationDays(text));
    }

    [Theory]
    [InlineData(null, null, HarvestPhiRule.Always)]
    [InlineData("7-14 ngày", null, HarvestPhiRule.NeedsDate)]
    [InlineData("7-14 ngày", 10, HarvestPhiRule.Blocked)]
    [InlineData("7-14 ngày", 14, HarvestPhiRule.Blocked)]
    [InlineData("7-14 ngày", 15, HarvestPhiRule.Usable)]
    [InlineData("Theo nhãn thuốc", 109, HarvestPhiRule.Usable)]
    [InlineData("Theo nhãn thuốc", 0, HarvestPhiRule.Blocked)]
    [InlineData("Theo nhãn thuốc", null, HarvestPhiRule.NeedsDate)]
    public void ClassifyStep_UsesIsolationText(string? isolation, int? days, string expected)
    {
        Assert.Equal(expected, HarvestPhiRule.ClassifyStep(isolation, days));
    }
}

/// <summary>loi-code/02: hạn cuối phun và kiểm tra ngày phun dùng cùng luật với Lavi (bằng PHI là chặn).</summary>
public class HarvestPhiSprayDateTests
{
    private static readonly DateOnly Harvest = new(2026, 12, 24);

    [Theory]
    [InlineData("Hóa học", 7, "2026-12-16")]
    [InlineData("Hóa học", 0, "2026-12-23")]
    [InlineData("Sinh học", 0, "2026-12-24")]
    [InlineData("Sinh học", 3, "2026-12-20")]
    [InlineData("Vật tư canh tác", null, "2026-12-24")]
    public void LastSafeSprayDate_IsOneDayBeforeHarvestMinusPhi(string type, int? phi, string expected)
    {
        Assert.Equal(DateOnly.Parse(expected), HarvestPhiRule.LastSafeSprayDate(Harvest, type, phi));
    }

    [Fact]
    public void IsSprayAllowed_EqualIsBlocked_PlusOneIsOk()
    {
        Assert.False(HarvestPhiRule.IsSprayAllowed(Harvest.AddDays(-7), Harvest, "Hóa học", 7)); // còn đúng 7 ngày
        Assert.True(HarvestPhiRule.IsSprayAllowed(Harvest.AddDays(-8), Harvest, "Hóa học", 7));  // còn 8 ngày
        Assert.False(HarvestPhiRule.IsSprayAllowed(Harvest.AddDays(-60), Harvest, "Hóa học", null));
        // Cùng kết quả với ClassifyProduct (luật của trang kết quả khám và Lavi)
        for (var left = 0; left <= 15; left++)
        {
            var allowed = HarvestPhiRule.IsSprayAllowed(Harvest.AddDays(-left), Harvest, "Hóa học", 7);
            Assert.Equal(HarvestPhiRule.ClassifyProduct("Hóa học", 7, left) == HarvestPhiRule.Usable, allowed);
        }
    }
}
