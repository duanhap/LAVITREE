using Lavitree.Application.DTOs;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface IDiagnosisRepository
{
    void Add(DiagnosisRecord record);

    /// <summary>Hồ sơ được theo dõi để sửa rồi lưu qua IUnitOfWork.</summary>
    Task<DiagnosisRecord?> FindByIdAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Hồ sơ chỉ đọc kèm bệnh, cây, phác đồ và vật tư được phép.</summary>
    Task<DiagnosisRecord?> GetDetailAsync(Guid id, CancellationToken cancellationToken);

    Task<int> CountByUserAsync(Guid userId, CancellationToken cancellationToken);

    Task<List<DiagnosisRecord>> GetPageByUserAsync(Guid userId, int page, int pageSize, CancellationToken cancellationToken);

    Task<List<EscalationItemDto>> GetEscalationsAsync(
        string? predictedClass, int? expertDiseaseId, string? verdict, CancellationToken cancellationToken);
}
