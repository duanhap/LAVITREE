using Lavitree.Api.Controllers;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Services;
using Xunit;

namespace Lavitree.Application.Tests;

/// <summary>TASK-71: câu nào được gửi chuyên gia, và hồ sơ gửi kèm lấy đúng các câu trước.</summary>
public class ExpertReviewEligibilityTests
{
    private const string Tag = "[DRAFT_RECOMMENDATION] ";

    [Fact]
    public void StoredDecisionWins()
    {
        // Câu chào: agent ghi eligible = false, dù có nhãn nháp và nội dung nhắc tới thuốc, liều
        var greeting = ExpertReviewEligibility.Decide(
            """{"is_draft_recommendation":true,"expert_review":{"eligible":false,"kinds":[],"suggested":false,"reasons":[]}}""",
            Tag + "Chào bạn, Lavi giúp chọn thuốc, pha 25 g phun cho cây.");
        Assert.False(greeting.Eligible);

        var medicine = ExpertReviewEligibility.Decide(
            """{"expert_review":{"eligible":true,"kinds":["medicine"],"suggested":true,"reasons":[{"code":"NEAR_HARVEST","text":"Sát ngày hái."}]}}""", "x");
        Assert.True(medicine.Eligible);
        Assert.True(medicine.Suggested);
        Assert.False(medicine.ImageOnly);
        Assert.Equal("NEAR_HARVEST", Assert.Single(medicine.Reasons).Code);
    }

    [Theory]
    [InlineData("""["image_diagnosis"]""", true)]
    [InlineData("""["image_diagnosis","treatment"]""", false)]
    public void ImageOnlyNeedsARealCase(string kinds, bool imageOnly)
    {
        var d = ExpertReviewEligibility.Decide($$$"""{"expert_review":{"eligible":true,"kinds":{{{kinds}}}}}""", "x");
        Assert.True(d.Eligible);
        Assert.Equal(imageOnly, d.ImageOnly);
    }

    [Theory]
    // Tin nhắn cũ, chưa có trường expert_review
    [InlineData("""{"is_draft_recommendation":true}""", "Chào bạn! Lavi giúp bạn chọn thuốc và lên lịch phun.", false)]
    [InlineData("""{"is_draft_recommendation":true,"citations":[]}""", "Hôm nay Hà Nội có mưa 12 mm, không nên phun.", false)]
    [InlineData("""{"is_draft_recommendation":true,"citations":[{"x":1}]}""", "Mốc sương do nấm gây ra.", false)]
    [InlineData("""{"is_draft_recommendation":true,"guardrail_triggered":"HARVEST_BEFORE_PHI_VIOLATION","is_offline_fallback":true}""", "Chào bạn", false)]
    [InlineData("""{"is_draft_recommendation":true,"suggested_products":[{"product_id":1}]}""", "Dùng Ridomil.", true)]
    [InlineData("""{"is_draft_recommendation":true,"guardrail_triggered":"HARVEST_BEFORE_PHI_VIOLATION"}""", "Không phun.", true)]
    [InlineData("""{"is_draft_recommendation":true,"citations":[{"x":1}]}""", "Cắt bỏ lá bệnh, tránh tưới lên lá.", true)]
    [InlineData("""{"is_draft_recommendation":true}""", "Pha 25 g cho bình 16 lít rồi phun.", true)]
    [InlineData("""{"suggested_products":[{"product_id":1}]}""", "Không có nhãn nháp", false)]
    [InlineData("""{bad json""", "Pha 25 g rồi phun", false)]
    [InlineData(null, "Pha 25 g rồi phun", false)]
    public void LegacyMessagesAreInferredFromSavedData(string? metadata, string content, bool expected)
    {
        Assert.Equal(expected, ExpertReviewEligibility.Decide(metadata, content).Eligible);
    }

    [Fact]
    public void ImageCaseIdIsParsedOrNull()
    {
        var id = Guid.NewGuid();
        Assert.Equal(id, ExpertReviewEligibility.ImageCaseId($$$"""{"image_case":{"diagnosis_id":"{{{id}}}"}}"""));
        Assert.Null(ExpertReviewEligibility.ImageCaseId("""{"image_case":null}"""));
        Assert.Null(ExpertReviewEligibility.ImageCaseId("""{"image_case":{"diagnosis_id":"../x"}}"""));
        Assert.Null(ExpertReviewEligibility.ImageCaseId("[]"));
    }

    [Fact]
    public void PreviousTurnsKeepLastThreePairsBeforeTheAnswer()
    {
        var messages = new List<ChatMessage>();
        for (var i = 1; i <= 5; i++)
        {
            messages.Add(new ChatMessage { Role = "user", Content = $"Hỏi {i}", SequenceNumber = i * 2 - 1 });
            messages.Add(new ChatMessage { Role = "assistant", Content = $"{Tag}Đáp {i}", SequenceNumber = i * 2 });
        }

        // Gửi câu trả lời thứ 5: kèm lượt 2, 3, 4; không lặp lại câu hỏi 5, không có lượt sau
        var turns = ExpertContextBuilder.PreviousTurns(messages, messages[^1]);
        Assert.Equal(["Hỏi 2", "Hỏi 3", "Hỏi 4"], turns.Select(t => t.Question));
        Assert.Equal("Đáp 4", turns[^1].Answer);

        Assert.Empty(ExpertContextBuilder.PreviousTurns(messages, messages[1]));
        Assert.Equal("Hỏi 1", Assert.Single(ExpertContextBuilder.PreviousTurns(messages, messages[3])).Question);
    }

    [Fact]
    public void LongTextIsShortened()
    {
        Assert.Equal("abc", ExpertContextBuilder.Shorten(" abc ", 10));
        Assert.Equal(new string('a', 10) + "…", ExpertContextBuilder.Shorten(new string('a', 50), 10));
    }

    [Fact]
    public void ReasonCodesAreAFixedList() =>
        Assert.Equal(["CHECK_MEDICINE", "DOUBT_DIAGNOSIS", "NOT_IMPROVING", "NEAR_HARVEST", "OTHER"], PlanApprovalsController.FarmerReasons.Keys);
}
