using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Microsoft.Extensions.Logging.Abstractions;

namespace Lavitree.Application.Tests;

/// <summary>Kiểm nghiệp vụ chẩn đoán với repository, kho ảnh và ai-service giả lập (không cần CSDL).</summary>
public class DiagnosisServiceTests
{
    private const string LateBlight = "Tomato___Late_blight";

    private readonly FakeAi _ai = new();
    private readonly FakePlantCheck _plantCheck = new();
    private readonly FakeStorage _storage = new();
    private readonly FakeDiagnoses _diagnoses = new();
    private readonly FakeDiseases _diseases = new();
    private readonly FakeUnitOfWork _unitOfWork = new();
    private readonly FakeVisionLog _visionLog = new();
    private readonly FakeCarePlans _carePlans = new();
    private readonly FakeThreads _threads = new();

    private DiagnosisService CreateService() => new(
        _ai, _plantCheck, _storage, _diagnoses, _diseases, new FakeSources(), _carePlans, new FakeUsers(), _threads,
        _unitOfWork, _visionLog, NullLogger<DiagnosisService>.Instance);

    private static DiagnosisImage Image(string name = "leaf.bmp") =>
        new(name, 2, () => new MemoryStream(new byte[] { 0x42, 0x4D }));

    private Task<ServiceResult<DiagnoseResponseDto>> Diagnose(DiagnosisImage? image, Guid? userId, string? notes = null) =>
        CreateService().DiagnoseAsync(image, notes, userId, null, null, CancellationToken.None);

    [Fact]
    public async Task Farmer_valid_image_saves_record_and_both_images()
    {
        var userId = Guid.NewGuid();

        var result = await Diagnose(Image(), userId, "lá vàng");

        Assert.Equal(ServiceStatus.Ok, result.Status);
        var record = Assert.Single(_diagnoses.Records);
        Assert.Equal(userId, record.UserId);
        Assert.Equal("lá vàng", record.Notes);
        Assert.Equal(record.Id, result.Value!.DiagnosisId);
        Assert.Equal(2, _storage.Uploaded.Count);
        Assert.Equal(1, _unitOfWork.Saves);
        var log = Assert.Single(_visionLog.Entries);
        Assert.Equal(VisionOutcomes.Confident, log.Outcome);
        Assert.Equal(record.Id, log.DiagnosisRecordId);
    }

    [Fact]
    public async Task Chosen_plant_is_sent_to_ai_and_mismatch_is_reported()
    {
        _ai.Response.AutoClassCode = "Potato___Early_blight";
        _ai.Response.AutoPlantName = "Khoai tây";
        _ai.Response.PlantScores = [new() { Plant = "Potato", Confidence = 0.7f }, new() { Plant = "Tomato", Confidence = 0.25f }];

        var result = await CreateService().DiagnoseAsync(Image(), null, null, null, null, CancellationToken.None, " Tomato ");

        Assert.Equal(ServiceStatus.Ok, result.Status);
        Assert.Equal("Tomato", _ai.LastPlant);
        Assert.Equal("Tomato", result.Value!.PlantHint);
        Assert.Equal("Khoai tây", result.Value.AutoPlantName);
        Assert.Equal(["Potato", "Tomato"], result.Value.PlantScores!.Select(p => p.Plant));
        // Máy bị ép chọn trong bệnh cà chua: dù % cao vẫn là "chưa chắc chắn"
        Assert.True(result.Value.IsUncertain);
        Assert.True(result.Value.Result!.IsUncertain);
        Assert.Contains("khoai tây", result.Value.Warning);
        Assert.Equal(VisionOutcomes.Uncertain, _visionLog.Entries[^1].Outcome);
    }

    [Fact]
    public async Task Chosen_plant_matching_machine_has_no_mismatch_and_unknown_plant_is_rejected()
    {
        _ai.Response.AutoClassCode = "Tomato___Late_blight";
        _ai.Response.AutoPlantName = "Cà chua";
        _ai.Response.PlantScores = [new() { Plant = "Tomato", Confidence = 0.9f }];
        var ok = await CreateService().DiagnoseAsync(Image(), null, null, null, null, CancellationToken.None, "Tomato");
        Assert.Null(ok.Value!.AutoPlantName);
        Assert.Null(ok.Value.PlantScores);
        Assert.False(ok.Value.IsUncertain);

        var bad = await CreateService().DiagnoseAsync(Image(), null, null, null, null, CancellationToken.None, "Banana");
        Assert.Equal(ServiceStatus.Invalid, bad.Status);
        Assert.Equal(1, _ai.Calls);
        Assert.Equal("INVALID_PLANT", _visionLog.Entries[^1].ErrorCode);
    }

