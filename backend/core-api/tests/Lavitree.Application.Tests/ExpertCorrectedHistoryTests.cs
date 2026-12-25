using System.Reflection;
using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Lavitree.Application.Tests;

/// <summary>
/// Lỗi 24/12: chuyên gia kết luận "Bệnh thối đen trên nho" cho ca Lavi đoán là đốm vòng khoai tây,
/// hồ sơ chỉ đổi tên bệnh còn cây, cách xử lý, thuốc và cảnh báo vẫn của bệnh cũ.
/// </summary>
public class ExpertCorrectedHistoryTests
{
    private static readonly Guid User = Guid.NewGuid();

    private static Disease Make(int id, string code, string name, string plant, string product) => new()
    {
        Id = id, ClassCode = code, CommonNameVi = name, SeverityLevel = 3,
        Plant = new PlantCategory { Name = plant },
        DiseaseProducts = new List<DiseaseProduct> { new() { Product = new Product { Id = id, Name = product, IsAllowed = true } } },
    };

    private static readonly Disease Potato = Make(1, "Potato___Early_blight", "Bệnh đốm vòng khoai tây", "Khoai tây", "Thuốc khoai");
    private static readonly Disease Grape = Make(2, "Grape___Black_rot", "Bệnh thối đen trên nho", "Nho", "Thuốc nho");
    private static readonly Disease Healthy = Make(3, "Grape___healthy", "Lá nho khỏe", "Nho", "x");

    private static DiagnosisRecord Record(string? verdict, Disease? expert) => new()
    {
        Id = Guid.NewGuid(), UserId = User, DiseaseId = Potato.Id, Disease = Potato,
        Confidence = 0.878f, IsUncertain = true, RecoveryStatus = "Đang theo dõi",
        ExpertVerdict = verdict, ExpertDiseaseId = expert?.Id, ExpertDisease = expert,
        CarePlanId = Guid.NewGuid(), CarePlan = new CarePlan { Title = "Luống khoai", DiseaseCode = Potato.ClassCode },
    };

    /// <summary>Kho giả: chỉ trả lời đúng các hàm cần, gọi hàm khác là lỗi.</summary>
    public class Stub : DispatchProxy
    {
        public Dictionary<string, Func<object?[], object?>> On = new();
        protected override object? Invoke(MethodInfo? m, object?[]? args) =>
            On.TryGetValue(m!.Name, out var f) ? f(args!) : throw new NotSupportedException(m.Name);
    }

    private static T Fake<T>(params (string Name, Func<object?[], object?> Do)[] on) where T : class
    {
        var proxy = DispatchProxy.Create<T, Stub>();
        foreach (var (name, run) in on) ((Stub)(object)proxy).On[name] = run;
        return proxy;
    }

    private static DiagnosisService Service(DiagnosisRecord record, List<string> sourceCodes) => new(
        null!, null!, null!,
        Fake<IDiagnosisRepository>(
            ("GetDetailAsync", _ => Task.FromResult<DiagnosisRecord?>(record)),
            ("FindWithDiseaseAndPlanAsync", _ => Task.FromResult<DiagnosisRecord?>(record)),
            ("CountByUserAsync", _ => Task.FromResult(1)),
            ("GetPageByUserAsync", _ => Task.FromResult(new List<DiagnosisRecord> { record }))),
        Fake<IDiseaseRepository>(
            ("GetWithTreatmentAsync", a => Task.FromResult(new[] { Potato, Grape, Healthy }.FirstOrDefault(d => d.ClassCode == (string)a[0]!)))),
        Fake<IKnowledgeSourceRepository>(
            ("GetApprovedSourcesAsync", a => { sourceCodes.Add((string)a[0]!); return Task.FromResult(new List<VerifiedSourceDto>()); })),
        Fake<ICarePlanRepository>(), null!, null!, Fake<IUnitOfWork>(("SaveChangesAsync", _ => Task.FromResult(1))), null!,
        NullLogger<DiagnosisService>.Instance);

    [Fact]
    public async Task Detail_follows_the_expert_disease()
    {
        var sources = new List<string>();
        var record = Record(ExpertVerdicts.Incorrect, Grape);
        var data = (await Service(record, sources).GetHistoryDetailAsync(record.Id, User, false, null, default)).Value!;

        Assert.Equal("Nho", data.Result!.PlantName);
        Assert.Equal("Bệnh thối đen trên nho", data.Result.DiseaseName);
        Assert.Equal("Grape___Black_rot", data.Result.ClassCode);
        Assert.Equal("Thuốc nho", Assert.Single(data.RecommendedProducts).Name);
        Assert.Equal(new[] { "Grape___Black_rot" }, sources);
        Assert.False(data.IsUncertain);
        Assert.Null(data.Warning);
        // Vẫn giữ lại máy đã đoán gì, và báo kế hoạch cũ không còn khớp
        Assert.Equal("Bệnh đốm vòng khoai tây", data.PredictedDiseaseName);
        Assert.True(data.PredictedUncertain);
        Assert.Equal("Potato___Early_blight", Assert.Single(data.Result.Top3).ClassCode);
        Assert.True(data.CarePlanOutdated);
    }

