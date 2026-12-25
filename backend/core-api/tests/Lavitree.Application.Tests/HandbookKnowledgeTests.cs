using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Services;

namespace Lavitree.Application.Tests;

/// <summary>Bài Sổ tay đã đăng thành đoạn cho Lavi đọc, và so liều của bài với nguồn khác.</summary>
public class HandbookKnowledgeTests
{
    private const string Markdown = """
        ## 1. Giới thiệu chung và Tác nhân gây bệnh

        * **Tác nhân:** do nấm ***Phytophthora infestans*** gây ra, lây rất nhanh khi trời ẩm.

        ---

        ## 2. Triệu chứng nhận biết trên đồng ruộng
        ### Giai đoạn chớm bệnh
        * Vết úng nước màu xám xanh ở mép lá.
        ### Hậu quả thất thu
        * Lá cháy khô, quả rụng hàng loạt.

        ## 4. Biện pháp quản lý và phòng trừ tổng hợp (IPM)
        ### 4.1. Canh tác nông nghiệp & Vệ sinh đồng ruộng
        * Lên luống cao, tỉa lá già cho thoáng.
        ### 4.3. Biện pháp hóa học
        * Phun khi bệnh mới chớm, theo nguyên tắc 4 đúng.

        ## 5. Bảng tóm tắt hoạt chất và lưu ý an toàn
        | Hoạt chất | Cơ chế | Lưu ý |
        | :--- | :--- | :--- |
        | **Mancozeb** | Tiếp xúc | Cách ly 7 ngày |

        ## Câu hỏi thường gặp (FAQ)
        Câu hỏi viết lại trong bài, đã có ở phần riêng.

        ## Nguồn tham khảo
        - Thông tư 75, https://datafiles.chinhphu.vn/a.pdf
        """;

    private const string Faq = """[{"question":"Bệnh lây qua đâu?","answer":"Qua gió, nước mưa và nước tưới đọng trên lá."}]""";

    private static HandbookDisease Article(string markdown = Markdown, string status = "PUBLISHED") => new()
    {
        ClassCode = "Tomato___Late_blight", Title = "Bệnh mốc sương", ContentMarkdown = markdown, FaqJson = Faq, Status = status, LastReviewedAt = new DateTime(2026, 12, 24, 20, 0, 0, DateTimeKind.Utc)
    };

    private static readonly Disease Blight = new() { Id = 1, ClassCode = "Tomato___Late_blight", CommonNameVi = "Bệnh mốc sương", Plant = new PlantCategory { Name = "Cà chua" } };

    [Fact]
    public void Article_is_cut_by_heading_with_the_right_kind()
    {
        var passages = HandbookPassages.Split(Markdown, null, Faq);
        string Of(string unit) => string.Join("\n", passages.Where(p => p.UnitType == unit).Select(p => p.Text));

        Assert.Contains("Phytophthora infestans gây ra", Of("CAUSE_CONDITIONS"));
        // Mục con "Hậu quả" không nói rõ loại thì theo mục cha
        Assert.Contains("Giai đoạn chớm bệnh:", Of("SYMPTOMS"));
        Assert.Contains("quả rụng hàng loạt", Of("SYMPTOMS"));
        Assert.Contains("tỉa lá già", Of("PREVENTION"));
        Assert.Contains("nguyên tắc 4 đúng", Of("TREATMENT"));
        Assert.Contains("- Mancozeb. Cơ chế: Tiếp xúc. Lưu ý: Cách ly 7 ngày.", Of("TREATMENT"));
        Assert.Contains("Hỏi: Bệnh lây qua đâu?", Of("SUMMARY"));

        var all = string.Join("\n", passages.Select(p => p.Text));
        Assert.DoesNotContain("chinhphu", all);
        Assert.DoesNotContain("viết lại trong bài", all);
        Assert.DoesNotContain("*", all);
        Assert.DoesNotContain("---", all);
    }

    [Fact]
    public void Long_parts_are_cut_and_nothing_is_lost()
    {
        var sentences = Enumerable.Range(1, 120).Select(i => $"Câu số {i} nói về cách chăm vườn cho thoáng.").ToList();
        var noStop = string.Join(' ', Enumerable.Range(1, 600).Select(i => $"chữ{i}"));
        var passages = HandbookPassages.Split($"## Canh tác\n{string.Join(' ', sentences)}\n\n## Triệu chứng\n{noStop}", null, "không phải json");
        Assert.All(passages, p => Assert.InRange(p.Text.Length, 1, HandbookPassages.MaxChars));
        var all = string.Join("\n", passages.Select(p => p.Text));
        Assert.All(sentences, s => Assert.Contains(s, all));
        Assert.All(new[] { "chữ1 ", "chữ300", "chữ600" }, s => Assert.Contains(s, all));
        Assert.Empty(HandbookPassages.Split("", null, null));
        Assert.Empty(HandbookPassages.Split(null, " ", "[1, null, {\"question\": 5}]"));
    }

