using System.Text.Json;
using Lavitree.Application.DTOs;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Services;

/// <summary>
/// TASK-71: dựng hồ sơ gửi chuyên gia từ dữ liệu đã lưu. Mọi truy vấn đều lọc theo chủ tài khoản,
/// nên mã ca khám hoặc mã kế hoạch của người khác lọt vào metadata cũng không lấy ra được gì.
/// </summary>
public class ExpertContextBuilder(LavitreeDbContext db)
{
    public const int MaxPreviousTurns = 3;
    private const int MaxQuestionChars = 600;
    private const int MaxAnswerChars = 1500;
    private const int MaxPlanSteps = 10;
    /// <summary>Câu hỏi nối tiếp về cùng ảnh: chỉ nhìn lại vài lượt gần nhất.</summary>
    private const int ImageLookbackAnswers = 3;

    public async Task<ExpertContextSnapshot> BuildAsync(
        Guid userId,
        ChatSession session,
        ChatMessage answer,
        string? diseaseCode,
        ExpertReviewDecision decision,
        ExpertReviewReason? farmerReason,
        CancellationToken ct)
    {
        var ordered = session.Messages.Where(m => !m.IsDeleted).OrderBy(m => m.SequenceNumber).ToList();
        var imageCase = await LoadImageCaseAsync(userId, ordered, answer, diseaseCode, ct);
        var plan = await LoadCarePlanAsync(userId, PlanId(answer.MetadataJson), ct);

        string? diseasePlant = null;
        if (plan?.PlantName == null && imageCase == null && !string.IsNullOrWhiteSpace(diseaseCode))
        {
            diseasePlant = await db.Diseases.AsNoTracking()
                .Where(d => d.ClassCode == diseaseCode)
                .Select(d => d.Plant.Name)
                .FirstOrDefaultAsync(ct);
        }

        return new ExpertContextSnapshot
        {
            CapturedAt = DateTime.UtcNow,
            FarmerReason = farmerReason,
            LaviReasons = decision.Reasons.ToList(),
            PlantName = imageCase?.PlantName ?? plan?.PlantName ?? diseasePlant,
            PreviousTurns = PreviousTurns(ordered, answer),
            ImageCase = imageCase,
            CarePlan = plan
        };
    }

    /// <summary>Các cặp hỏi đáp ngay trước câu đang gửi (cũ trước, mới sau), cắt ngắn nếu quá dài.</summary>
    public static List<ExpertContextTurn> PreviousTurns(IReadOnlyList<ChatMessage> ordered, ChatMessage answer)
    {
        var turns = new List<ExpertContextTurn>();
        ChatMessage? question = null;
        // Câu hỏi của chính câu trả lời đang gửi đã nằm riêng trong phiếu: vòng lặp dừng trước khi ghép cặp đó
        foreach (var message in ordered.Where(m => m.SequenceNumber < answer.SequenceNumber))
        {
            if (message.Role == "user")
            {
                question = message;
            }
            else if (question != null)
            {
                turns.Add(new ExpertContextTurn
                {
                    Question = Shorten(question.Content, MaxQuestionChars),
                    Answer = Shorten(message.Content.Replace("[DRAFT_RECOMMENDATION]", string.Empty), MaxAnswerChars),
                    At = message.CreatedAt
                });
                question = null;
            }
        }
        return turns.TakeLast(MaxPreviousTurns).ToList();
    }

    public static string Shorten(string text, int max)
    {
        var trimmed = text.Trim();
        return trimmed.Length <= max ? trimmed : trimmed[..max].TrimEnd() + "…";
    }

    private async Task<ExpertContextImageCase?> LoadImageCaseAsync(
        Guid userId, IReadOnlyList<ChatMessage> ordered, ChatMessage answer, string? diseaseCode, CancellationToken ct)
    {
        var ownId = ExpertReviewEligibility.ImageCaseId(answer.MetadataJson);
        var diagnosisId = ownId ?? ordered
            .Where(m => m.Role == "assistant" && m.SequenceNumber < answer.SequenceNumber)
            .TakeLast(ImageLookbackAnswers)
            .Select(m => ExpertReviewEligibility.ImageCaseId(m.MetadataJson))
            .LastOrDefault(id => id != null);
        if (diagnosisId == null) return null;

        var record = await db.DiagnosisRecords.AsNoTracking()
            .Include(r => r.Disease).ThenInclude(d => d.Plant)
            .Include(r => r.ExpertDisease)
            .FirstOrDefaultAsync(r => r.Id == diagnosisId && r.UserId == userId && !r.IsDeleted, ct);
        if (record == null) return null;

        var top3 = ParseTop3(record.Top3Json);
        // Ảnh ở câu trước nhưng nay đã hỏi sang bệnh khác: không đính kèm nhầm ca
        if (ownId == null && !string.IsNullOrWhiteSpace(diseaseCode)
            && record.Disease.ClassCode != diseaseCode && record.ExpertDisease?.ClassCode != diseaseCode
            && top3.All(t => t.ClassCode != diseaseCode))
            return null;

        return new ExpertContextImageCase
        {
            DiagnosisId = record.Id,
            ImageUrl = record.OriginalImageUrl,
            GradcamUrl = record.GradCamImageUrl,
            PlantName = record.Disease.Plant?.Name,
            DiseaseName = record.Disease.CommonNameVi,
            ClassCode = record.Disease.ClassCode,
            Confidence = record.Confidence,
            IsUncertain = record.IsUncertain,
            Top3 = top3,
            Notes = record.Notes,
            DiagnosedAt = record.CreatedAt
        };
    }

    private async Task<ExpertContextCarePlan?> LoadCarePlanAsync(Guid userId, Guid? planId, CancellationToken ct)
    {
        if (planId == null) return null;
        var plan = await db.CarePlans.AsNoTracking()
            .Include(p => p.Plant)
            .Include(p => p.Steps.Where(s => !s.IsDeleted)).ThenInclude(s => s.Product)
            .FirstOrDefaultAsync(p => p.Id == planId && p.UserId == userId && !p.IsDeleted, ct);
        if (plan == null) return null;

        return new ExpertContextCarePlan
        {
            Id = plan.Id,
            Title = plan.Title,
            PlantName = plan.Plant?.Name,
            Location = plan.Location,
            HarvestDate = plan.HarvestDate,
            Steps = plan.Steps
                .OrderBy(s => s.ScheduledDate ?? DateOnly.MaxValue).ThenBy(s => s.StepOrder)
                .Take(MaxPlanSteps)
                .Select(s => new ExpertContextPlanStep
                {
                    Title = s.Title,
                    StepType = s.StepType,
                    Status = s.Status,
                    ScheduledDate = s.ScheduledDate,
                    ProductName = s.Product?.Name
                })
                .ToList()
        };
    }

    public static List<Top3ItemDto> ParseTop3(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            return JsonSerializer.Deserialize<List<Top3ItemDto>>(json) ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }

    private static Guid? PlanId(string? metadataJson)
    {
        if (string.IsNullOrWhiteSpace(metadataJson)) return null;
        try
        {
            using var doc = JsonDocument.Parse(metadataJson);
            return doc.RootElement.ValueKind == JsonValueKind.Object
                && doc.RootElement.TryGetProperty("plan_id", out var p) && p.ValueKind == JsonValueKind.String
                && Guid.TryParse(p.GetString(), out var id) ? id : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