    [Theory]
    [InlineData("other", "other", "chưa học")]
    [InlineData("not_plant", "other", "chưa học")]
    [InlineData("Soybean", "Soybean", "đậu nành")]
    public async Task Second_opinion_names_another_plant_makes_result_uncertain(string seen, string doubt, string words)
    {
        _plantCheck.Answer = seen;

        var result = await Diagnose(Image(), Guid.NewGuid());

        Assert.Equal(1, _plantCheck.Calls);
        Assert.Equal(doubt, result.Value!.PlantDoubt);
        Assert.True(result.Value.IsUncertain);
        Assert.True(result.Value.Result!.IsUncertain);
        Assert.Equal(LateBlight, result.Value.Result.ClassCode);
        Assert.Contains(words, result.Value.Warning);
        Assert.Empty(result.Value.RecommendedProducts);
        Assert.Empty(result.Value.VerifiedSources);
        Assert.True(Assert.Single(_diagnoses.Records).IsUncertain);
        Assert.Equal(VisionOutcomes.Uncertain, _visionLog.Entries[^1].Outcome);
    }

    [Theory]
    [InlineData("Tomato")]
    [InlineData("unsure")]
    [InlineData("chữ lạ")]
    [InlineData(null)]
    public async Task Second_opinion_same_unsure_or_missing_keeps_result(string? seen)
    {
        _plantCheck.Answer = seen;

        var result = await Diagnose(Image(), null);

        Assert.Equal(1, _plantCheck.Calls);
        Assert.Null(result.Value!.PlantDoubt);
        Assert.False(result.Value.IsUncertain);
    }

    [Fact]
    public async Task Photo_is_not_sent_out_when_plant_is_chosen_or_result_is_ood_or_uncertain()
    {
        _plantCheck.Answer = "other";
        await CreateService().DiagnoseAsync(Image(), null, null, null, null, CancellationToken.None, "Tomato");
        _ai.Response.IsUncertain = true;
        await Diagnose(Image(), null);
        _ai.Response.IsUncertain = false;
        _ai.Response.IsOod = true;
        await Diagnose(Image(), null);

        Assert.Equal(0, _plantCheck.Calls);
    }

    [Fact]
    public async Task Guest_gets_result_but_nothing_is_stored()
    {
        var result = await Diagnose(Image(), userId: null);

        Assert.Equal(ServiceStatus.Ok, result.Status);
        Assert.Null(result.Value!.DiagnosisId);
        Assert.StartsWith("data:image/jpeg;base64,", result.Value.VisualEvidence!.GradcamImageUrl);
        Assert.Empty(_diagnoses.Records);
        Assert.Empty(_storage.Uploaded);
        Assert.Equal(0, _unitOfWork.Saves);
    }

    [Fact]
    public async Task Out_of_distribution_image_is_never_stored()
    {
        _ai.Response = new AiPredictionResponse { IsOod = true };

        var result = await Diagnose(Image(), Guid.NewGuid());

        Assert.True(result.Value!.IsOod);
        Assert.Empty(_diagnoses.Records);
        Assert.Empty(_storage.Uploaded);
        Assert.Equal(VisionOutcomes.Ood, Assert.Single(_visionLog.Entries).Outcome);
    }

    [Fact]
    public async Task Disallowed_or_deleted_products_are_not_recommended()
    {
        _diseases.Disease.DiseaseProducts = new List<DiseaseProduct>
        {
            new() { Product = new Product { Id = 1, Name = "Được phép", IsAllowed = true } },
            new() { Product = new Product { Id = 2, Name = "Bị cấm", IsAllowed = false } },
            new() { Product = new Product { Id = 3, Name = "Đã xóa", IsAllowed = true, IsDeleted = true } }
        };

        var result = await Diagnose(Image(), userId: null);

        Assert.Equal(1, Assert.Single(result.Value!.RecommendedProducts).Id);
    }

