using Lavitree.Application.DTOs;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface IDiagnosisRepository
{
    void Add(DiagnosisRecord record);

    /// <summary>Hồ sơ được theo dõi để sửa rồi lưu qua IUnitOfWork.</summary>
    Task<DiagnosisRecord?> FindByIdAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Hồ sơ chưa xóa, được theo dõi để sửa, kèm bệnh và kế hoạch đã gắn (TASK-73).</summary>
    Task<DiagnosisRecord?> FindWithDiseaseAndPlanAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Hồ sơ chỉ đọc kèm bệnh, cây, phác đồ và vật tư được phép.</summary>
    Task<DiagnosisRecord?> GetDetailAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>TASK-73: ca khám chưa xóa của người dùng đã gắn vào kế hoạch, chỉ đọc, kèm bệnh, cây và bệnh chuyên gia chọn; cũ trước.</summary>
    Task<List<DiagnosisRecord>> GetByCarePlanAsync(Guid userId, Guid carePlanId, CancellationToken cancellationToken);

    /// <summary>TASK-71: cuộc trao đổi (chỉ đọc, kèm tin kết luận) của các ca khám, theo mã ca.</summary>
    Task<Dictionary<Guid, ExpertThread>> GetThreadsWithConclusionsAsync(
        IReadOnlyCollection<Guid> diagnosisIds, CancellationToken cancellationToken);

    Task<int> CountByUserAsync(Guid userId, CancellationToken cancellationToken);

    Task<List<DiagnosisRecord>> GetPageByUserAsync(Guid userId, int page, int pageSize, CancellationToken cancellationToken);

    Task<List<EscalationItemDto>> GetEscalationsAsync(
        string? predictedClass, int? expertDiseaseId, string? verdict, Guid? id, CancellationToken cancellationToken);

    /// <summary>Các lần chẩn đoán gần nhất của một nông dân cho agent-service; chỉ đọc.</summary>
    Task<List<FarmerDiagnosisRow>> GetFarmerHistoryAsync(Guid userId, int take, CancellationToken cancellationToken);
}
