using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;

namespace Lavitree.Application.Services;

/// <summary>
/// Tra loài cây theo tên người dùng nói ("cà chua", "cây ngô", "bắp") trong danh mục như "Cà chua", "Ngô (Bắp)".
/// Chỉ nhận khi khớp trọn một tên gọi; không đoán gần đúng để tránh gán nhầm ("bắp cải" không phải "Ngô (Bắp)").
/// </summary>
public static class PlantNameMatcher
{
    private static readonly char[] AliasSeparators = { '/', '(', ')', ',' };

    public static int? FindId(string? input, IEnumerable<KeyValuePair<int, string>> catalog)
    {
        var wanted = Normalize(input);
        if (wanted.Length == 0) return null;

        var entries = catalog
            .Select(p => (Id: p.Key, Names: Aliases(p.Value)))
            .ToList();

        return SingleOrNull(entries.Where(e => e.Names.Contains(wanted)).Select(e => e.Id))
            // Người dùng gõ không dấu: chỉ nhận khi câu nhập không có dấu và ra đúng một loài
            ?? (RemoveAccents(wanted) == wanted
                ? SingleOrNull(entries.Where(e => e.Names.Any(n => RemoveAccents(n) == wanted)).Select(e => e.Id))
                : null);
    }

    private static int? SingleOrNull(IEnumerable<int> ids)
    {
        var distinct = ids.Distinct().Take(2).ToList();
        return distinct.Count == 1 ? distinct[0] : null;
    }

    private static HashSet<string> Aliases(string name) =>
        name.Split(AliasSeparators, StringSplitOptions.RemoveEmptyEntries)
            .Append(name)
            .Select(Normalize)
            .Where(n => n.Length > 0)
            .ToHashSet(StringComparer.Ordinal);

    private static string Normalize(string? value)
    {
        var words = (value ?? string.Empty)
            .Normalize(NormalizationForm.FormC)
            .ToLowerInvariant()
            .Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        var text = string.Join(' ', words);
        return text.StartsWith("cây ", StringComparison.Ordinal) ? text[4..] : text;
    }

    private static string RemoveAccents(string value)
    {
        var sb = new StringBuilder(value.Length);
        foreach (var c in value.Replace('đ', 'd').Normalize(NormalizationForm.FormD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark) sb.Append(c);
        }
        return sb.ToString();
    }
}