    [Fact]
    public async Task Uncertain_result_gives_no_treatment_products_or_sources()
    {
        const string handbook = "## 4. Cách xử lý\n\n### Cắt bỏ lá bệnh\n\nNgắt lá bị đốm.\n";
        _diseases.Disease.HandbookArticle = new() { Status = "PUBLISHED", ContentMarkdown = handbook };
        _diseases.Disease.DiseaseProducts = new List<DiseaseProduct>
        {
            new() { Product = new Product { Id = 1, Name = "Được phép", IsAllowed = true } }
        };
        var sure = (await Diagnose(Image(), userId: null)).Value!;
        Assert.NotEmpty(sure.TreatmentGuidelines);
        Assert.Single(sure.RecommendedProducts);

        _ai.Response.IsUncertain = true;
        var unsure = (await Diagnose(Image(), userId: null)).Value!;

        Assert.True(unsure.IsUncertain);
        Assert.Equal(LateBlight, unsure.Result!.ClassCode); // vẫn cho biết máy đang nghĩ tới bệnh gì
        Assert.Empty(unsure.TreatmentGuidelines);
        Assert.Empty(unsure.RecommendedProducts);
        Assert.Empty(unsure.VerifiedSources);
    }

    [Theory]
    [InlineData("leaf.txt", "UNSUPPORTED_FILE")]
    [InlineData(null, "MISSING_IMAGE")]
    public async Task Invalid_input_is_rejected_before_calling_ai(string? fileName, string errorCode)
    {
        var result = await Diagnose(fileName == null ? null : Image(fileName), Guid.NewGuid());

        Assert.Equal(ServiceStatus.Invalid, result.Status);
        Assert.Equal(0, _ai.Calls);
        Assert.Equal(errorCode, Assert.Single(_visionLog.Entries).ErrorCode);
    }

    [Fact]
    public async Task Storage_failure_creates_no_record()
    {
        _storage.Fail = true;

        var result = await Diagnose(Image(), Guid.NewGuid());

        Assert.Equal(ServiceStatus.StorageUnavailable, result.Status);
        Assert.Empty(_diagnoses.Records);
        Assert.Equal(VisionOutcomes.StorageError, Assert.Single(_visionLog.Entries).Outcome);
    }

    [Fact]
    public async Task Failed_save_removes_uploaded_images_and_still_logs()
    {
        _unitOfWork.Fail = true;

        await Assert.ThrowsAsync<InvalidOperationException>(() => Diagnose(Image(), Guid.NewGuid()));

        Assert.Equal(_storage.Uploaded, _storage.Deleted);
        var log = Assert.Single(_visionLog.Entries);
        Assert.Equal(VisionOutcomes.InternalError, log.Outcome);
        Assert.Equal("DB_SAVE_FAILED", log.ErrorCode);
    }

    [Fact]
    public async Task History_detail_of_another_farmer_is_not_found()
    {
        var record = new DiagnosisRecord { UserId = Guid.NewGuid(), Disease = _diseases.Disease };
        _diagnoses.Records.Add(record);

        var other = await CreateService().GetHistoryDetailAsync(record.Id, Guid.NewGuid(), isAdmin: false, null, CancellationToken.None);
        var admin = await CreateService().GetHistoryDetailAsync(record.Id, Guid.NewGuid(), isAdmin: true, null, CancellationToken.None);

        Assert.Equal(ServiceStatus.NotFound, other.Status);
        Assert.Equal(ServiceStatus.Ok, admin.Status);
    }

    [Fact]
    public async Task Request_expert_appends_notes_and_rejects_other_farmer()
    {
        var owner = Guid.NewGuid();
        var record = new DiagnosisRecord { UserId = owner, Notes = "lá vàng" };
        _diagnoses.Records.Add(record);
        var dto = new RequestExpertDto { FarmerNotes = " nhờ xem " };

        var other = await CreateService().RequestExpertAsync(record.Id, Guid.NewGuid(), false, dto, CancellationToken.None);
        Assert.Equal(ServiceStatus.Forbidden, other.Status);
        Assert.False(record.RequiresExpert);

        var result = await CreateService().RequestExpertAsync(record.Id, owner, false, dto, CancellationToken.None);
        Assert.Equal(ServiceStatus.Ok, result.Status);
        Assert.True(record.RequiresExpert);
        Assert.Equal("lá vàng\n\n[Gửi Bác sĩ]: nhờ xem", record.Notes);
    }

