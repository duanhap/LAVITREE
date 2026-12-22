using System.Text.RegularExpressions;
using Lavitree.Application.DTOs;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Services;

/// <summary>
/// Các bước xử lý lấy từ bài Sổ tay đã xuất bản (UAT 21/12): bảng phác đồ cũ chỉ có 3 dòng thử cho 1/40 bệnh.
/// Mỗi bài Sổ tay có mục "## 4. Biện pháp quản lý và phòng trừ tổng hợp (IPM)" chia "### 4.1 / 4.2 / 4.3";
/// mỗi tiểu mục thành một bước, giữ nguyên chữ của admin. Bước hóa học đi theo luật số ngày tới lúc hái:
/// số ngày cách ly lấy từ các thuốc hóa học gợi ý cho bệnh này (không có thì "theo nhãn thuốc": coi như chưa rõ, chặn khi gần hái).
/// </summary>
public static class HandbookTreatmentParser
{
    public const string FollowLabel = "Theo nhãn thuốc";
    private const string NotApplicable = "Không áp dụng";

    private static readonly Regex SectionStart = new(@"^##\s*4[.)]?\s", RegexOptions.Multiline);
    private static readonly Regex NextSection = new(@"^(##\s|---\s*$)", RegexOptions.Multiline);
    private static readonly Regex SubHeading = new(@"^###\s*(?:4\.\d+[.)]?\s*)?(?<title>.+?)\s*$", RegexOptions.Multiline);

    public static List<TreatmentStepDto> Parse(string? markdown, IEnumerable<(string? MedicineType, int? PhiDays)> products, int? harvestDaysLeft)
    {
        var steps = new List<TreatmentStepDto>();
        if (string.IsNullOrWhiteSpace(markdown)) return steps;

        var text = markdown.Replace("\r\n", "\n");
        var start = SectionStart.Match(text);
        if (!start.Success) return steps;
        var bodyStart = text.IndexOf('\n', start.Index);
        if (bodyStart < 0) return steps;
        var rest = text[(bodyStart + 1)..];
        var end = NextSection.Match(rest);
        var section = end.Success ? rest[..end.Index] : rest;

        var heads = SubHeading.Matches(section);
        for (var i = 0; i < heads.Count; i++)
        {
            var from = heads[i].Index + heads[i].Length;
            var to = i + 1 < heads.Count ? heads[i + 1].Index : section.Length;
            var body = section[from..to].Trim();
            var title = heads[i].Groups["title"].Value.Trim();
            if (body.Length == 0 || title.Length == 0 || IsPlaceholder(body)) continue;

            var chemical = title.Contains("hóa học", StringComparison.OrdinalIgnoreCase);
            var isolation = chemical ? ChemicalIsolation(products) : NotApplicable;
            steps.Add(new TreatmentStepDto
            {
                StepOrder = steps.Count + 1,
                ActionTitle = title,
                Instructions = body,
                IsolationDays = isolation,
                HarvestStatus = HarvestPhiRule.ClassifyStep(isolation, harvestDaysLeft),
            });
        }
        return steps;
    }

    /// <summary>UAT 22/12: mục chỉ có câu "Chưa có dữ liệu đoạn trích đã duyệt…" là chỗ trống của bài, không phải một bước để làm.</summary>
    private static bool IsPlaceholder(string body) =>
        body.Split('\n')
            .Select(line => line.Trim().TrimStart('*', '-', ' '))
            .Where(line => line.Length > 0)
            .All(line => line.StartsWith("Chưa có dữ liệu", StringComparison.OrdinalIgnoreCase));

    /// <summary>Bài Sổ tay đã xuất bản của bệnh (nếu có) → các bước; không có bài thì danh sách rỗng.</summary>
    public static List<TreatmentStepDto> FromDisease(Disease? disease, int? harvestDaysLeft)
    {
        var article = disease?.HandbookArticle;
        if (article is null || article.IsDeleted || article.Status != "PUBLISHED") return new List<TreatmentStepDto>();
        var products = disease!.DiseaseProducts
            .Where(dp => dp.Product != null && dp.Product.IsAllowed && !dp.Product.IsDeleted)
            .Select(dp => (dp.Product.MedicineType, dp.Product.PhiDays));
        return Parse(article.ContentMarkdown, products, harvestDaysLeft);
    }

    /// <summary>Khoảng ngày cách ly của các thuốc phải chờ ("7 ngày" / "7-14 ngày"); luật đọc lấy số lớn nhất nên luôn an toàn.</summary>
    private static string ChemicalIsolation(IEnumerable<(string? MedicineType, int? PhiDays)> products)
    {
        var phis = products
            .Where(p => p.PhiDays is > 0 && HarvestPhiRule.ClassifyProduct(p.MedicineType, p.PhiDays, null) != HarvestPhiRule.Always)
            .Select(p => p.PhiDays!.Value)
            .ToList();
        if (phis.Count == 0) return FollowLabel;
        var lo = phis.Min();
        var hi = phis.Max();
        return lo == hi ? $"{lo} ngày" : $"{lo}-{hi} ngày";
    }
}
