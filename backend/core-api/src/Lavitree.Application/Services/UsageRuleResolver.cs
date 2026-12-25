using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using Lavitree.Application.DTOs;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Services;

/// <summary>
/// Chọn liều cho một cặp (vật tư, bệnh) theo thứ tự cố định (TASK-29):
/// 1. liều riêng của bệnh (DiseaseId = bệnh);
/// 2. liều chung của cây chứa bệnh (PlantId = cây, DiseaseId = null);
/// 3. không có → client hiển thị phiếu bao bì của sản phẩm (Products.UsageProfile / DosageInstruction).
/// Mọi nơi cần liều theo bệnh (API sản phẩm, form gắn gợi ý, lập lịch sau này) đều đi qua lớp này.
/// </summary>
public static class UsageRuleResolver
{
    /// <summary>Bệnh đã gắn với vật tư, đủ để tra liều.</summary>
    public readonly record struct LinkedDisease(int DiseaseId, int PlantId, string ClassCode);

    // Trang Admin từng chép liều của một cây ("Trên cây X ...") vào ô liều chung của sản phẩm
    private static readonly Regex CopiedCropDose = new(@"(\A|Hướng dẫn sử dụng:)\s*Trên cây\s.*\z", RegexOptions.Singleline | RegexOptions.IgnoreCase | RegexOptions.Compiled);

    /// <summary>Liều chung cho nông dân xem: bỏ bản chép liều cây, vì bản chép không qua bước duyệt. Cùng luật với Lavi (client.py).</summary>
    public static string GeneralDosageText(string? text) => CopiedCropDose.Replace(text ?? string.Empty, "$1").Trim();

    /// <param name="rules">Các dòng chưa xóa của MỘT vật tư.</param>
    public static ProductUsageRule? Resolve(IEnumerable<ProductUsageRule> rules, int diseaseId, int plantId)
    {
        var list = rules as IReadOnlyCollection<ProductUsageRule> ?? rules.ToList();
        return list.FirstOrDefault(r => !r.IsDeleted && r.DiseaseId == diseaseId)
            ?? list.FirstOrDefault(r => !r.IsDeleted && r.DiseaseId == null && r.PlantId == plantId);
    }

    /// <summary>
    /// Ghép phiếu bao bì với bản xem liều theo cây / bệnh. Trả null khi không có phiếu và không có liều nào
    /// (giữ đúng hành vi cũ: <c>usage_profile: null</c>).
    /// </summary>
    /// <param name="rules">Các dòng chưa xóa của vật tư, đã nạp Plant.</param>
    public static UsageProfileView? BuildView(
        UsageProfile? packageProfile,
        IReadOnlyCollection<ProductUsageRule> rules,
        IEnumerable<LinkedDisease> linkedDiseases)
    {
        var active = rules.Where(r => !r.IsDeleted).ToList();
        if (packageProfile == null && active.Count == 0) return null;

        var view = packageProfile == null
            ? new UsageProfileView()
            : JsonSerializer.Deserialize<UsageProfileView>(JsonSerializer.Serialize(packageProfile)) ?? new UsageProfileView();

        var plantRules = new Dictionary<string, UsageRuleView>(StringComparer.OrdinalIgnoreCase);
        foreach (var r in active.Where(r => r.DiseaseId == null))
        {
            var name = r.Plant?.Name;
            if (!string.IsNullOrWhiteSpace(name)) plantRules[name] = ToView(r);
        }

        var diseaseRules = new Dictionary<string, UsageRuleView>(StringComparer.OrdinalIgnoreCase);
        foreach (var d in linkedDiseases)
        {
            var rule = Resolve(active, d.DiseaseId, d.PlantId);
            if (rule != null && !string.IsNullOrWhiteSpace(d.ClassCode)) diseaseRules[d.ClassCode] = ToView(rule);
        }

        view.PlantRules = plantRules.Count > 0 ? plantRules : null;
        view.DiseaseRules = diseaseRules.Count > 0 ? diseaseRules : null;
        return view;
    }

    public static UsageRuleView ToView(ProductUsageRule r) => new()
    {
        RuleId = r.Id,
        Scope = r.DiseaseId == null ? "plant" : "disease",
        PlantName = r.Plant?.Name,
        DosageInstruction = r.DosageInstruction,
        UsageProfile = r.Profile == null || r.Profile.IsEmpty ? null : r.Profile,
        SourceUrl = r.SourceUrl,
        IsVerified = r.IsVerified,
    };

