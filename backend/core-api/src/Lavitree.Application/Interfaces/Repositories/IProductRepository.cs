using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface IProductRepository
{
    /// <summary>Sản phẩm chỉ đọc, chưa bị xóa.</summary>
    Task<Product?> GetActiveAsync(int id, CancellationToken cancellationToken);

    Task<List<Product>> GetActiveByIdsAsync(IReadOnlyCollection<int> ids, CancellationToken cancellationToken);

    /// <summary>Tính cả sản phẩm đã xóa mềm, để cảnh báo trên các bước đã gắn từ trước.</summary>
    Task<List<Product>> GetByIdsIncludingDeletedAsync(IReadOnlyCollection<int> ids, CancellationToken cancellationToken);

    /// <summary>Phiếu liều dùng đã được duyệt của các sản phẩm.</summary>
    Task<List<ProductUsageRule>> GetVerifiedUsageRulesAsync(IReadOnlyCollection<int> productIds, CancellationToken cancellationToken);
}