    [Theory]
    [InlineData("INCORRECT", null, ServiceStatus.Invalid)]
    [InlineData("INCORRECT", 7, ServiceStatus.Invalid)]
    [InlineData("INCORRECT", 8, ServiceStatus.Ok)]
    [InlineData("KHAC", null, ServiceStatus.Invalid)]
    [InlineData(null, 8, ServiceStatus.Invalid)]
    [InlineData("CORRECT", null, ServiceStatus.Ok)]
    public async Task Expert_review_validates_verdict(string? verdict, int? diseaseId, ServiceStatus expected)
    {
        var record = new DiagnosisRecord { DiseaseId = 7 };
        _diagnoses.Records.Add(record);

        var result = await CreateService().ReviewAsync(
            record.Id, Guid.NewGuid(), new ExpertReviewDto { ExpertNotes = "ok", ExpertVerdict = verdict, ExpertDiseaseId = diseaseId }, CancellationToken.None);

        Assert.Equal(expected, result.Status);
        Assert.Equal(expected == ServiceStatus.Ok ? 1 : 0, _unitOfWork.Saves);
    }

    [Theory]
    [InlineData("INCORRECT", null, "Bệnh  ghẻ\nsẹo ", " Bưởi", ServiceStatus.Ok)]
    [InlineData("INCORRECT", null, "Bệnh ghẻ", " ", ServiceStatus.Invalid)]
    [InlineData("INCORRECT", null, null, "Bưởi", ServiceStatus.Invalid)]
    [InlineData("INCORRECT", 8, "Bệnh ghẻ", "Bưởi", ServiceStatus.Invalid)]
    [InlineData("CORRECT", null, "Bệnh ghẻ", "Bưởi", ServiceStatus.Invalid)]
    [InlineData(null, null, "Bệnh ghẻ", "Bưởi", ServiceStatus.Invalid)]
    public async Task Expert_can_type_a_disease_outside_the_catalog(string? verdict, int? id, string? disease, string? plant, ServiceStatus expected)
    {
        var record = new DiagnosisRecord { DiseaseId = 7, RequiresExpert = true };
        _diagnoses.Records.Add(record);
        _threads.Thread = new ExpertThread { DiagnosisRecordId = record.Id };
        var dto = new ExpertReviewDto { ExpertNotes = "Cắt cành bệnh", ExpertVerdict = verdict, ExpertDiseaseId = id, ExpertOtherDisease = disease, ExpertOtherPlant = plant };

        var result = await CreateService().ReviewAsync(record.Id, Guid.NewGuid(), dto, CancellationToken.None);

        Assert.Equal(expected, result.Status);
        if (expected != ServiceStatus.Ok) { Assert.Null(record.ExpertOtherDisease); return; }
        Assert.Equal(("Bệnh ghẻ sẹo", "Bưởi"), (record.ExpertOtherDisease, record.ExpertOtherPlant));
        Assert.Contains("Bệnh ghẻ sẹo", Assert.Single(_threads.Appended).Body);

        // Sửa lại thành "Model đúng" thì bỏ bệnh tự nhập
        await CreateService().ReviewAsync(record.Id, Guid.NewGuid(), new ExpertReviewDto { ExpertNotes = "Xem lại", ExpertVerdict = "CORRECT" }, CancellationToken.None);
        Assert.Null(record.ExpertOtherDisease);
        Assert.Null(record.ExpertOtherPlant);
    }

    [Fact]
    public async Task Diagnosis_is_attached_to_the_farmers_plan_for_the_same_plant()
    {
        var userId = Guid.NewGuid();
        _diseases.Disease.PlantId = 3;
        var plan = new CarePlan { UserId = userId, Title = "Cà chua vườn sau", PlantId = 3 };
        _carePlans.Items.Add(plan);

        var result = await CreateService().DiagnoseAsync(Image(), null, userId, null, plan.Id, CancellationToken.None);

        Assert.Equal(plan.Id, Assert.Single(_diagnoses.Records).CarePlanId);
        Assert.Equal("Cà chua vườn sau", result.Value!.CarePlanTitle);
        Assert.Null(result.Value.CarePlanMismatch);
        Assert.Null(result.Value.CarePlanWarning);
    }