    /// <summary>
    /// Phân giải đúng một liều áp dụng cho bệnh mục tiêu (TASK-32):
    /// DISEASE (liều riêng bệnh) → PLANT (liều chung cây) → PACKAGE (liều bao bì) → NONE (chưa có liều).
    /// Lavi đọc kết quả này nên chỉ tính liều ĐÃ DUYỆT, cùng luật với xếp lịch phun: chưa duyệt coi như chưa có.
    /// </summary>
    public static ResolvedUsageView ResolveForDisease(
        Product product,
        IEnumerable<ProductUsageRule> rules,
        Disease targetDisease)
    {
        var rule = Resolve(rules.Where(r => r.IsVerified), targetDisease.Id, targetDisease.PlantId);
        if (rule != null)
        {
            var profile = rule.Profile != null && !rule.Profile.IsEmpty ? rule.Profile : null;
            return new ResolvedUsageView
            {
                Scope = rule.DiseaseId != null ? "DISEASE" : "PLANT",
                PlantName = rule.Plant?.Name ?? targetDisease.Plant?.Name,
                DosageInstruction = string.IsNullOrWhiteSpace(rule.DosageInstruction) ? null : rule.DosageInstruction.Trim(),
                DoseText = FormatDoseText(profile),
                Method = profile?.Method,
                TimeOfDay = profile?.TimeOfDay is { Count: > 0 } ? profile.TimeOfDay : null,
                SourceUrl = rule.SourceUrl ?? profile?.SourceUrl,
                IsVerified = rule.IsVerified,
            };
        }

        var pkgProfile = product.UsageProfile != null && !product.UsageProfile.IsEmpty ? product.UsageProfile : null;
        var pkgText = string.IsNullOrWhiteSpace(product.DosageInstruction) ? null : product.DosageInstruction.Trim();
        if (pkgText != null || pkgProfile != null)
        {
            return new ResolvedUsageView
            {
                Scope = "PACKAGE",
                PlantName = targetDisease.Plant?.Name,
                DosageInstruction = pkgText,
                DoseText = FormatDoseText(pkgProfile),
                Method = pkgProfile?.Method,
                TimeOfDay = pkgProfile?.TimeOfDay is { Count: > 0 } ? pkgProfile.TimeOfDay : null,
                SourceUrl = pkgProfile?.SourceUrl ?? product.InfoSourceUrl,
                IsVerified = false,
            };
        }

        return new ResolvedUsageView
        {
            Scope = "NONE",
            PlantName = targetDisease.Plant?.Name,
            IsVerified = false,
        };
    }

    public static string? FormatDoseText(UsageProfile? profile)
    {
        if (profile == null) return null;
        if (!string.IsNullOrWhiteSpace(profile.DoseText)) return profile.DoseText.Trim();
        if (profile.DoseAmount.HasValue && !string.IsNullOrWhiteSpace(profile.DoseUnit))
        {
            var amt = profile.DoseAmount.Value.ToString("0.##");
            if (profile.WaterLiters.HasValue)
            {
                return $"{amt} {profile.DoseUnit} / bình {profile.WaterLiters.Value:0.##} lít";
            }
            return $"{amt} {profile.DoseUnit}";
        }
        return null;
    }

    /// <summary>Liều viết gọn cho nhật ký: liều bình phun, không có thì liều theo diện tích.</summary>
    public static string DoseSummary(UsageProfile? profile) =>
        FormatDoseText(profile)
        ?? (profile?.DosePerArea is { } a
            ? $"{a.Min ?? a.Max:0.##}{(a.Max != null && a.Min != null && a.Max != a.Min ? $"-{a.Max:0.##}" : "")} {a.Unit}".Trim()
            : "chưa có số");

    /// <summary>Hai liều có cùng nội dung (chữ + phiếu) không. Link nguồn không tính.</summary>
    public static bool SameContent(ProductUsageRule rule, string? dosageInstruction, UsageProfile? profile)
    {
        static string Text(string? s) => (s ?? string.Empty).Trim();
        static string Json(UsageProfile? p) => p == null || p.IsEmpty ? string.Empty : JsonSerializer.Serialize(p);
        return Text(rule.DosageInstruction) == Text(dosageInstruction) && Json(rule.Profile) == Json(profile);
    }
}
