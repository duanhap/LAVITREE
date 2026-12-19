using Lavitree.Infrastructure.Persistence;

namespace Lavitree.Application.Tests;

/// <summary>UAT 20/12 lỗi 4: Sổ tay ghi vàng lá gân xanh do "Nấm".</summary>
public class DiseasePathogenSeedTests
{
    private const string Greening = "Orange___Haunglongbing_(Citrus_greening)";

    [Theory]
    [InlineData(Greening, "Bệnh", "Vi khuẩn")]
    [InlineData("Tomato___Bacterial_spot", "Bệnh", "Vi khuẩn")]
    [InlineData("Tomato___Tomato_mosaic_virus", "Bệnh", "Virus")]
    [InlineData("Tomato___Tomato_Yellow_Leaf_Curl_Virus", "Bệnh", "Virus")]
    [InlineData("Tomato___Spider_mites Two-spotted_spider_mite", "Bệnh", "Nhện hại")]
    [InlineData("Tomato___Late_blight", "Bệnh", "Nấm")]
    [InlineData("Tomato___healthy", "Khỏe", "Khỏe mạnh")]
    public void PathogenType_FollowsClassCode(string code, string loai, string expected) =>
        Assert.Equal(expected, LavitreeDbContextSeeder.PathogenTypeFor(code, loai));

    [Theory]
    [InlineData(Greening, "Nấm", true)]
    [InlineData(Greening, "Vi khuẩn", false)]
    [InlineData("Tomato___Late_blight", "Nấm", false)]
    [InlineData("Tomato___Bacterial_spot", "Nấm", false)]
    public void OnlyTheKnownWrongRowIsFixed(string code, string current, bool expected) =>
        Assert.Equal(expected, LavitreeDbContextSeeder.NeedsPathogenFix(code, current));
}
