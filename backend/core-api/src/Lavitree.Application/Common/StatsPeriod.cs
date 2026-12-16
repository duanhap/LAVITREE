using System.Globalization;
using System.Text.RegularExpressions;

namespace Lavitree.Application.Common;

/// <summary>Kỳ thống kê đã kiểm tra hợp lệ. Ngày là ngày lịch Việt Nam, đầu và cuối đều tính.</summary>
public sealed record StatsPeriod(DateOnly From, DateOnly To)
{
    public int Days => To.DayNumber - From.DayNumber + 1;
    public DateOnly PrevTo => From.AddDays(-1);
    public DateOnly PrevFrom => From.AddDays(-Days);
}

/// <summary>Đọc kỳ lọc theo ngày giờ Việt Nam, dùng chung cho trang thống kê và danh sách đơn hàng.</summary>
public static class StatsPeriodResolver
{
    public const string TimeZoneId = "Asia/Ho_Chi_Minh";
    public const int DefaultRangeDays = 30;
    public const int MaxRangeDays = 366;
    private static readonly Regex RangePattern = new(@"^(\d{1,3})d$", RegexOptions.Compiled | RegexOptions.IgnoreCase);

    public static TimeZoneInfo VietnamTimeZone { get; } = ResolveVietnamTimeZone();

    private static TimeZoneInfo ResolveVietnamTimeZone()
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(TimeZoneId); }
        catch (TimeZoneNotFoundException)
        {
            // Windows không có ICU: dùng tên múi giờ Windows tương đương (UTC+7, không đổi giờ mùa hè)
            return TimeZoneInfo.FindSystemTimeZoneById("SE Asia Standard Time");
        }
    }

    public static DateOnly TodayInVietnam(DateTime utcNow) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc), VietnamTimeZone));

    /// <summary>Nửa đêm (00:00 giờ VN) của một ngày, đổi ra UTC.</summary>
    public static DateTime VietnamMidnightUtc(DateOnly day) =>
        DateTime.SpecifyKind(
            TimeZoneInfo.ConvertTimeToUtc(day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified), VietnamTimeZone),
            DateTimeKind.Utc);

    /// <summary>
    /// Đọc tham số kỳ. Ưu tiên from/to (YYYY-MM-DD); không có thì range=Nd (vd 7d, 30d, 90d); mặc định 30 ngày
    /// tính đến hôm nay giờ VN. Trả thông báo lỗi tiếng Việt nếu sai.
    /// </summary>
    public static bool TryResolvePeriod(string? range, string? from, string? to, DateOnly todayVn,
        out StatsPeriod period, out string error)
    {
        period = new StatsPeriod(todayVn, todayVn);
        error = string.Empty;

        var hasFrom = !string.IsNullOrWhiteSpace(from);
        var hasTo = !string.IsNullOrWhiteSpace(to);
        DateOnly start, end;

        if (hasFrom || hasTo)
        {
            if (!hasFrom || !hasTo)
            {
                error = "Cần nhập cả ngày bắt đầu (from) và ngày kết thúc (to).";
                return false;
            }
            if (!DateOnly.TryParseExact(from!.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out start)
                || !DateOnly.TryParseExact(to!.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out end))
            {
                error = "Ngày không đúng định dạng YYYY-MM-DD (ví dụ 2026-12-10).";
                return false;
            }
        }
        else
        {
            var days = DefaultRangeDays;
            if (!string.IsNullOrWhiteSpace(range))
            {
                var m = RangePattern.Match(range.Trim());
                if (!m.Success || !int.TryParse(m.Groups[1].Value, out days) || days < 1)
                {
                    error = "Tham số range không hợp lệ. Dùng dạng 7d, 30d hoặc 90d.";
                    return false;
                }
            }
            end = todayVn;
            start = todayVn.AddDays(-(days - 1));
        }

        if (start > end)
        {
            error = "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.";
            return false;
        }
        if (end.DayNumber - start.DayNumber + 1 > MaxRangeDays)
        {
            error = $"Kỳ thống kê tối đa {MaxRangeDays} ngày.";
            return false;
        }

        period = new StatsPeriod(start, end);
        return true;
    }
}
