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
}
