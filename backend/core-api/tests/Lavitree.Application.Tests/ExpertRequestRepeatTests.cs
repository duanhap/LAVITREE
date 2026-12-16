using Lavitree.Application.Services;
using Xunit;

namespace Lavitree.Application.Tests;

/// <summary>loi-code/05: gửi ca cho chuyên gia lần nữa không nối trùng mô tả.</summary>
public class ExpertRequestRepeatTests
{
    [Theory]
    [InlineData(false, null, null, false)]                                       // lần đầu
    [InlineData(false, "Lá vàng", "Nhờ xem giúp", false)]
    [InlineData(true, "Lá vàng", null, true)]                                    // gửi lại, không thêm mô tả
    [InlineData(true, "Lá vàng\n\n[Gửi Bác sĩ]: Nhờ xem giúp", "Nhờ xem giúp", true)] // bấm đúp cùng mô tả
    [InlineData(true, "Nhờ xem giúp", "Nhờ xem giúp", true)]                     // lúc khám không có ghi chú
    [InlineData(true, "Lá vàng\n\n[Gửi Bác sĩ]: Nhờ xem giúp", "Thêm ảnh mặt dưới lá", false)] // bổ sung mô tả mới
    public void IsRepeatExpertRequest(bool already, string? notes, string? farmerNotes, bool expected)
    {
        Assert.Equal(expected, DiagnosisService.IsRepeatExpertRequest(already, notes, farmerNotes));
    }
}
