using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface IProductRepository
{
    /// <summary>Sản phẩm chỉ đọc, chưa bị xóa.</summary>
    Task<Product?> GetActiveAsync(int id, CancellationToken cancellationToken);

    /// <summary>Mọi sản phẩm chưa xóa, chỉ đọc.</summary>
    Task<List<Product>> ListActiveAsync(CancellationToken cancellationToken);

    Task<List<Product>> GetActiveByIdsAsync(IReadOnlyCollection<int> ids, CancellationToken cancellationToken);

    /// <summary>Tính cả sản phẩm đã xóa mềm, để cảnh báo trên các bước đã gắn từ trước.</summary>
    Task<List<Product>> GetByIdsIncludingDeletedAsync(IReadOnlyCollection<int> ids, CancellationToken cancellationToken);

    /// <summary>Phiếu liều dùng đã được duyệt của các sản phẩm.</summary>
    Task<List<ProductUsageRule>> GetVerifiedUsageRulesAsync(IReadOnlyCollection<int> productIds, CancellationToken cancellationToken);

    /// <summary>Trừ tồn kho ngay trên CSDL bằng một câu lệnh có điều kiện; false nếu không đủ hàng hoặc không còn bán.</summary>
    Task<bool> TryDecreaseStockAsync(int id, int quantity, CancellationToken cancellationToken);

    /// <summary>Cộng trả tồn kho ngay trên CSDL.</summary>
    Task IncreaseStockAsync(int id, int quantity, CancellationToken cancellationToken);
}
