using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface ICarePlanRevisionRepository
{
    void Add(CarePlanRevision revision);

    Task<CarePlanRevision?> FindAsync(Guid userId, Guid planId, Guid revisionId, CancellationToken cancellationToken);

    /// <summary>Các bản ghi chỉ đọc, mới nhất trước.</summary>
    Task<List<CarePlanRevision>> GetLatestAsync(Guid userId, Guid planId, int take, CancellationToken cancellationToken);

    /// <summary>Các bản ghi đã tạo từ cùng một lệnh của tác tử, dùng để chống ghi trùng khi gọi lại.</summary>
    Task<List<CarePlanRevision>> GetByIdempotencyKeyAsync(
        Guid userId, Guid planId, string idempotencyKey, CancellationToken cancellationToken);

    /// <summary>Số lệnh tác tử đã ghi thẳng (không qua đề xuất) trong một lượt trò chuyện.</summary>
    Task<int> CountAgentEditsAsync(Guid userId, string traceId, CancellationToken cancellationToken);

    /// <summary>Có thay đổi khác, chưa hoàn tác, được tạo sau bản ghi này.</summary>
    Task<bool> HasNewerActiveAsync(CarePlanRevision revision, CancellationToken cancellationToken);
}
