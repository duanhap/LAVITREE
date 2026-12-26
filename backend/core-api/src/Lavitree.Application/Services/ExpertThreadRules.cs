using Lavitree.Domain.Entities;

namespace Lavitree.Application.Services;

/// <summary>TASK-71 phần 2: trạng thái của một ca hỏi chuyên gia. Hàm thuần để kiểm thử.</summary>
public static class ExpertThreadRules
{
    public const string Waiting = "WAITING";
    public const string Discussing = "DISCUSSING";
    public const string Closed = "CLOSED";

    public const string Farmer = "FARMER";
    public const string Expert = "EXPERT";

    public const string Text = "TEXT";
    public const string Conclusion = "CONCLUSION";
    public const string Reopened = "REOPENED";

    public const int MaxBodyLength = 2000;

    /// <summary>Tên hiện cho ca "Hỏi chung" (không gắn ca khám hay phiếu chat).</summary>
    public const string GeneralTitle = "Hỏi chung với chuyên gia";
    public const int MaxPageSize = 50;

    /// <summary>Số thẻ ca tối đa trong một đoạn chat gộp (ca có hoạt động gần nhất được giữ).</summary>
    public const int MaxTimelineCases = 100;

    /// <summary>Lúc mở ca, để thẻ ca luôn đứng trước tin đầu tiên của nó (cuộc trao đổi của ca cũ được tạo muộn hơn tin).</summary>
    public static DateTime CaseOpenedAt(DateTime createdAt, DateTime? firstMessageAt) =>
        firstMessageAt is { } first && first <= createdAt ? first.AddMilliseconds(-1) : createdAt;

    /// <summary>Kết quả bấm "Nhận ca".</summary>
    public enum ClaimOutcome { Claimed, AlreadyMine, TakenByOther, TakenOver }

    /// <summary>
    /// Ai được nhận ca. Ca chưa ai nhận hoặc đã là của mình: nhận được. Của người khác: chỉ nhận lại khi
    /// bấm xác nhận (force). Máy chủ làm đúng luật này bằng một câu UPDATE có điều kiện, nên hai người
    /// bấm cùng lúc thì chỉ một người thắng (không cần SELECT FOR UPDATE).
    /// </summary>
    public static ClaimOutcome Claim(Guid? current, Guid me, bool force) =>
        current == null ? ClaimOutcome.Claimed
        : current == me ? ClaimOutcome.AlreadyMine
        : force ? ClaimOutcome.TakenOver
        : ClaimOutcome.TakenByOther;

    /// <summary>Ca đang do chuyên gia khác giữ: trả lời/kết luận phải bấm "nhận lại ca" trước.</summary>
    public static bool HeldByOther(Guid? assigned, Guid me) => assigned is { } owner && owner != me;

    /// <summary>Mọi ca đang ghi tên người này, kể cả ca đã chốt: nông dân nhắn tiếp là ca mở lại với đúng người đó.</summary>
    public static IQueryable<ExpertThread> HeldBy(IQueryable<ExpertThread> threads, Guid userId) =>
        threads.Where(t => t.AssignedExpertId == userId);

    public const string AssignedToOtherCode = "ASSIGNED_TO_OTHER";

    /// <summary>Chuyên gia trả lời một ca chưa ai nhận thì tự nhận ca đó.</summary>
    public static bool AutoClaimsOnReply(string role, Guid? current) => role == Expert && current == null;

    public const int MaxSearchLength = 80;

    /// <summary>Chuỗi tìm ca: bỏ khoảng trắng thừa, bỏ ký tự đại diện của LIKE; rỗng thì không lọc.</summary>
    public static string? NormalizeSearch(string? q)
    {
        if (string.IsNullOrWhiteSpace(q)) return null;
        var cleaned = string.Join(' ', q.Trim().Replace("%", " ").Replace("_", " ").Replace("\\", " ")
            .Split(' ', StringSplitOptions.RemoveEmptyEntries));
        if (cleaned.Length == 0) return null;
        return cleaned.Length > MaxSearchLength ? cleaned[..MaxSearchLength] : cleaned;
    }

