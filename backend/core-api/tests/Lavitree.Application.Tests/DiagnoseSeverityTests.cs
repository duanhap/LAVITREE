using Lavitree.Api.Controllers;
using Xunit;

namespace Lavitree.Application.Tests;

/// <summary>TASK-68 đợt 2: kết quả chưa chắc chắn không được dọa mức độ khẩn.</summary>
public class DiagnoseSeverityTests
{
    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    [InlineData(null)]
    public void Uncertain_Disease_NeverShowsUrgency(int? level)
    {
        var text = DiagnoseController.SeverityText(healthy: false, level, isUncertain: true);
        Assert.DoesNotContain("Nghiêm trọng", text);
        Assert.DoesNotContain("Khẩn cấp", text);
        Assert.DoesNotContain("24-48h", text);
        Assert.Contains("Chưa chắc chắn", text);
    }

    [Fact]
    public void Uncertain_Healthy_SaysMaybe()
    {
        Assert.Equal("Có thể khỏe mạnh (chưa chắc chắn)", DiagnoseController.SeverityText(true, null, true));
    }

    [Fact]
    public void Confident_KeepsExistingLevels()
    {
        Assert.Equal("Lá trong ảnh khỏe (Không phát hiện bệnh trên phiến lá)", DiagnoseController.SeverityText(true, 3, false));
        Assert.Equal("Nhẹ (Theo dõi định kỳ)", DiagnoseController.SeverityText(false, 1, false));
        Assert.Equal("Nghiêm trọng (Cần xử lý trong 24-48h)", DiagnoseController.SeverityText(false, null, false));
        Assert.Equal("Khẩn cấp (Cần xử lý ngay lập tức)", DiagnoseController.SeverityText(false, 3, false));
    }
}
