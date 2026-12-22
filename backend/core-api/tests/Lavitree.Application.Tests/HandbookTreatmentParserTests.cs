using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Xunit;

namespace Lavitree.Application.Tests;

/// <summary>UAT 21/12: bước xử lý lấy từ mục 4 của bài Sổ tay (thay bảng phác đồ thử).</summary>
public class HandbookTreatmentParserTests
{
    private const string Article = """
        ## 3. Điều kiện phát sinh
        Ẩm độ cao.

        ## 4. Biện pháp quản lý và phòng trừ tổng hợp (IPM)

        ### 4.1. Canh tác nông nghiệp & Vệ sinh đồng ruộng
        * **Nhổ bỏ cây bệnh:** tiêu hủy xa vườn.

        ### 4.2. Biện pháp sinh học
        * Dùng Trichoderma.

        ### 4.3. Biện pháp hóa học
        * Luân phiên hoạt chất.

        ---

        ## 5. Bảng tóm tắt hoạt chất
        | a | b |
        """;

    private static readonly (string?, int?)[] NoProducts = [];

    [Fact]
    public void Each_subsection_of_section_4_becomes_a_step_in_order()
    {
        var steps = HandbookTreatmentParser.Parse(Article, NoProducts, null);

        Assert.Equal(3, steps.Count);
        Assert.Equal(new[] { 1, 2, 3 }, steps.Select(s => s.StepOrder));
        Assert.Equal("Canh tác nông nghiệp & Vệ sinh đồng ruộng", steps[0].ActionTitle);
        Assert.Equal("Biện pháp hóa học", steps[2].ActionTitle);
        Assert.Contains("Nhổ bỏ cây bệnh", steps[0].Instructions);
        Assert.DoesNotContain("Bảng tóm tắt", steps[2].Instructions);
        Assert.Equal(HarvestPhiRule.Always, steps[0].HarvestStatus);
        Assert.Equal(HarvestPhiRule.Always, steps[1].HarvestStatus);
    }

    [Fact]
    public void Chemical_step_waits_for_the_longest_phi_of_suggested_chemicals()
    {
        var products = new (string?, int?)[] { ("Hóa học", 7), ("Hóa học", 14), ("Sinh học", 0) };

        var chem = HandbookTreatmentParser.Parse(Article, products, 10)[2];

        Assert.Equal("7-14 ngày", chem.IsolationDays);
        Assert.Equal(HarvestPhiRule.Blocked, chem.HarvestStatus);
        Assert.Equal(HarvestPhiRule.Usable, HandbookTreatmentParser.Parse(Article, products, 20)[2].HarvestStatus);
    }

    [Theory]
    [InlineData("Chưa có dữ liệu đoạn trích đã duyệt cho phần này trong kho tri thức.")]
    [InlineData("* Chưa có dữ liệu đoạn trích đã duyệt cho phần này trong kho tri thức.")]
    public void Section_that_only_says_no_data_is_not_a_step(string placeholder)
    {
        var steps = HandbookTreatmentParser.Parse(Article.Replace("* Dùng Trichoderma.", placeholder), NoProducts, 30);

        Assert.Equal(2, steps.Count);
        Assert.DoesNotContain(steps, s => s.Instructions.Contains("Chưa có dữ liệu"));
        Assert.Equal(new[] { 1, 2 }, steps.Select(s => s.StepOrder));
    }

    [Fact]
    public void Chemical_step_without_known_phi_follows_the_label_once_harvest_date_is_known()
    {
        // UAT 22/12: còn 109 ngày mà bước hóa học "Theo nhãn thuốc" vẫn bị gạch. Biết ngày hái thì hiện (xem nhãn), đang hái thì chặn.
        var chem = HandbookTreatmentParser.Parse(Article, NoProducts, 30)[2];

        Assert.Equal(HandbookTreatmentParser.FollowLabel, chem.IsolationDays);
        Assert.Equal(HarvestPhiRule.Usable, chem.HarvestStatus);
        Assert.Equal(HarvestPhiRule.Blocked, HandbookTreatmentParser.Parse(Article, NoProducts, 0)[2].HarvestStatus);
        Assert.Equal(HarvestPhiRule.NeedsDate, HandbookTreatmentParser.Parse(Article, NoProducts, null)[2].HarvestStatus);
    }

    [Fact]
    public void Missing_section_or_unpublished_article_gives_no_steps()
    {
        Assert.Empty(HandbookTreatmentParser.Parse("## 1. Giới thiệu\nabc", NoProducts, null));
        Assert.Empty(HandbookTreatmentParser.Parse(null, NoProducts, null));

        var draft = new Disease { HandbookArticle = new HandbookDisease { Status = "DRAFT", ContentMarkdown = Article } };
        Assert.Empty(HandbookTreatmentParser.FromDisease(draft, null));
        var published = new Disease { HandbookArticle = new HandbookDisease { Status = "PUBLISHED", ContentMarkdown = Article } };
        Assert.Equal(3, HandbookTreatmentParser.FromDisease(published, null).Count);
    }
}
