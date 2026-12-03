using System;

namespace Lavitree.Domain.Common;

/// <summary>
/// "Còn N ngày thu hoạch" chỉ đúng vào ngày ghi nhận: trừ số ngày đã trôi qua (theo lịch Việt Nam) khi đọc lại.
/// </summary>
public static class HarvestCountdown
{
    private static readonly TimeSpan VietnamOffset = TimeSpan.FromHours(7);

    public static int? Remaining(int? daysLeft, DateTime recordedAtUtc, DateTime nowUtc)
    {
        if (daysLeft == null) return null;
        var elapsed = ((nowUtc + VietnamOffset).Date - (recordedAtUtc + VietnamOffset).Date).Days;
        return Math.Max(0, daysLeft.Value - Math.Max(0, elapsed));
    }
}
