using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface ICarePlanProposalRepository
{
    void Add(CarePlanProposal proposal);

    /// <summary>Đề xuất được theo dõi để đổi trạng thái.</summary>
    Task<CarePlanProposal?> FindAsync(Guid userId, Guid proposalId, CancellationToken cancellationToken);

    Task<CarePlanProposal?> GetByIdempotencyKeyAsync(Guid userId, string idempotencyKey, CancellationToken cancellationToken);

    /// <summary>Đề xuất đang theo dõi trong phiên này (vừa thêm hoặc vừa đọc để sửa), null nếu chưa nạp.</summary>
    CarePlanProposal? FindTracked(Guid proposalId);

    /// <summary>Đề xuất PENDING có TraceId bắt đầu bằng <paramref name="tracePrefix"/>, được theo dõi để sửa. userId null = mọi người.</summary>
    Task<List<CarePlanProposal>> FindPendingByTracePrefixAsync(Guid? userId, string tracePrefix, CancellationToken cancellationToken);

    /// <summary>Đề xuất PENDING còn hạn có TraceId bắt đầu bằng <paramref name="tracePrefix"/>, chỉ đọc, cũ trước.</summary>
    Task<List<CarePlanProposal>> GetPendingByTracePrefixAsync(Guid userId, string tracePrefix, DateTime notExpiredAt, CancellationToken cancellationToken);

    /// <summary>Khóa chống trùng của các đề xuất đã xử lý xong (không còn PENDING) bắt đầu bằng <paramref name="keyPrefix"/>.</summary>
    Task<List<string>> GetResolvedIdempotencyKeysAsync(Guid userId, string keyPrefix, CancellationToken cancellationToken);

    Task<int> CountByTraceAsync(Guid userId, string traceId, CancellationToken cancellationToken);

    /// <param name="userId">Chủ của đề xuất.</param>
    /// <param name="status">null để lấy mọi trạng thái.</param>
    /// <param name="notExpiredAt">Nếu có, chỉ lấy đề xuất còn hạn tại thời điểm này.</param>
    /// <param name="take">Số đề xuất tối đa, mới nhất trước.</param>
    /// <param name="cancellationToken">Hủy khi người dùng ngắt kết nối.</param>
    Task<List<CarePlanProposal>> GetLatestAsync(
        Guid userId, string? status, DateTime? notExpiredAt, int take, CancellationToken cancellationToken);
}