    [Fact]
    public void Republishing_replaces_only_what_changed()
    {
        var rows = new List<KnowledgeSource>();
        Assert.True(HandbookKnowledgeSync.Replace(rows, Article(), Blight, null, rows.Add));
        Assert.All(rows, r =>
        {
            Assert.True(r.IsManualApproved);
            Assert.Equal("https://lavitree.io.vn/handbook/Tomato___Late_blight", r.SourceUrl);
            Assert.Equal("25/12/2026", r.PublishedDate);
            Assert.Equal("Cà chua", r.PlantName);
        });

        var before = rows.ToList();
        Assert.False(HandbookKnowledgeSync.Replace(before, Article(), Blight, null, _ => Assert.Fail("Không đổi chữ thì không thêm đoạn")));

        var added = new List<KnowledgeSource>();
        Assert.True(HandbookKnowledgeSync.Replace(before, Article(Markdown.Replace("Cách ly 7 ngày", "Cách ly 14 ngày")), Blight, null, added.Add));
        Assert.Contains("Cách ly 14 ngày", Assert.Single(added).EvidenceText);
        Assert.Contains("Cách ly 7 ngày", Assert.Single(before, r => r.IsDeleted).EvidenceText);
    }

    [Theory]
    [InlineData("DRAFT")]
    [InlineData("NEEDS_REVIEW")]
    public void Article_not_published_is_withdrawn_from_lavi(string status)
    {
        var rows = new List<KnowledgeSource>();
        HandbookKnowledgeSync.Replace(rows, Article(), Blight, null, rows.Add);
        Assert.True(HandbookKnowledgeSync.Replace(rows.ToList(), Article(status: status), Blight, null, _ => Assert.Fail("Không được thêm")));
        Assert.All(rows, r => Assert.True(r.IsDeleted));
    }

    [Theory]
    [InlineData("https://lavitree.io.vn/handbook/Tomato___Late_blight", true)]
    [InlineData("http://www.lavitree.io.vn/handbook", true)]
    [InlineData("https://lavitree.io.vn/store/2", false)]
    [InlineData("https://bao.vn/?u=https://lavitree.io.vn/handbook/x", false)]
    [InlineData(null, false)]
    public void Handbook_link_is_recognised(string? url, bool expected) => Assert.Equal(expected, HandbookPassages.IsHandbookUrl(url));

    [Fact]
    public void Link_of_every_class_starts_with_the_handbook_prefix() =>
        Assert.All(KnowledgeClassCatalog.All38Classes, c =>
        {
            var url = HandbookPassages.UrlFor(c.ModelClass);
            Assert.DoesNotContain(' ', url);
            Assert.Equal(c.ModelClass, Uri.UnescapeDataString(url[HandbookPassages.UrlPrefix.Length..]));
        });

    private static readonly string[] Medicines = { "Mancozeb", "Mancozeb 80WP", "Aliette 80WG", "Fosetyl-aluminium" };

    private static List<DoseConflictFinder.Conflict> Compare(string article, params string[] others) =>
        DoseConflictFinder.Compare(DoseConflictFinder.Extract(article, Medicines, "bài"),
            others.SelectMany(o => DoseConflictFinder.Extract(o, Medicines, "nguồn")).ToList());

    [Theory]
    [InlineData("Phun Mancozeb, cách ly 7 ngày.", "Mancozeb: thời gian cách ly tối thiểu 14 ngày")]
    [InlineData("- Mancozeb. Cơ chế: tiếp xúc. Lưu ý: PHI 7 ngày.", "Mancozeb cách ly 10-14 ngày")]
    [InlineData("Aliette 80WG pha 40 g cho bình 16 lít.", "Aliette 80WG: 20g/16 lít nước")]
    [InlineData("Aliette 80WG pha 2,5 g/lít.", "Aliette 80WG liều 100 gam cho 20 lít")]
    public void Different_numbers_for_the_same_medicine_are_reported(string article, string other) => Assert.Single(Compare(article, other));

    [Theory]
    // Khớp, hoặc nằm trong khoảng
    [InlineData("Mancozeb cách ly 7 ngày.", "Mancozeb cách ly 5-7 ngày")]
    [InlineData("Aliette 80WG pha 40 g cho bình 16 lít.", "Aliette 80WG: 2,5g/lít")]
    // Không có con số
    [InlineData("Mancozeb: cách ly theo nhãn thuốc.", "Mancozeb cách ly 14 ngày")]
    // Khác thuốc, hoặc không rõ số của thuốc nào
    [InlineData("Aliette 80WG cách ly 7 ngày.", "Mancozeb cách ly 14 ngày")]
    [InlineData("Mancozeb và Aliette 80WG cách ly 7 ngày.", "Mancozeb cách ly 14 ngày")]
    // Số ngày phun lại không phải số ngày cách ly
    [InlineData("Mancozeb. Lưu ý cách ly và an toàn: phun lại sau 7 ngày.", "Mancozeb cách ly 14 ngày")]
    public void Same_or_unclear_numbers_are_not_reported(string article, string other) => Assert.Empty(Compare(article, other));

    [Fact]
    public void One_agreeing_source_is_enough() =>
        Assert.Empty(Compare("Mancozeb cách ly 7 ngày.", "Mancozeb cách ly 14 ngày", "Mancozeb cách ly 7 ngày"));
}
