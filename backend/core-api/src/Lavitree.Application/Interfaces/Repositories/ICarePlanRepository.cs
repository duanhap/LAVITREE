using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface ICarePlanRepository
{
    void Add(CarePlan plan);

    void AddStep(CarePlanStep step);

    /// <summary>Gắn phiên bản client đã đọc: nếu kế hoạch đã đổi, lần lưu kế tiếp báo xung đột.</summary>
    void SetExpectedVersion(CarePlan plan, uint rowVersion);

    /// <summary>Kế hoạch chỉ đọc kèm cây, bước và vật tư; mới cập nhật xếp trước.</summary>
    Task<List<CarePlan>> GetDetailsByUserAsync(Guid userId, string? status, CancellationToken cancellationToken);

    Task<CarePlan?> GetDetailAsync(Guid userId, Guid planId, CancellationToken cancellationToken);

    /// <summary>Kế hoạch chưa xóa, chỉ đọc, kèm cây trồng; không nạp bước (gắn ca khám vào kế hoạch, TASK-73).</summary>
    Task<CarePlan?> GetWithPlantAsync(Guid userId, Guid planId, CancellationToken cancellationToken);

    /// <summary>Kế hoạch chỉ đọc kèm các bước chưa xóa.</summary>
    Task<CarePlan?> GetWithStepsAsync(Guid userId, Guid planId, CancellationToken cancellationToken);

    /// <summary>Kế hoạch được theo dõi để sửa, không nạp bước.</summary>
    Task<CarePlan?> FindAsync(Guid userId, Guid planId, CancellationToken cancellationToken);

    /// <summary>Kế hoạch được theo dõi để sửa, kèm các bước chưa xóa.</summary>
    Task<CarePlan?> FindWithStepsAsync(Guid userId, Guid planId, CancellationToken cancellationToken);

    /// <summary>Kế hoạch được theo dõi để hoàn tác, tính cả kế hoạch và bước đã xóa mềm.</summary>
    Task<CarePlan?> FindIncludingDeletedAsync(Guid userId, Guid planId, CancellationToken cancellationToken);

    /// <summary>Kế hoạch thuộc về người dùng, tính cả kế hoạch đã xóa mềm.</summary>
    Task<bool> IsOwnedByAsync(Guid userId, Guid planId, CancellationToken cancellationToken);

    Task<int> CountByUserAsync(Guid userId, CancellationToken cancellationToken);

    Task<string?> GetTitleAsync(Guid planId, CancellationToken cancellationToken);

    /// <summary>
    /// TASK-69: kế hoạch ACTIVE (chỉ đọc, kèm bước chưa xóa) có bước phun TODO gắn thuốc trong [from, until].
    /// userId null = mọi người dùng.
    /// </summary>
    Task<List<CarePlan>> GetActiveWithUpcomingSpraysAsync(Guid? userId, DateOnly from, DateOnly until, CancellationToken cancellationToken);

    /// <summary>Bước chưa xóa của kế hoạch ACTIVE của người dùng, chỉ đọc, kèm kế hoạch.</summary>
    Task<List<CarePlanStep>> GetActiveStepsByIdsAsync(Guid userId, IReadOnlyCollection<Guid> stepIds, CancellationToken cancellationToken);

    /// <summary>Bước đã có ngày, chưa bỏ qua, của mọi kế hoạch đang hoạt động.</summary>
    Task<List<CarePlanStep>> GetActiveScheduledStepsAsync(
        Guid userId, Guid? excludedPlanId, CancellationToken cancellationToken);
}
