using System;
using System.Linq;
using System.Text.RegularExpressions;

namespace Lavitree.Application.Services;

/// <summary>
/// B3 (TASK-68): luật thời gian cách ly trước khi hái, giống Lavi (agent-service guardrails.pre_filter_medicines)
/// và web (features/diagnose/harvestRule.ts):
/// - Vật tư canh tác và chế phẩm sinh học cách ly 0 ngày: luôn dùng được ("always").
/// - Thuốc khác: chỉ dùng được khi biết số ngày tới lúc hái và số ngày đó lớn hơn thời gian cách ly ("usable");
///   bằng hoặc nhỏ hơn là "blocked"; chưa biết ngày hái là "needs_date".
/// - Thuốc thiếu thời gian cách ly coi như 999 ngày (không an toàn).
/// </summary>
public static class HarvestPhiRule
{
    public const string Always = "always";
    public const string Usable = "usable";
    public const string Blocked = "blocked";
    public const string NeedsDate = "needs_date";

    public const string FarmingSupplyType = "Vật tư canh tác";
    private const int UnknownPhiDays = 999;

    public static string ClassifyProduct(string? medicineType, int? phiDays, int? harvestDaysLeft)
    {
        var type = (medicineType ?? string.Empty).Trim().ToLowerInvariant();
        if (type == FarmingSupplyType.ToLowerInvariant())
        {
            return Always;
        }

        var phi = phiDays is >= 0 ? phiDays.Value : UnknownPhiDays;
        if (type == "sinh học" && phi == 0)
        {
            return Always;
        }

        return Compare(phi, harvestDaysLeft);
    }

    /// <summary>
    /// Ngày cuối được phun (loi-code/02): từ ngày phun tới ngày thu hoạch phải còn HƠN số ngày cách ly,
    /// tức ngày phun + PHI phải trước ngày thu hoạch; bằng là bị chặn, giống Lavi (harvest_days &lt;= PHI thì chặn).
    /// Sinh học 0 ngày và vật tư canh tác: được tới chính ngày thu hoạch. Thiếu PHI: 999 ngày.
    /// </summary>
    public static DateOnly LastSafeSprayDate(DateOnly harvestDate, string? medicineType, int? phiDays)
    {
        if (ClassifyProduct(medicineType, phiDays, null) == Always)
        {
            return harvestDate;
        }

        var phi = phiDays is >= 0 ? phiDays.Value : UnknownPhiDays;
        return harvestDate.AddDays(-phi - 1);
    }

    /// <summary>Phun ngày sprayDate có an toàn với ngày thu hoạch không (cùng luật với ClassifyProduct).</summary>
    public static bool IsSprayAllowed(DateOnly sprayDate, DateOnly harvestDate, string? medicineType, int? phiDays) =>
        sprayDate <= LastSafeSprayDate(harvestDate, medicineType, phiDays);

    /// <summary>Bước phác đồ ghi thời gian cách ly bằng chữ ("7-14 ngày"): lấy số lớn nhất; trống hoặc "không" là 0.</summary>
    public static int ParseIsolationDays(string? text)
    {
        var t = (text ?? string.Empty).Trim().ToLowerInvariant();
        if (t.Length == 0 || t.Contains("không"))
        {
            return 0;
        }

        var numbers = Regex.Matches(t, @"\d+").Select(m => int.Parse(m.Value)).ToList();
        return numbers.Count > 0 ? numbers.Max() : UnknownPhiDays;
    }

    /// <summary>
    /// UAT 22/12: bước hóa học ghi "Theo nhãn thuốc" (bệnh chưa gán thuốc, không có số ngày). Số ngày tùy thuốc người dùng
    /// chọn: biết ngày hái thì làm được (xem nhãn), chỉ chặn khi đang hái. Trước đây coi là 999 ngày nên còn 109 ngày vẫn bị chặn.
    /// </summary>
    public static bool IsFollowLabel(string? isolationDays) =>
        (isolationDays ?? string.Empty).Contains("nhãn", StringComparison.OrdinalIgnoreCase)
        && !Regex.IsMatch(isolationDays!, @"\d");

    public static string ClassifyStep(string? isolationDays, int? harvestDaysLeft)
    {
        if (IsFollowLabel(isolationDays))
        {
            if (harvestDaysLeft is null) return NeedsDate;
            return harvestDaysLeft.Value > 0 ? Usable : Blocked;
        }

        var phi = ParseIsolationDays(isolationDays);
        return phi == 0 ? Always : Compare(phi, harvestDaysLeft);
    }

    private static string Compare(int phi, int? harvestDaysLeft)
    {
        if (harvestDaysLeft is null)
        {
            return NeedsDate;
        }

        return Math.Max(0, harvestDaysLeft.Value) > phi ? Usable : Blocked;
    }
}
