using Lavitree.Application.Services;

namespace Lavitree.Application.Tests;

/// <summary>Cùng một bài báo phải ra cùng một link, để không nhập trùng bài.</summary>
public class NormalizeUrlTests
{
    private const string Clean = "https://nguyenlieusinhhoc.com/cay-nho-bi-chay-la";

    [Theory]
    [InlineData("https://nguyenlieusinhhoc.com/cay-nho-bi-chay-la/")]
    [InlineData("https://nguyenlieusinhhoc.com/cay-nho-bi-chay-la/?srsltid=AfmBOoq3xYz")]
    [InlineData("http://www.NguyenLieuSinhHoc.com/cay-nho-bi-chay-la?utm_source=fb&fbclid=abc#binh-luan")]
    [InlineData("https://nguyenlieusinhhoc.com/cay-nho-bi-chay-la?gclid=1&gad_source=1&_gl=x&zarsrc=31")]
    public void Tracking_tails_and_spelling_variants_give_the_same_link(string url)
    {
        Assert.Equal(Clean, KnowledgeTextRules.NormalizeUrl(url));
    }

    [Fact]
    public void Query_that_picks_the_article_is_kept()
    {
        Assert.Equal("https://example.vn/tin?id=42", KnowledgeTextRules.NormalizeUrl("https://example.vn/tin?id=42&srsltid=x"));
    }
}