    [Fact]
    public async Task Diagnosis_of_another_plant_is_saved_but_not_attached()
    {
        var userId = Guid.NewGuid();
        _diseases.Disease.PlantId = 3;
        var plan = new CarePlan { UserId = userId, Title = "Khoai tây", PlantId = 4, Plant = new PlantCategory { Name = "Khoai tây" } };
        _carePlans.Items.Add(plan);

        var result = await CreateService().DiagnoseAsync(Image(), null, userId, null, plan.Id, CancellationToken.None);

        Assert.Null(Assert.Single(_diagnoses.Records).CarePlanId);
        Assert.Equal(plan.Id, result.Value!.CarePlanMismatch!.PlanId);
        Assert.Equal("Khoai tây", result.Value.CarePlanMismatch.PlanPlantName);
    }

    [Fact]
    public async Task Guest_with_plan_gets_a_login_warning()
    {
        var result = await CreateService().DiagnoseAsync(Image(), null, null, null, Guid.NewGuid(), CancellationToken.None);

        Assert.Equal("Vui lòng đăng nhập để gắn ca khám vào kế hoạch chăm vườn.", result.Value!.CarePlanWarning);
        Assert.Empty(_diagnoses.Records);
    }

    [Theory]
    [InlineData("Khỏi hẳn", ServiceStatus.Unprocessable)]
    [InlineData("Đã đỡ", ServiceStatus.Ok)]
    public async Task Recovery_update_accepts_only_known_statuses(string status, ServiceStatus expected)
    {
        var owner = Guid.NewGuid();
        var plan = new CarePlan { UserId = owner, Title = "Cà chua" };
        var record = new DiagnosisRecord { UserId = owner, Disease = _diseases.Disease, CarePlanId = plan.Id, CarePlan = plan };
        _diagnoses.Records.Add(record);

        var result = await CreateService().UpdateRecoveryAsync(
            record.Id, owner, new UpdateDiagnosisRecoveryRequestDto { RecoveryStatus = status }, CancellationToken.None);

        Assert.Equal(expected, result.Status);
        Assert.Equal(expected == ServiceStatus.Ok ? 1 : 0, _unitOfWork.Saves);
        if (expected == ServiceStatus.Ok) Assert.Equal(status, result.Value!.RecoveryStatus);
    }

    [Fact]
    public async Task Recovery_update_of_another_farmers_case_is_not_found()
    {
        var record = new DiagnosisRecord { UserId = Guid.NewGuid(), Disease = _diseases.Disease };
        _diagnoses.Records.Add(record);

        var result = await CreateService().UpdateRecoveryAsync(
            record.Id, Guid.NewGuid(), new UpdateDiagnosisRecoveryRequestDto { RecoveryStatus = "Đã đỡ" }, CancellationToken.None);

        Assert.Equal(ServiceStatus.NotFound, result.Status);
    }

    [Fact]
    public async Task Repeat_expert_request_changes_nothing()
    {
        var owner = Guid.NewGuid();
        var record = new DiagnosisRecord { UserId = owner, RequiresExpert = true, Notes = "lá vàng" };
        _diagnoses.Records.Add(record);

        var result = await CreateService().RequestExpertAsync(record.Id, owner, false, new RequestExpertDto(), CancellationToken.None);

        Assert.True(result.Value!.AlreadySent);
        Assert.Equal(0, _unitOfWork.Saves);
    }

    [Fact]
    public async Task Expert_review_of_a_sent_case_adds_conclusion_to_its_thread()
    {
        var record = new DiagnosisRecord { DiseaseId = 7, RequiresExpert = true };
        _diagnoses.Records.Add(record);
        _threads.Thread = new ExpertThread { DiagnosisRecordId = record.Id };

        var result = await CreateService().ReviewAsync(
            record.Id, Guid.NewGuid(), new ExpertReviewDto { ExpertNotes = "Phun đồng", ExpertVerdict = "CORRECT" }, CancellationToken.None);

        Assert.Equal(ServiceStatus.Ok, result.Status);
        var message = Assert.Single(_threads.Appended);
        Assert.Equal("Chuyên gia thử", message.SenderName);
        Assert.Contains("Phun đồng", message.Body);
        Assert.Equal(1, _unitOfWork.Saves);
    }

