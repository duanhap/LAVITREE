using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class DiagnosisRepository : IDiagnosisRepository
{
    private readonly LavitreeDbContext _dbContext;

    public DiagnosisRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public void Add(DiagnosisRecord record) => _dbContext.DiagnosisRecords.Add(record);

    public Task<DiagnosisRecord?> FindByIdAsync(Guid id, CancellationToken cancellationToken) =>
        _dbContext.DiagnosisRecords.FirstOrDefaultAsync(r => r.Id == id, cancellationToken);

    public Task<DiagnosisRecord?> FindWithDiseaseAndPlanAsync(Guid id, CancellationToken cancellationToken) =>
        _dbContext.DiagnosisRecords
            .Include(r => r.Disease)
            .Include(r => r.ExpertDisease)
            .Include(r => r.CarePlan)
            .FirstOrDefaultAsync(r => r.Id == id && !r.IsDeleted, cancellationToken);

    public Task<DiagnosisRecord?> GetDetailAsync(Guid id, CancellationToken cancellationToken) =>
        _dbContext.DiagnosisRecords
            .Include(r => r.ExpertDisease)
            .Include(r => r.CarePlan)
            .Include(r => r.Disease)
                .ThenInclude(d => d.Plant)
            .Include(r => r.Disease)
                .ThenInclude(d => d.HandbookArticle)
            .Include(r => r.Disease)
                .ThenInclude(d => d.DiseaseProducts.Where(dp => dp.Product != null && dp.Product.IsAllowed && !dp.Product.IsDeleted))
                    .ThenInclude(dp => dp.Product)
            .AsNoTracking()
            .FirstOrDefaultAsync(r => r.Id == id && !r.IsDeleted, cancellationToken);

    public Task<List<DiagnosisRecord>> GetByCarePlanAsync(Guid userId, Guid carePlanId, CancellationToken cancellationToken) =>
        _dbContext.DiagnosisRecords
            .AsNoTracking()
            .Where(r => r.CarePlanId == carePlanId && r.UserId == userId && !r.IsDeleted)
            .Include(r => r.Disease)
                .ThenInclude(d => d.Plant)
            .Include(r => r.ExpertDisease)
                .ThenInclude(d => d!.Plant)
            .OrderBy(r => r.CreatedAt)
            .ToListAsync(cancellationToken);

    public Task<Dictionary<Guid, ExpertThread>> GetThreadsWithConclusionsAsync(
        IReadOnlyCollection<Guid> diagnosisIds, CancellationToken cancellationToken) =>
        _dbContext.ExpertThreads
            .AsNoTracking()
            .Where(t => !t.IsDeleted && t.DiagnosisRecordId != null && diagnosisIds.Contains(t.DiagnosisRecordId.Value))
            .Include(t => t.Messages.Where(m => m.Kind == "CONCLUSION"))
            .ToDictionaryAsync(t => t.DiagnosisRecordId!.Value, cancellationToken);

    public Task<int> CountByUserAsync(Guid userId, CancellationToken cancellationToken) =>
        _dbContext.DiagnosisRecords.CountAsync(r => r.UserId == userId && !r.IsDeleted, cancellationToken);

    public Task<List<DiagnosisRecord>> GetPageByUserAsync(Guid userId, int page, int pageSize, CancellationToken cancellationToken) =>
        _dbContext.DiagnosisRecords
            .Where(r => r.UserId == userId && !r.IsDeleted)
            .Include(r => r.Disease)
                .ThenInclude(d => d.Plant)
            .Include(r => r.ExpertDisease)
                .ThenInclude(d => d!.Plant)
            .Include(r => r.CarePlan)
            .AsNoTracking()
            .OrderByDescending(r => r.CreatedAt)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(cancellationToken);

    public Task<List<EscalationItemDto>> GetEscalationsAsync(
        string? predictedClass, int? expertDiseaseId, string? verdict, Guid? id, CancellationToken cancellationToken)
    {
        // TASK-44: lọc theo cặp nhầm lẫn (model đoán → chuyên gia kết luận) từ tab Nhận diện ảnh.
        // Có bộ lọc thì xét mọi ca đã có kết luận, không chỉ ca nông dân yêu cầu chuyên gia.
        var hasFilter = !string.IsNullOrWhiteSpace(predictedClass) || expertDiseaseId.HasValue || !string.IsNullOrWhiteSpace(verdict);
        var query = _dbContext.DiagnosisRecords
            .Where(r => !r.IsDeleted)
            .Where(r => id != null ? r.Id == id : hasFilter ? r.ExpertVerdict != null : r.RequiresExpert && (r.User == null || r.User.Role != UserRoles.Admin));
        if (!string.IsNullOrWhiteSpace(predictedClass))
        {
            var classCode = predictedClass.Trim();
            query = query.Where(r => r.Disease.ClassCode == classCode);
        }
        if (expertDiseaseId.HasValue)
        {
            query = query.Where(r => r.ExpertDiseaseId == expertDiseaseId);
        }
        if (!string.IsNullOrWhiteSpace(verdict))
        {
            var normalizedVerdict = verdict.Trim().ToUpperInvariant();
            query = query.Where(r => r.ExpertVerdict == normalizedVerdict);
        }

        return query
            .OrderByDescending(r => r.CreatedAt)
            .Select(r => new EscalationItemDto
            {
                Id = r.Id,
                UserId = r.UserId,
                UserName = r.User != null ? r.User.FullName : "Khách vãng lai",
                UserPhone = r.User != null ? r.User.Phone : null,
                DiseaseName = r.Disease.CommonNameVi,
                PlantName = r.Disease.Plant.Name,
                ClassCode = r.Disease.ClassCode,
                Confidence = r.Confidence,
                IsUncertain = r.IsUncertain,
                Top3Json = r.Top3Json,
                OriginalImageUrl = r.OriginalImageUrl,
                GradCamImageUrl = r.GradCamImageUrl,
                Notes = r.Notes,
                FarmerNotes = r.Notes,
                ExpertNotes = r.ExpertNotes,
                ExpertReviewedAt = r.ExpertReviewedAt,
                ExpertVerdict = r.ExpertVerdict,
                ExpertDiseaseId = r.ExpertDiseaseId,
                ExpertDiseaseName = r.ExpertDisease != null ? r.ExpertDisease.CommonNameVi : r.ExpertOtherDisease,
                ExpertClassCode = r.ExpertDisease != null ? r.ExpertDisease.ClassCode : null,
                ExpertOtherDisease = r.ExpertOtherDisease,
                ExpertOtherPlant = r.ExpertOtherPlant,
                CreatedAt = r.CreatedAt
            })
            .ToListAsync(cancellationToken);
    }

    public Task<List<FarmerDiagnosisRow>> GetFarmerHistoryAsync(Guid userId, int take, CancellationToken cancellationToken) =>
        _dbContext.DiagnosisRecords
            .AsNoTracking()
            .Include(r => r.Disease)
                .ThenInclude(d => d.Plant)
            .Include(r => r.CarePlan)
            .Where(r => !r.IsDeleted && r.UserId == userId)
            .OrderByDescending(r => r.CreatedAt)
            .Take(take)
            .Select(r => new FarmerDiagnosisRow(
                r.Id,
                r.CreatedAt,
                // Chuyên gia đã sửa bệnh thì Lavi tư vấn theo bệnh đó
                (r.ExpertVerdict == ExpertVerdicts.Incorrect && r.ExpertOtherDisease != null) ? string.Empty
                    : (r.ExpertVerdict == ExpertVerdicts.Incorrect && r.ExpertDisease != null && r.ExpertDiseaseId != r.DiseaseId) ? r.ExpertDisease!.ClassCode : r.Disease.ClassCode,
                (r.ExpertVerdict == ExpertVerdicts.Incorrect && r.ExpertOtherDisease != null) ? r.ExpertOtherDisease!
                    : (r.ExpertVerdict == ExpertVerdicts.Incorrect && r.ExpertDisease != null && r.ExpertDiseaseId != r.DiseaseId) ? r.ExpertDisease!.CommonNameVi : r.Disease.CommonNameVi,
                (r.ExpertVerdict == ExpertVerdicts.Incorrect && r.ExpertOtherDisease != null) ? r.ExpertOtherPlant ?? string.Empty
                    : (r.ExpertVerdict == ExpertVerdicts.Incorrect && r.ExpertDisease != null && r.ExpertDiseaseId != r.DiseaseId) ? r.ExpertDisease!.Plant.Name : r.Disease.Plant.Name,
                Math.Round(r.Confidence, 4),
                r.IsUncertain && r.ExpertVerdict != ExpertVerdicts.Correct
                    && !(r.ExpertVerdict == ExpertVerdicts.Incorrect && r.ExpertOtherDisease != null)
                    && !(r.ExpertVerdict == ExpertVerdicts.Incorrect && r.ExpertDisease != null && r.ExpertDiseaseId != r.DiseaseId),
                r.CarePlanId.HasValue && (r.CarePlan == null || !r.CarePlan.IsDeleted),
                r.RecoveryStatus,
                r.Notes,
                r.RequiresExpert,
                r.ExpertVerdict == ExpertVerdicts.Correct
                    || (r.ExpertVerdict == ExpertVerdicts.Incorrect && r.ExpertOtherDisease != null)
                    || (r.ExpertVerdict == ExpertVerdicts.Incorrect && r.ExpertDisease != null && r.ExpertDiseaseId != r.DiseaseId),
                r.Disease.CommonNameVi,
                r.ExpertNotes))
            .ToListAsync(cancellationToken);
}
