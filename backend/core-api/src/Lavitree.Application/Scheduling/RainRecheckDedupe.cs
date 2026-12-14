using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;

namespace Lavitree.Application.Scheduling;

/// <summary>
/// TASK-69: chống trùng thẻ "dời vì mưa". Khóa = bước + ngày cũ + ngày mới.
/// - Đã có thẻ chờ đúng khóa: giữ nguyên, không tạo thêm (lần chạy sau không có gì mới).
/// - Người dùng đã bỏ qua / áp dụng đúng khóa đó: không nhắc lại.
/// - Thẻ chờ của bước mà khóa khác (dự báo đổi, ngày mới khác): hết hiệu lực, tạo thẻ mới.
/// - Trời hết mưa, hoặc không còn ngày khô: thẻ chờ hết hiệu lực (EXPIRED, bỏ khóa để sau này đề xuất lại được).
/// - Không có dự báo / dự báo mô phỏng: giữ nguyên thẻ chờ, không tạo mới.
/// </summary>
public static class RainRecheckDedupe
{
    public const string ReasonChanged = "Dự báo đã thay đổi, đã có đề xuất mới.";
    public const string ReasonDry = "Dự báo không còn mưa vào buổi phun.";
    public const string ReasonNoSafeDate = "Không còn ngày khô phù hợp để dời.";
    public const string ReasonStepChanged = "Bước đã thay đổi hoặc đã qua ngày.";

    public static string Key(Guid stepId, DateOnly from, DateOnly to) =>
        $"rain:{stepId:N}:{from:yyyyMMdd}:{to:yyyyMMdd}";

    /// <summary>Tiền tố khóa của mọi thẻ dời vì mưa của một bước.</summary>
    public static string StepPrefix(Guid stepId) => $"rain:{stepId:N}:";

    public static bool TryParse(string? key, out Guid stepId, out DateOnly from, out DateOnly to)
    {
        stepId = Guid.Empty;
        from = default;
        to = default;
        var parts = (key ?? string.Empty).Split(':');
        return parts.Length == 4 && parts[0] == "rain"
            && Guid.TryParseExact(parts[1], "N", out stepId)
            && DateOnly.TryParseExact(parts[2], "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out from)
            && DateOnly.TryParseExact(parts[3], "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out to);
    }

    /// <param name="CreateKey">Khác null: tạo thẻ mới với khóa này.</param>
    /// <param name="KeepKey">Khác null: thẻ chờ đúng khóa này đã có, giữ nguyên.</param>
    /// <param name="ObsoleteKeys">Các thẻ chờ cần đánh dấu hết hiệu lực, kèm lý do.</param>
    public sealed record Decision(string? CreateKey, string? KeepKey, IReadOnlyList<string> ObsoleteKeys, string? ObsoleteReason);

    /// <param name="pendingKeys">Khóa các thẻ đang chờ của bước này.</param>
    /// <param name="resolvedKeys">Khóa các thẻ của bước này người dùng đã bỏ qua / áp dụng / bị lỗi.</param>
    public static Decision Decide(
        Guid stepId,
        DateOnly from,
        RainRecheckResult result,
        IReadOnlyCollection<string> pendingKeys,
        IReadOnlyCollection<string> resolvedKeys)
    {
        switch (result.Outcome)
        {
            case RainRecheckOutcome.Move when result.NewDate.HasValue:
            {
                var key = Key(stepId, from, result.NewDate.Value);
                var keep = pendingKeys.Contains(key) ? key : null;
                var obsolete = pendingKeys.Where(k => k != key).ToList();
                var create = keep == null && !resolvedKeys.Contains(key) ? key : null;
                return new Decision(create, keep, obsolete, obsolete.Count > 0 ? ReasonChanged : null);
            }
            case RainRecheckOutcome.NoSafeDate:
                return new Decision(null, null, pendingKeys.ToList(), pendingKeys.Count > 0 ? ReasonNoSafeDate : null);
            case RainRecheckOutcome.Dry:
            case RainRecheckOutcome.NotNeeded:
                return new Decision(null, null, pendingKeys.ToList(), pendingKeys.Count > 0 ? ReasonDry : null);
            default:
                return new Decision(null, null, Array.Empty<string>(), null);
        }
    }
}
