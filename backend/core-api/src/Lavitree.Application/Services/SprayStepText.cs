using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Services;

/// <summary>
/// Nhận ra việc phun thuốc qua tên bước ("Phun Ortiva lần 1", "Xit Daconil"), kể cả khi bước bị ghi là Ghi chú
/// hoặc chưa chọn thuốc, để vẫn kiểm tra được thời gian cách ly.
/// </summary>
public static class SprayStepText
{
    private static readonly Regex StartsWithSpray = new(@"^(?:phun|xit)\s+\S", RegexOptions.Compiled);

    // "Phun nước rửa lá", "Phun phân bón lá" không phải phun thuốc
    private static readonly Regex NotMedicine = new(
        @"^(?:phun|xit)\s+(?:nuoc|rua|suong|am|tuoi|phan|vi luong|dinh duong)\b", RegexOptions.Compiled);

    // Chữ không dấu nhưng quá chung để nhận ra một loại thuốc
    private static readonly HashSet<string> CommonWords = new(StringComparer.Ordinal)
    {
        "sinh", "gold", "nano", "eco", "plus", "super", "bio", "combo", "copper", "sulfate", "hydroxide",
    };

    public static string Fold(string? text)
    {
        var lowered = (text ?? string.Empty).ToLowerInvariant().Replace('đ', 'd').Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(lowered.Length);
        foreach (var c in lowered)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) == UnicodeCategory.NonSpacingMark) continue;
            sb.Append(char.IsLetterOrDigit(c) ? c : ' ');
        }
        return Regex.Replace(sb.ToString(), @"\s+", " ").Trim();
    }

    /// <summary>Tên bước mở đầu bằng "phun" / "xịt". "Ngừng phun thuốc" hay "Xem lá sau khi phun" thì không.</summary>
    public static bool LooksLikeSpray(string? title) => StartsWithSpray.IsMatch(Fold(title));

    /// <summary>Việc phun có vẻ là phun thuốc dù chưa biết thuốc nào; phun nước, phun phân bón lá thì không.</summary>
    public static bool IsMedicineSpray(string? title) => LooksLikeSpray(title) && !NotMedicine.IsMatch(Fold(title));

    /// <summary>Các thuốc (không tính vật tư canh tác) có tên riêng xuất hiện trong tên bước.</summary>
    public static List<Product> FindMentioned(string? title, IEnumerable<Product> products)
    {
        var words = Fold(title).Split(' ').ToHashSet(StringComparer.Ordinal);
        return products
            .Where(p => !CarePlanValidator.IsSupply(p))
            .Where(p => BrandWords(p.Name).Any(words.Contains))
            .ToList();
    }

    /// <summary>Tên riêng trong tên sản phẩm: chữ viết hoa, không dấu ("Ridomil", "Ortiva", "COC").</summary>
    private static IEnumerable<string> BrandWords(string? productName) =>
        Regex.Matches(productName ?? string.Empty, @"(?<![\p{L}\p{M}])[A-Z][A-Za-z]{2,}(?![\p{L}\p{M}])")
            .Select(m => m.Value.ToLowerInvariant())
            .Where(w => !CommonWords.Contains(w));
}
