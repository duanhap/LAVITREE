using System;
using System.Linq;
using System.Text.RegularExpressions;

namespace Lavitree.Application.Services;

/// <summary>
/// Cột Products.DosageInstruction chứa cả mô tả (quản trị viên viết) lẫn liều bao bì (chuyên gia viết):
/// "Mô tả: ...\n\nHướng dẫn sử dụng:\n...". Lớp này tách, ghép để mỗi vai trò chỉ thay phần của mình.
/// Cùng luật với splitDescriptionDosage / combineDescriptionDosage ở web (usage-profile.ts).
/// </summary>
public static class ProductText
{
    private const string DescPrefix = "Mô tả:";
    private const string DosageMarker = "Hướng dẫn sử dụng:";

    private static readonly Regex UsageLine = new(
        @"^•\s*(Liều lượng|Cách dùng|Thời điểm|Nhắc lại|Bắt đầu|Ngừng|Thời tiết|Cách ly \(PHI\)|An toàn):", RegexOptions.Compiled);

    public static (string Description, string Dosage) Split(string? text)
    {
        var t = (text ?? string.Empty).Replace("\r\n", "\n");
        if (!t.StartsWith(DescPrefix, StringComparison.Ordinal)) return (string.Empty, t.Trim());

        var body = t[DescPrefix.Length..].Trim();
        var lines = body.Split('\n');
        string Join(int from, int to) => string.Join('\n', lines[from..to]).Trim();

        var at = Array.FindIndex(lines, l => l.Trim() == DosageMarker);
        if (at >= 0) return (Join(0, at), Join(at + 1, lines.Length));

        // Bản lưu cũ không có dòng "Hướng dẫn sử dụng:": tách ở dòng phiếu đầu tiên, không có thì ở dòng cuối
        at = lines.Length > 1 ? Array.FindIndex(lines, 1, l => UsageLine.IsMatch(l.Trim())) : -1;
        if (at < 0) at = lines.Length > 1 ? lines.Length - 1 : -1;
        return at < 0 ? (body, string.Empty) : (Join(0, at), Join(at, lines.Length));
    }

    public static string Combine(string? description, string? dosage)
    {
        var d = (description ?? string.Empty).Trim();
        var u = (dosage ?? string.Empty).Trim();
        return d.Length == 0 ? u : $"{DescPrefix} {d}\n\n{DosageMarker}\n{u}".TrimEnd();
    }
}