    /// <summary>Bệnh chuyên gia tự nhập: đổi tên cây và bệnh, không đưa thuốc, cách chữa hay nguồn của bệnh máy đoán.</summary>
    [Fact]
    public async Task Typed_disease_shows_its_name_without_any_guide()
    {
        var sources = new List<string>();
        var record = Record(ExpertVerdicts.Incorrect, null);
        record.ExpertOtherDisease = "Bệnh ghẻ sẹo";
        record.ExpertOtherPlant = "Bưởi";
        var service = Service(record, sources);

        var data = (await service.GetHistoryDetailAsync(record.Id, User, false, null, default)).Value!;
        Assert.Equal(("Bưởi", "Bệnh ghẻ sẹo", ""), (data.Result!.PlantName, data.Result.DiseaseName, data.Result.ClassCode));
        Assert.Equal("Bệnh ghẻ sẹo", data.ExpertDiseaseName);
        Assert.Null(data.ExpertClassCode);
        Assert.Equal("", data.Result.SeverityLevel);
        Assert.False(data.IsUncertain);
        Assert.Null(data.Warning);
        Assert.Empty(data.TreatmentGuidelines);
        Assert.Empty(data.RecommendedProducts);
        Assert.Empty(sources);
        Assert.True(data.CarePlanOutdated);

        var item = Assert.Single((await service.GetHistoryAsync(User, 1, 9, default)).Items);
        Assert.Equal(("Bưởi", "Bệnh ghẻ sẹo", "", false), (item.PlantName, item.ExpertDiseaseName, item.ClassCode, item.IsUncertain));
        Assert.Equal(ServiceStatus.Ok, (await service.UpdateRecoveryAsync(record.Id, User, new() { RecoveryStatus = "Đã đỡ" }, default)).Status);
    }

    [Theory]
    [InlineData(null)]
    [InlineData(ExpertVerdicts.Inconclusive)]
    public async Task Detail_keeps_the_model_disease_without_a_conclusion(string? verdict)
    {
        var record = Record(verdict, null);
        var sources = new List<string>();
        var data = (await Service(record, sources).GetHistoryDetailAsync(record.Id, User, false, null, default)).Value!;
        Assert.Equal("Potato___Early_blight", data.Result!.ClassCode);
        Assert.True(data.IsUncertain);
        Assert.Empty(data.TreatmentGuidelines);
        Assert.Empty(data.RecommendedProducts);
        Assert.Empty(sources);
        Assert.NotNull(data.Warning);
        Assert.False(data.CarePlanOutdated);
    }

    [Fact]
    public async Task Confirmed_case_keeps_disease_but_is_no_longer_uncertain()
    {
        var record = Record(ExpertVerdicts.Correct, null);
        var data = (await Service(record, new()).GetHistoryDetailAsync(record.Id, User, false, null, default)).Value!;
        Assert.Equal("Potato___Early_blight", data.Result!.ClassCode);
        Assert.False(data.IsUncertain);
        Assert.Equal("Thuốc khoai", Assert.Single(data.RecommendedProducts).Name);
    }

    [Fact]
    public async Task List_follows_the_expert_disease()
    {
        var record = Record(ExpertVerdicts.Incorrect, Grape);
        var item = Assert.Single((await Service(record, new()).GetHistoryAsync(User, 1, 9, default)).Items);
        Assert.Equal(("Nho", "Grape___Black_rot", "Bệnh đốm vòng khoai tây", false),
            (item.PlantName, item.ClassCode, item.PredictedDiseaseName, item.IsUncertain));
    }

    [Fact]
    public async Task Expert_says_healthy_then_no_recovery_status()
    {
        var record = Record(ExpertVerdicts.Incorrect, Healthy);
        var service = Service(record, new());
        Assert.Null((await service.GetHistoryDetailAsync(record.Id, User, false, null, default)).Value!.RecoveryStatus);
        var update = await service.UpdateRecoveryAsync(record.Id, User, new() { RecoveryStatus = "Đã đỡ" }, default);
        Assert.Equal(ServiceStatus.Unprocessable, update.Status);
    }
}
