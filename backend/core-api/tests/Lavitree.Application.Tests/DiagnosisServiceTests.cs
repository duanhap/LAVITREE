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
    private readonly FakeStorage _storage = new();
    private readonly FakeDiagnoses _diagnoses = new();
    private readonly FakeDiseases _diseases = new();
    private readonly FakeUnitOfWork _unitOfWork = new();
    private readonly FakeVisionLog _visionLog = new();

    private DiagnosisService CreateService() => new(
        _ai, _storage, _diagnoses, _diseases, new FakeSources(), _unitOfWork, _visionLog, NullLogger<DiagnosisService>.Instance);

    private static DiagnosisImage Image(string name = "leaf.bmp") =>
        new(name, 2, () => new MemoryStream(new byte[] { 0x42, 0x4D }));

    private Task<ServiceResult<DiagnoseResponseDto>> Diagnose(DiagnosisImage? image, Guid? userId, string? notes = null) =>
        CreateService().DiagnoseAsync(image, notes, userId, CancellationToken.None);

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

        var other = await CreateService().GetHistoryDetailAsync(record.Id, Guid.NewGuid(), isAdmin: false, CancellationToken.None);
        var admin = await CreateService().GetHistoryDetailAsync(record.Id, Guid.NewGuid(), isAdmin: true, CancellationToken.None);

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
            record.Id, new ExpertReviewDto { ExpertNotes = "ok", ExpertVerdict = verdict, ExpertDiseaseId = diseaseId }, CancellationToken.None);

        Assert.Equal(expected, result.Status);
        Assert.Equal(expected == ServiceStatus.Ok ? 1 : 0, _unitOfWork.Saves);
    }

    private sealed class FakeAi : IAiVisionService
    {
        public int Calls { get; private set; }
        public AiPredictionResponse Response { get; set; } = new()
        {
            Top1 = new() { ClassCode = LateBlight, Confidence = 0.95f },
            GradcamBase64 = Convert.ToBase64String(new byte[] { 1, 2, 3 })
        };

        public Task<AiPredictionResponse> PredictAsync(Stream imageStream, string fileName, bool includeHeatmap = true, CancellationToken cancellationToken = default)
        {
            Calls++;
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
        public Task<DiagnosisRecord?> FindByIdAsync(Guid id, CancellationToken cancellationToken) => Task.FromResult(Records.Find(r => r.Id == id));
        public Task<DiagnosisRecord?> GetDetailAsync(Guid id, CancellationToken cancellationToken) => FindByIdAsync(id, cancellationToken);
        public Task<int> CountByUserAsync(Guid userId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<DiagnosisRecord>> GetPageByUserAsync(Guid userId, int page, int pageSize, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<EscalationItemDto>> GetEscalationsAsync(string? predictedClass, int? expertDiseaseId, string? verdict, CancellationToken cancellationToken) => throw new NotSupportedException();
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
    }

    private sealed class FakeSources : IKnowledgeSourceRepository
    {
        public Task<List<VerifiedSourceDto>> GetApprovedSourcesAsync(string classCode, int take, CancellationToken cancellationToken) => Task.FromResult(new List<VerifiedSourceDto>());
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
