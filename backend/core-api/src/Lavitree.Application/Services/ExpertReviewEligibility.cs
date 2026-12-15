using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Lavitree.Application.Services;

public sealed record ExpertReviewReason(
    [property: JsonPropertyName("code")] string Code,
    [property: JsonPropertyName("text")] string Text);

/// <summary>Câu trả lời có được gửi chuyên gia không, Lavi có đề nghị không và vì sao.</summary>
public sealed record ExpertReviewDecision(
    [property: JsonPropertyName("eligible")] bool Eligible,
    [property: JsonPropertyName("kinds")] IReadOnlyList<string> Kinds,
    [property: JsonPropertyName("suggested")] bool Suggested,
    [property: JsonPropertyName("reasons")] IReadOnlyList<ExpertReviewReason> Reasons)
{
    public static readonly ExpertReviewDecision No = new(false, [], false, []);

    /// <summary>Chỉ được gửi vì có ảnh khám: Core phải tìm thấy đúng ca khám của chính chủ mới cho gửi.</summary>
    [JsonIgnore]
    public bool ImageOnly => Eligible && Kinds.Count == 1 && Kinds[0] == ExpertReviewEligibility.KindImage;
}

/// <summary>
/// TASK-71: điều kiện gửi chuyên gia, đọc từ metadata mà agent-service lưu cùng tin nhắn (`expert_review`).
/// Tin nhắn cũ chưa có trường này thì suy từ dữ liệu đã lưu: có thẻ thuốc, đề xuất kế hoạch, chốt chặn cách ly,
/// liều lượng, hoặc vừa có tài liệu tham khảo vừa nêu ít nhất hai việc điều trị. Không rõ thì không cho gửi.
/// </summary>
public static partial class ExpertReviewEligibility
{
    public const string KindMedicine = "medicine";
    public const string KindTreatment = "treatment";
    public const string KindImage = "image_diagnosis";

    [GeneratedRegex(@"(?<![\w.,])\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*(?:gram|gam|gr|g|kg|ml|cc|lít|lit|l)(?!\w)", RegexOptions.IgnoreCase)]
    private static partial Regex Dose();

    [GeneratedRegex(@"pha|phun|tưới|bón|rải|rắc", RegexOptions.IgnoreCase)]
    private static partial Regex Apply();

    private static readonly Regex[] TreatmentActions =
    [
        new(@"(?:cắt|tỉa|ngắt|nhổ)\s+(?:bỏ|cành|lá|cây)", RegexOptions.IgnoreCase),
        new(@"tiêu hủy|thu gom|xa vườn", RegexOptions.IgnoreCase),
        new(@"phun|xịt", RegexOptions.IgnoreCase),
        new(@"bón\s+\w+|rải vôi|rắc vôi", RegexOptions.IgnoreCase),
        new(@"tưới gốc|(?:không|tránh|hạn chế|ngừng) tưới|thoát nước", RegexOptions.IgnoreCase),
        new(@"chế phẩm|trichoderma|bacillus", RegexOptions.IgnoreCase),
        new(@"luân canh|thông thoáng|xử lý đất", RegexOptions.IgnoreCase)
    ];

    public static ExpertReviewDecision Decide(string? metadataJson, string? content)
    {
        if (string.IsNullOrWhiteSpace(metadataJson)) return ExpertReviewDecision.No;
        try
        {
            using var doc = JsonDocument.Parse(metadataJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return ExpertReviewDecision.No;
            return doc.RootElement.TryGetProperty("expert_review", out var review) && review.ValueKind == JsonValueKind.Object
                ? FromStored(review)
                : FromLegacy(doc.RootElement, content ?? string.Empty);
        }
        catch (JsonException)
        {
            return ExpertReviewDecision.No;
        }
    }

    /// <summary>Mã ca khám ảnh gắn với tin nhắn (agent chỉ lưu mã, Core tự đọc hồ sơ của chính chủ).</summary>
    public static Guid? ImageCaseId(string? metadataJson)
    {
        if (string.IsNullOrWhiteSpace(metadataJson)) return null;
        try
        {
            using var doc = JsonDocument.Parse(metadataJson);
            return doc.RootElement.ValueKind == JsonValueKind.Object
                && doc.RootElement.TryGetProperty("image_case", out var image) && image.ValueKind == JsonValueKind.Object
                && image.TryGetProperty("diagnosis_id", out var id) && id.ValueKind == JsonValueKind.String
                && Guid.TryParse(id.GetString(), out var guid) ? guid : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static ExpertReviewDecision FromStored(JsonElement review)
    {
        if (!review.TryGetProperty("eligible", out var eligible) || eligible.ValueKind != JsonValueKind.True)
            return ExpertReviewDecision.No;

        var kinds = review.TryGetProperty("kinds", out var k) && k.ValueKind == JsonValueKind.Array
            ? k.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!).ToList()
            : [];
        var reasons = review.TryGetProperty("reasons", out var r) && r.ValueKind == JsonValueKind.Array
            ? r.EnumerateArray()
                .Where(x => x.ValueKind == JsonValueKind.Object
                    && x.TryGetProperty("code", out var c) && c.ValueKind == JsonValueKind.String
                    && x.TryGetProperty("text", out var t) && t.ValueKind == JsonValueKind.String)
                .Select(x => new ExpertReviewReason(x.GetProperty("code").GetString()!, x.GetProperty("text").GetString()!))
                .ToList()
            : [];
        return new ExpertReviewDecision(true, kinds, reasons.Count > 0, reasons);
    }

    private static ExpertReviewDecision FromLegacy(JsonElement meta, string content)
    {
        var isDraft = (meta.TryGetProperty("is_draft_recommendation", out var d) && d.ValueKind == JsonValueKind.True)
            || content.Contains("[DRAFT_RECOMMENDATION]", StringComparison.OrdinalIgnoreCase);
        if (!isDraft) return ExpertReviewDecision.No;

        // Câu ngoại tuyến cũ gắn chốt chặn cho mọi câu khi chưa rõ ngày hái, kể cả câu chào: không dùng làm căn cứ
        var offline = meta.TryGetProperty("is_offline_fallback", out var o) && o.ValueKind == JsonValueKind.True;
        var guardrail = !offline && meta.TryGetProperty("guardrail_triggered", out var g) && g.ValueKind == JsonValueKind.String;

        var kinds = new List<string>();
        if (HasItems(meta, "suggested_products") || guardrail || (Dose().IsMatch(content) && Apply().IsMatch(content)))
            kinds.Add(KindMedicine);
        if (HasItems(meta, "plan_proposals")
            || (HasItems(meta, "citations") && TreatmentActions.Count(a => a.IsMatch(content)) >= 2))
            kinds.Add(KindTreatment);
        return kinds.Count == 0 ? ExpertReviewDecision.No : new ExpertReviewDecision(true, kinds, false, []);
    }

    private static bool HasItems(JsonElement meta, string name) =>
        meta.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Array && v.GetArrayLength() > 0;
}
