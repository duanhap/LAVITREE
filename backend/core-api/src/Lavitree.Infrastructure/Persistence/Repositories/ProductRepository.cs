using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class ProductRepository : IProductRepository
{
    private readonly LavitreeDbContext _dbContext;

    public ProductRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public Task<Product?> GetActiveAsync(int id, CancellationToken cancellationToken) =>
        _dbContext.Products.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id && !p.IsDeleted, cancellationToken);

    public Task<List<Product>> ListActiveAsync(CancellationToken cancellationToken) =>
        _dbContext.Products.AsNoTracking().Where(p => !p.IsDeleted).ToListAsync(cancellationToken);

    public Task<List<Product>> GetActiveByIdsAsync(IReadOnlyCollection<int> ids, CancellationToken cancellationToken) =>
        _dbContext.Products.AsNoTracking().Where(p => ids.Contains(p.Id) && !p.IsDeleted).ToListAsync(cancellationToken);

    public Task<List<Product>> GetByIdsIncludingDeletedAsync(IReadOnlyCollection<int> ids, CancellationToken cancellationToken) =>
        _dbContext.Products.AsNoTracking().Where(p => ids.Contains(p.Id)).ToListAsync(cancellationToken);

    public Task<List<ProductUsageRule>> GetVerifiedUsageRulesAsync(
        IReadOnlyCollection<int> productIds, CancellationToken cancellationToken) =>
        _dbContext.ProductUsageRules
            .AsNoTracking()
            .Where(r => productIds.Contains(r.ProductId) && !r.IsDeleted && r.IsVerified)
            .ToListAsync(cancellationToken);

    // Một câu UPDATE có điều kiện để hai đơn đặt cùng lúc không thể bán âm kho
    public async Task<bool> TryDecreaseStockAsync(int id, int quantity, CancellationToken cancellationToken) =>
        await _dbContext.Products
            .Where(p => p.Id == id && p.IsAllowed && p.Availability != "NOT_SOLD" && !p.IsDeleted && p.StockQuantity >= quantity)
            .ExecuteUpdateAsync(s => s
                .SetProperty(p => p.StockQuantity, p => p.StockQuantity - quantity)
                .SetProperty(p => p.UpdatedAt, DateTime.UtcNow), cancellationToken) > 0;

    public Task IncreaseStockAsync(int id, int quantity, CancellationToken cancellationToken) =>
        _dbContext.Products
            .Where(p => p.Id == id)
            .ExecuteUpdateAsync(s => s
                .SetProperty(p => p.StockQuantity, p => p.StockQuantity + quantity)
                .SetProperty(p => p.UpdatedAt, DateTime.UtcNow), cancellationToken);
}
