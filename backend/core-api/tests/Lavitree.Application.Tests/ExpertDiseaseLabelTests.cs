using Lavitree.Api.Controllers;
using Lavitree.Domain.Entities;
using Xunit;

namespace Lavitree.Application.Tests;

/// <summary>loi-code 13.3: trang của nông dân lấy bệnh chuyên gia chọn làm tiêu đề khi model đoán sai.</summary>
public class ExpertDiseaseLabelTests
{
    private static DiagnosisRecord Record(string? verdict, Disease? expert) => new()
    {
        DiseaseId = 1,
        ExpertVerdict = verdict,
        ExpertDiseaseId = expert?.Id,
        ExpertDisease = expert,
    };

    [Fact]
    public void Incorrect_verdict_uses_expert_disease_name()
    {
        var late = new Disease { Id = 2, ClassCode = "Tomato___Late_blight", CommonNameVi = "Bệnh mốc sương" };
        Assert.Equal("Bệnh mốc sương", DiagnoseController.ExpertDiseaseLabel(Record(ExpertVerdicts.Incorrect, late)));
        var noName = new Disease { Id = 3, ClassCode = "Tomato___Leaf_Mold", CommonNameVi = "" };
        Assert.Equal("Tomato___Leaf_Mold", DiagnoseController.ExpertDiseaseLabel(Record(ExpertVerdicts.Incorrect, noName)));
    }

    [Fact]
    public void Other_verdicts_keep_model_title()
    {
        var late = new Disease { Id = 2, ClassCode = "Tomato___Late_blight", CommonNameVi = "Bệnh mốc sương" };
        Assert.Null(DiagnoseController.ExpertDiseaseLabel(Record(ExpertVerdicts.Correct, late)));
        Assert.Null(DiagnoseController.ExpertDiseaseLabel(Record(null, null)));
        Assert.Null(DiagnoseController.ExpertDiseaseLabel(Record(ExpertVerdicts.Incorrect, new Disease { Id = 1, ClassCode = "x" })));
    }
}
