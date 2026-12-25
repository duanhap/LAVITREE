using System.Globalization;
using System.Text.RegularExpressions;

namespace Lavitree.Application.Services;

/// <summary>
/// So số ngày cách ly và liều pha của cùng một thuốc giữa bài Sổ tay với nơi khác (kho thuốc, đoạn tài liệu đã duyệt).
/// Chỉ báo khi hai bên cùng ghi con số rõ ràng và khác nhau; câu "theo nhãn thuốc" không tính.
/// </summary>
public static class DoseConflictFinder
{
    public const string Phi = "PHI";
    public const string Dose = "DOSE";

    /// <summary>Một con số tìm được: thuốc nào, loại gì, khoảng giá trị (ngày, hoặc g/ml cho một lít nước), chữ gốc.</summary>
    public sealed record Fact(string Medicine, string Kind, decimal Min, decimal Max, string Text, string Source, string? Url = null);

    public sealed record Conflict(string Medicine, string Kind, string InArticle, string Elsewhere, string Source, string? Url);

    private static readonly Regex PhiDays = new(
        @"(?:cách ly|\bPHI\b|ngưng phun|ngừng phun)(?:(?!phun lại|nhắc lại|lặp lại|cách nhau|định kỳ|mỗi |lần )[^.;\n|]){0,50}?(?<!\d)(\d{1,3})(?:\s*(?:-|–|đến|tới)\s*(\d{1,3}))?\s*ngày",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex DosePerWater = new(
        @"(?<![\d.,])(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|đến|tới)\s*(\d+(?:[.,]\d+)?))?\s*(kg|g|gr|gam|gram|ml|cc|lít|l)\b(?:\s*thuốc)?\s*(?:/|cho|pha với|pha trong|pha|với|trong)\s*(?:mỗi\s*)?(?:bình\s*)?(\d+(?:[.,]\d+)?)?\s*(?:lít|l)\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    /// <summary>Các con số đi cùng tên thuốc trong từng câu, từng dòng. Câu có từ hai thuốc trở lên thì bỏ, vì không biết số của thuốc nào.</summary>
    public static List<Fact> Extract(string? text, IReadOnlyCollection<string> medicines, string source, string? url = null)
    {
        var facts = new List<Fact>();
        foreach (var line in (text ?? string.Empty).Split('\n'))
        {
            var inLine = Named(line, medicines);
            foreach (var sentence in Regex.Split(line, @"(?<=[.;])\s+"))
            {
                var here = Named(sentence, medicines);
                // Câu sau nói tiếp về thuốc duy nhất của dòng đó ("Aliette 80WG... Cách ly 7 ngày.")
                var named = here.Count > 0 ? here : inLine;
                if (named.Count != 1) continue;
                foreach (Match m in PhiDays.Matches(sentence)) Add(m, 1, 2, Phi, 1m);
                foreach (Match m in DosePerWater.Matches(sentence))
                {
                    var unit = m.Groups[3].Value.ToLowerInvariant();
                    var water = m.Groups[4].Success ? Number(m.Groups[4].Value) : 1m;
                    if (water > 0) Add(m, 1, 2, Dose, (unit is "kg" or "l" or "lít" ? 1000m : 1m) / water);
                }

                void Add(Match m, int lowGroup, int highGroup, string kind, decimal scale)
                {
                    var low = Number(m.Groups[lowGroup].Value);
                    var high = m.Groups[highGroup].Success ? Number(m.Groups[highGroup].Value) : low;
                    if (high < low) (low, high) = (high, low);
                    facts.Add(new Fact(named[0], kind, low * scale, high * scale, m.Value.Trim(), source, url));
                }
            }
        }
        return facts;
    }

    /// <summary>
    /// Mỗi con số của bài mà nơi khác cũng ghi cho đúng thuốc đó nhưng không nơi nào khớp. Có nơi khớp thì không báo:
    /// một hoạt chất có nhiều dạng thuốc, số khác nhau là bình thường.
    /// </summary>
    public static List<Conflict> Compare(IEnumerable<Fact> article, IReadOnlyCollection<Fact> others) =>
        article
            .Select(a => (Mine: a, Same: others.Where(o => o.Kind == a.Kind && o.Medicine.Equals(a.Medicine, StringComparison.OrdinalIgnoreCase)).ToList()))
            .Where(x => x.Same.Count > 0 && !x.Same.Any(o => Agree(x.Mine, o)))
            .Select(x => new Conflict(x.Mine.Medicine, x.Mine.Kind, x.Mine.Text, x.Same[0].Text, x.Same[0].Source, x.Same[0].Url))
            .Distinct().ToList();

    private static bool Agree(Fact a, Fact b)
    {
        // Liều quy về một lít nên lệch chút do làm tròn; ngày cách ly thì phải trùng khoảng
        var slack = a.Kind == Dose ? 0.05m * Math.Max(a.Max, b.Max) : 0m;
        return a.Min <= b.Max + slack && b.Min <= a.Max + slack;
    }

    /// <summary>Tên thuốc có trong câu; tên nằm trong tên khác dài hơn thì chỉ giữ tên dài ("Mancozeb" trong "Mancozeb 80WP").</summary>
    private static List<string> Named(string sentence, IReadOnlyCollection<string> medicines)
    {
        var lower = sentence.ToLowerInvariant();
        var found = medicines.Where(m => m.Trim().Length >= 4 && BannedSubstanceRegistry.ContainsTerm(lower, m.Trim().ToLowerInvariant()))
            .Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        return found.Where(m => !found.Any(o => o.Length > m.Length && o.Contains(m, StringComparison.OrdinalIgnoreCase))).ToList();
    }

    private static decimal Number(string text) =>
        decimal.TryParse(text.Replace(',', '.'), NumberStyles.Number, CultureInfo.InvariantCulture, out var n) ? n : 0m;
}
