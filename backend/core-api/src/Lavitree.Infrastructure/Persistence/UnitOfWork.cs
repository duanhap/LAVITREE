using Lavitree.Application.Interfaces;

namespace Lavitree.Infrastructure.Persistence;

public sealed class UnitOfWork : IUnitOfWork
{
    private readonly LavitreeDbContext _dbContext;

    public UnitOfWork(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default) =>
        _dbContext.SaveChangesAsync(cancellationToken);
}
