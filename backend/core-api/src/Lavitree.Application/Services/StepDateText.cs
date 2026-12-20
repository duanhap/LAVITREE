using System;
using System.Text.RegularExpressions;

namespace Lavitree.Application.Services;

/// <summary>Dời ngày một bước thì chữ "chiều 23/12" trong tên và ghi chú của bước đó cũng phải đổi theo.</summary>
public static class StepDateText
{
    public static string? Shift(string? text, DateOnly? from, DateOnly? to)
    {
        if (string.IsNullOrEmpty(text) || !from.HasValue || !to.HasValue || from == to) return text;

        // "Dời từ 23/12 vì mưa" là kể lại chuyện đã qua nên giữ nguyên
        var pattern = $@"(?<![\d/])(?<!(?:từ|tu|thay vì|thay vi)\s+(?:(?:ngày|ngay|hôm|hom|sáng|chiều)\s+)?)"
            + $@"0?{from.Value.Day}/0?{from.Value.Month}(?<year>/{from.Value.Year})?(?!/?\d)";
        return Regex.Replace(
            text,
            pattern,
            m => $"{to.Value.Day:00}/{to.Value.Month:00}" + (m.Groups["year"].Success ? $"/{to.Value.Year}" : string.Empty),
            RegexOptions.IgnoreCase);
    }
}