    private sealed class FakePlantCheck : IPlantCheckService
    {
        public string? Answer { get; set; }
        public int Calls { get; private set; }

        public Task<string?> IdentifyAsync(byte[] image, string mimeType, CancellationToken cancellationToken = default)
        {
            Calls++;
            return Task.FromResult(Answer);
        }
    }

    private sealed class FakeAi : IAiVisionService
    {
        public int Calls { get; private set; }
        public AiPredictionResponse Response { get; set; } = new()
        {
            Top1 = new() { ClassCode = LateBlight, Confidence = 0.95f },
            GradcamBase64 = Convert.ToBase64String(new byte[] { 1, 2, 3 })
        };

        public string? LastPlant { get; private set; }

        public Task<AiPredictionResponse> PredictAsync(Stream imageStream, string fileName, bool includeHeatmap = true, CancellationToken cancellationToken = default, string? plant = null)
        {
            Calls++;
            LastPlant = plant;
            return Task.FromResult(Response);
        }

        public Task<AiHealthResponse> GetHealthAsync(CancellationToken cancellationToken = default) => throw new NotSupportedException();
    }

    private sealed class FakeStorage : IMinioStorageService
    {
        public bool Fail { get; set; }
        public List<string> Uploaded { get; } = new();
        public List<string> Deleted { get; } = new();

        public Task EnsureBucketExistsAsync(string bucketName, CancellationToken cancellationToken = default) => Task.CompletedTask;

        public Task<string> UploadFileAsync(string bucketName, string objectName, Stream stream, string contentType, CancellationToken cancellationToken = default)
        {
            if (Fail) throw new IOException("kho ảnh tắt");
            Uploaded.Add(objectName);
            return Task.FromResult(GetPublicUrl(bucketName, objectName));
        }

        public Task DeleteFileAsync(string bucketName, string objectName, CancellationToken cancellationToken = default)
        {
            Deleted.Add(objectName);
            return Task.CompletedTask;
        }

        public string GetPublicUrl(string bucketName, string objectName) => $"http://kho/{bucketName}/{objectName}";
    }