    /// <summary>Lọc hàng chờ theo người xử lý: me | none | all (mặc định).</summary>
    public static string? NormalizeAssignedFilter(string? value) =>
        value?.Trim().ToLowerInvariant() switch { "me" => "me", "none" => "none", null or "" or "all" => null, _ => "invalid" };

    /// <summary>
    /// Hàng chờ của chuyên gia bỏ ca do chính người đó tạo: mở ca của mình thì họ là nông dân,
    /// mốc "chuyên gia đã đọc" không bao giờ tiến nên số đỏ sáng mãi. Ca vẫn còn ở phía nông dân.
    /// Ca của quản trị viên là ca thử, không phải nông dân hỏi, nên cũng bỏ.
    /// </summary>
    public static IQueryable<ExpertThread> ExpertQueueFor(IQueryable<ExpertThread> threads, Guid expertUserId) =>
        threads.Where(t => t.UserId != expertUserId && t.User.Role != UserRoles.Admin);

    /// <summary>Trả lời cũ hơn mốc này lúc tạo cuộc trao đổi thì coi như nông dân đã xem (trước đó mốc xem nằm ở từng máy).</summary>
    public static readonly TimeSpan BackfillUnreadWindow = TimeSpan.FromDays(7);

    public static bool IsStatus(string? value) => value is Waiting or Discussing or Closed;

    /// <summary>
    /// Nông dân hỏi lại sau khi đã chốt thì mở lại ca. Chuyên gia nhắn thường thì chuyển sang đang trao đổi,
    /// riêng ca đã chốt thì nhắn thêm không tự mở lại. Kết luận luôn chốt ca.
    /// </summary>
    public static string NextStatus(string current, string senderRole, string kind)
    {
        if (kind == Conclusion) return Closed;
        if (senderRole == Farmer) return current == Closed ? Discussing : current;
        return current == Waiting ? Discussing : current;
    }

    public static bool Reopens(string current, string senderRole, string kind) =>
        current == Closed && senderRole == Farmer && kind != Conclusion;

    public static string? ValidateBody(string? body, bool hasImage)
    {
        var text = (body ?? string.Empty).Trim();
        if (text.Length == 0 && !hasImage) return "Bạn chưa nhập nội dung.";
        if (text.Length > MaxBodyLength) return $"Tin nhắn dài tối đa {MaxBodyLength} ký tự.";
        return null;
    }

    /// <summary>Nội dung kết luận của một phiếu chat, đủ để đọc mà không cần mở phiếu.</summary>
    public static string PlanConclusionText(string status, string? revisedAnswer, string? reviewerNotes)
    {
        var lead = status switch
        {
            "MODIFIED" => string.IsNullOrWhiteSpace(revisedAnswer) ? "Đã sửa lại câu trả lời của Lavi." : revisedAnswer.Trim(),
            "REJECTED" => "Không nên làm theo câu trả lời này của Lavi.",
            _ => "Đồng ý với câu trả lời của Lavi."
        };
        return string.IsNullOrWhiteSpace(reviewerNotes) ? lead : $"{lead}\n\n{reviewerNotes.Trim()}";
    }

    public static string DiagnosisConclusionText(string? verdict, string? expertDiseaseName, string? notes)
    {
        var lead = verdict switch
        {
            "CORRECT" => "Lavi đoán đúng bệnh.",
            "INCORRECT" => string.IsNullOrWhiteSpace(expertDiseaseName)
                ? "Lavi đoán chưa đúng bệnh."
                : $"Lavi đoán chưa đúng. Bệnh theo chuyên gia: {expertDiseaseName.Trim()}.",
            "INCONCLUSIVE" => "Chưa kết luận được từ ảnh này.",
            _ => null
        };
        var body = (notes ?? string.Empty).Trim();
        if (lead == null) return body;
        return body.Length == 0 ? lead : $"{lead}\n\n{body}";
    }
}
