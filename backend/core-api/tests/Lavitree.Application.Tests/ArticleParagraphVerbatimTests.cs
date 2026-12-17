using Lavitree.Application.Services;

namespace Lavitree.Application.Tests;

/// <summary>
/// TASK-A03: đoạn trích phải trùng khớp từng ký tự với bài đã dán. Quy tắc nhận diện tiểu mục
/// "Biện pháp canh tác:" (TASK-15-R52) không được áp lên câu hoàn chỉnh mở đầu bằng cùng cụm từ.
/// Danh sách câu/tiêu đề giữ giống test web subMeasureHeading.test.mjs.
/// </summary>
public class ArticleParagraphVerbatimTests
{
    private static readonly string LongParagraph =
        string.Join(" ", Enumerable.Repeat("Bệnh mốc sương phát sinh mạnh khi trời mát, ẩm độ cao kéo dài nhiều ngày.", 7));

    [Theory]
    [InlineData("Biện pháp canh tác quan trọng nhất là thu gom lá bệnh và tỉa cành sát gốc.")]
    [InlineData("Biện pháp sinh học có hiệu quả không? Có, nếu phun sớm!")]
    [InlineData("Biện pháp canh tác: Thu gom, tiêu hủy tàn dư cây bệnh sau mỗi vụ.")]
    [InlineData("Biện pháp hóa học: luân phiên hoạt chất")]
    [InlineData("Kỹ thuật chăm sóc gồm tưới gốc, bón cân đối và tỉa lá già…")]
    [InlineData("Lưu ý khi phun thuốc phải mang đồ bảo hộ và \"đọc kỹ nhãn.\"")]
    [InlineData("1. Biện pháp canh tác là nền tảng của quản lý dịch hại. Cần làm từ đầu vụ")]
    [InlineData("Phương pháp xử lý đất trước khi trồng bằng vôi bột kết hợp phơi ải trong nhiều tuần liên tục giúp giảm đáng kể nguồn nấm bệnh còn tồn lưu từ vụ trước trên ruộng")]
    public void Full_sentence_starting_like_a_heading_is_kept_verbatim(string sentence)
    {
        Assert.Equal(new[] { LongParagraph, sentence }, CoalesceLines($"{LongParagraph}\n\n{sentence}"));
    }

    [Fact]
    public void Long_paragraphs_starting_like_a_heading_stay_separate_and_verbatim()
    {
        var p1 = "Biện pháp canh tác là nền tảng. " + LongParagraph;
        var p2 = "Biện pháp sinh học dùng nấm đối kháng. " + LongParagraph;

        Assert.Equal($"{p1}\n\n{p2}", KnowledgeTextRules.CoalesceArticleParagraphs($"{p1}\n\n{p2}"));
    }

    [Theory]
    [InlineData("Biện pháp canh tác", "### Biện pháp canh tác:")]
    [InlineData("Biện pháp canh tác:", "### Biện pháp canh tác:")]
    [InlineData("**Biện pháp sinh học:**", "### Biện pháp sinh học:")]
    [InlineData("### 4.1. Biện pháp hóa học", "### 4.1. Biện pháp hóa học:")]
    [InlineData("Biện pháp vật lý", "### Biện pháp vật lý:")]
    [InlineData("Biện pháp sinh học (nấm Trichoderma spp. và Bacillus)", "### Biện pháp sinh học (nấm Trichoderma spp. và Bacillus):")]
    [InlineData("Lưu ý khi phun thuốc", "### Lưu ý khi phun thuốc:")]
    public void Short_heading_still_becomes_heading_and_keeps_its_body(string heading, string expected)
    {
        Assert.Equal(
            new[] { LongParagraph, expected, LongParagraph },
            CoalesceLines($"{LongParagraph}\n\n{heading}\n\n{LongParagraph}"));
    }

    private static string[] CoalesceLines(string article) =>
        KnowledgeTextRules.CoalesceArticleParagraphs(article).Split('\n', StringSplitOptions.RemoveEmptyEntries);
}