    private sealed class FakeDiagnoses : IDiagnosisRepository
    {
        public List<DiagnosisRecord> Records { get; } = new();
        public void Add(DiagnosisRecord record) => Records.Add(record);
        public Task<List<FarmerDiagnosisRow>> GetFarmerHistoryAsync(Guid userId, int take, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<DiagnosisRecord?> FindByIdAsync(Guid id, CancellationToken cancellationToken) => Task.FromResult(Records.Find(r => r.Id == id));
        public Task<DiagnosisRecord?> GetDetailAsync(Guid id, CancellationToken cancellationToken) => FindByIdAsync(id, cancellationToken);
        public Task<int> CountByUserAsync(Guid userId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<DiagnosisRecord>> GetPageByUserAsync(Guid userId, int page, int pageSize, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<DiagnosisRecord?> FindWithDiseaseAndPlanAsync(Guid id, CancellationToken cancellationToken) => FindByIdAsync(id, cancellationToken);
        public Task<List<DiagnosisRecord>> GetByCarePlanAsync(Guid userId, Guid carePlanId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<Dictionary<Guid, ExpertThread>> GetThreadsWithConclusionsAsync(IReadOnlyCollection<Guid> diagnosisIds, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<EscalationItemDto>> GetEscalationsAsync(string? predictedClass, int? expertDiseaseId, string? verdict, Guid? id, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    private sealed class FakeDiseases : IDiseaseRepository
    {
        public Disease Disease { get; } = new() { Id = 7, ClassCode = LateBlight, CommonNameVi = "Mốc sương", Plant = new PlantCategory { Name = "Cà chua" } };
        public Task<Disease?> GetWithTreatmentAsync(string classCode, CancellationToken cancellationToken) => Task.FromResult<Disease?>(Disease);
        public Task<Dictionary<string, string>> GetNamesByClassCodesAsync(IReadOnlyCollection<string> classCodes, CancellationToken cancellationToken) => Task.FromResult(new Dictionary<string, string>());
        public Task<string?> GetNameByClassCodeAsync(string classCode, CancellationToken cancellationToken) => Task.FromResult<string?>(null);
        public Task<bool> ExistsAsync(int id, CancellationToken cancellationToken) => Task.FromResult(id is 7 or 8);
        public Task<List<Disease>> ListActiveAsync(CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<Disease?> GetActiveAsync(string classCode, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<string?> GetNameByIdAsync(int id, CancellationToken cancellationToken) => Task.FromResult<string?>(null);
    }

    /// <summary>Kế hoạch chăm vườn để gắn ca khám (TASK-73).</summary>
    private sealed class FakeCarePlans : ICarePlanRepository
    {
        public List<CarePlan> Items { get; } = new();
        private CarePlan? Get(Guid userId, Guid planId) => Items.Find(p => p.Id == planId && p.UserId == userId && !p.IsDeleted);
        public Task<CarePlan?> GetWithPlantAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => Task.FromResult(Get(userId, planId));
        public Task<CarePlan?> FindAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => Task.FromResult(Get(userId, planId));
        public void Add(CarePlan plan) => throw new NotSupportedException();
        public void AddStep(CarePlanStep step) => throw new NotSupportedException();
        public void SetExpectedVersion(CarePlan plan, uint rowVersion) => throw new NotSupportedException();
        public Task<List<CarePlan>> GetDetailsByUserAsync(Guid userId, string? status, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<CarePlan?> GetDetailAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<CarePlan?> GetWithStepsAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<CarePlan?> FindWithStepsAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<CarePlan?> FindIncludingDeletedAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<bool> IsOwnedByAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<int> CountByUserAsync(Guid userId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<string?> GetTitleAsync(Guid planId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<CarePlan>> GetActiveWithUpcomingSpraysAsync(Guid? userId, DateOnly from, DateOnly until, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<CarePlanStep>> GetActiveStepsByIdsAsync(Guid userId, IReadOnlyCollection<Guid> stepIds, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<CarePlanStep>> GetActiveScheduledStepsAsync(Guid userId, Guid? excludedPlanId, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    private sealed class FakeUsers : IUserRepository
    {
        public Task<string?> GetFullNameAsync(Guid userId, CancellationToken cancellationToken) => Task.FromResult<string?>("Chuyên gia thử");
        public Task<bool> ExistsActiveAsync(Guid userId, CancellationToken cancellationToken) => Task.FromResult(true);
    }

    /// <summary>Cuộc trao đổi với chuyên gia (TASK-71): ghi lại tin kết luận được thêm.</summary>
    private sealed class FakeThreads : IExpertThreadService
    {
        public ExpertThread? Thread { get; set; }
        public List<ExpertThreadMessage> Appended { get; } = new();
        public Task<ExpertThread?> ForDiagnosisAsync(Guid diagnosisId, CancellationToken ct) => Task.FromResult(Thread);
        public ExpertThreadMessage Append(ExpertThread thread, Guid senderId, string senderName, string senderRole, string kind, string body,
            string? imageUrl = null, string? clientId = null, long? replyToId = null)
        {
            var message = new ExpertThreadMessage { ThreadId = thread.Id, SenderUserId = senderId, SenderName = senderName, SenderRole = senderRole, Kind = kind, Body = body };
            Appended.Add(message);
            return message;
        }
    }

    private sealed class FakeSources : IKnowledgeSourceRepository
    {
        public Task<List<VerifiedSourceDto>> GetApprovedSourcesAsync(string classCode, int take, CancellationToken cancellationToken) => Task.FromResult(new List<VerifiedSourceDto>());

        public Task<List<KnowledgeSource>> GetActiveVerbatimAsync(CancellationToken cancellationToken) => Task.FromResult(new List<KnowledgeSource>());

        public void AddRange(IEnumerable<KnowledgeSource> sources) { }
    }

    private sealed class FakeUnitOfWork : IUnitOfWork
    {
        public bool Fail { get; set; }
        public int Saves { get; private set; }

        public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
        {
            if (Fail) throw new InvalidOperationException("CSDL lỗi");
            Saves++;
            return Task.FromResult(1);
        }

        public Task<IUnitOfWorkTransaction> BeginTransactionAsync(CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public void DiscardChanges() => throw new NotSupportedException();
    }

    private sealed class FakeVisionLog : IVisionInferenceLogWriter
    {
        public List<VisionInferenceLog> Entries { get; } = new();

        public Task WriteAsync(VisionInferenceLog log)
        {
            Entries.Add(log);
            return Task.CompletedTask;
        }
    }
}
