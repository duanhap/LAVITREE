using System.Text.Json;
using Lavitree.Application.Services;
using Xunit;

namespace Lavitree.Application.Tests;

/// <summary>
/// Phác đồ mẫu: bước canh tác (bón phân, cắt tỉa) không có thời gian cách ly nên không bị luật thời gian cách ly
/// chặn như một lần phun thuốc; chữ cho nông dân không có "(PHI)".
/// </summary>
public class TreatmentSeedTextTests
{
    private static string SeedPath()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "seed", "sample_treatment_seed.json")))
            dir = dir.Parent;
        Assert.NotNull(dir);
        return Path.Combine(dir!.FullName, "seed", "sample_treatment_seed.json");
    }

    [Fact]
    public void Only_spray_steps_have_isolation_days_and_no_phi_jargon()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(SeedPath()));
        var steps = doc.RootElement.GetProperty("treatment_plans").EnumerateArray().ToList();
        Assert.NotEmpty(steps);
        foreach (var st in steps)
        {
            var title = st.GetProperty("action_title").GetString() ?? "";
            var text = title + " " + st.GetProperty("instructions").GetString();
            var iso = st.GetProperty("isolation_days").GetString();
            Assert.DoesNotContain("(PHI)", text);
            var isSpray = title.Contains("Phun", StringComparison.OrdinalIgnoreCase)
                          || title.Contains("thuốc", StringComparison.OrdinalIgnoreCase);
            if (!isSpray)
            {
                Assert.Equal(0, HarvestPhiRule.ParseIsolationDays(iso));
                Assert.Equal(HarvestPhiRule.Always, HarvestPhiRule.ClassifyStep(iso, 2));
            }
        }
    }
}
