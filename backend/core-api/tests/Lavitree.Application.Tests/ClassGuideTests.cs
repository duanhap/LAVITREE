using Lavitree.Application.DTOs;

namespace Lavitree.Application.Tests;

/// <summary>UAT 20/12 lỗi 5: ảnh cà chua đốm vòng ra "đốm vòng khoai tây", người dùng chọn lại cây.</summary>
public class ClassGuideTests
{
    private static readonly string[] All =
    {
        "Potato___Early_blight", "Potato___Late_blight", "Potato___healthy",
        "Tomato___Early_blight", "Tomato___Late_blight", "Tomato___healthy",
        "Pepper,_bell___Bacterial_spot", "Peach___Bacterial_spot", "Tomato___Bacterial_spot",
        "Orange___Haunglongbing_(Citrus_greening)",
    };

    [Fact]
    public void Cung_benh_tren_cay_khac()
    {
        Assert.Equal(new[] { "Tomato___Early_blight" }, ClassGuideDto.SameDiseaseOtherPlants("Potato___Early_blight", All));
        Assert.Equal(
            new[] { "Peach___Bacterial_spot", "Tomato___Bacterial_spot" },
            ClassGuideDto.SameDiseaseOtherPlants("Pepper,_bell___Bacterial_spot", All));
    }

    [Fact]
    public void Benh_chi_co_o_mot_cay_thi_khong_co_lua_chon()
    {
        Assert.Empty(ClassGuideDto.SameDiseaseOtherPlants("Orange___Haunglongbing_(Citrus_greening)", All));
        Assert.Empty(ClassGuideDto.SameDiseaseOtherPlants("khong-hop-le", All));
    }
}
