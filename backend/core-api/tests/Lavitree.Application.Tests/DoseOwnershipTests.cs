using System.Collections.Generic;
using System.Linq;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Xunit;

namespace Lavitree.Application.Tests;

/// <summary>Chuyên gia giữ liều, quản trị viên giữ thông tin thuốc: phần của người này không bị người kia ghi đè.</summary>
public class DoseOwnershipTests
{
    [Fact]
    public void Editing_description_keeps_the_dose()
    {
        var saved = ProductText.Combine("Thuốc trừ nấm\n• Phổ rộng", "• Liều lượng: 50 g / bình 16 lít\n• An toàn: đeo găng");
        var after = ProductText.Combine("Mô tả mới", ProductText.Split(saved).Dosage);
        Assert.Equal(("Mô tả mới", "• Liều lượng: 50 g / bình 16 lít\n• An toàn: đeo găng"), ProductText.Split(after));
    }

    [Theory]
    [InlineData(null, "", "")]
    [InlineData("Pha 50 g", "", "Pha 50 g")]
    [InlineData("Mô tả: Chỉ có mô tả", "Chỉ có mô tả", "")]
    [InlineData("Mô tả: Trừ nấm\r\n• Liều lượng: 50 g\r\n• An toàn: găng", "Trừ nấm", "• Liều lượng: 50 g\n• An toàn: găng")]
    [InlineData("Mô tả: Trừ nấm\nPha theo bao bì", "Trừ nấm", "Pha theo bao bì")]
    public void Splits_new_and_old_text(string? text, string description, string dosage) =>
        Assert.Equal((description, dosage), ProductText.Split(text));

    [Fact]
    public void Description_only_survives_a_round_trip() =>
        Assert.Equal(("Dòng 1\nDòng 2", ""), ProductText.Split(ProductText.Combine("Dòng 1\nDòng 2", "")));

    [Fact]
    public void A_dose_needs_a_number()
    {
        Assert.False(new UsageProfile { DoseText = "theo hướng dẫn trên bao bì" }.HasDose);
        Assert.False(new UsageProfile { DoseAmount = 50 }.HasDose);
        Assert.False(new UsageProfile { Method = "Phun ướt đều" }.HasDose);
        Assert.True(new UsageProfile { DoseAmount = 50, DoseUnit = "g" }.HasDose);
        Assert.True(new UsageProfile { DoseText = "1 kg tỏi ngâm 1 lít rượu" }.HasDose);
        Assert.True(new UsageProfile { DosePerArea = new AreaDose { Min = 20, Max = 30, Unit = "tấn/ha" } }.HasDose);
    }

    private static readonly PlantCategory Tomato = new() { Id = 1, Name = "Cà chua" };
    private static readonly PlantCategory Corn = new() { Id = 2, Name = "Ngô" };
    private static Disease D(int id, PlantCategory p, string code = "x") => new() { Id = id, PlantId = p.Id, Plant = p, ClassCode = code };
    private static ProductUsageRule R(PlantCategory p, int? disease = null, bool ok = true) => new()
    {
        PlantId = p.Id, Plant = p, DiseaseId = disease, IsVerified = ok, Profile = new UsageProfile { DoseAmount = 50, DoseUnit = "g" }
    };
    private static string State(IEnumerable<Disease> d, params ProductUsageRule[] r) => DoseCoverage.ForProduct(d, r).Single().State;

    [Fact]
    public void Coverage_tells_what_is_missing()
    {
        var two = new[] { D(1, Tomato), D(2, Tomato) };
        Assert.Equal(PlantDoseState.Missing, State(two));
        Assert.Equal(PlantDoseState.Ok, State(two, R(Tomato)));
        Assert.Equal(PlantDoseState.Missing, State(two, R(Tomato, 1)));
        Assert.Equal(PlantDoseState.Ok, State(two, R(Tomato, 1), R(Tomato, 2)));
        Assert.Equal(PlantDoseState.Review, State(two, R(Tomato), R(Tomato, 1, ok: false)));
        Assert.Empty(DoseCoverage.ForProduct(new[] { D(3, Corn, "Corn___healthy") }, new List<ProductUsageRule>()));
        Assert.Equal(new[] { "Cà chua:ok", "Ngô:missing" },
            DoseCoverage.ForProduct(new[] { D(1, Tomato), D(4, Corn) }, new[] { R(Tomato) }).Select(p => $"{p.PlantName}:{p.State}"));
    }

    [Fact]
    public void Stopped_product_is_not_work()
    {
        var plants = new List<PlantDoseState> { new() { PlantName = "Ngô" } };
        Assert.True(new ProductDoseCoverage { IsAllowed = true, Plants = plants }.NeedsWork);
        Assert.False(new ProductDoseCoverage { IsAllowed = false, Plants = plants }.NeedsWork);
    }
}
