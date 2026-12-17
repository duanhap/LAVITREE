using Lavitree.Application.Interfaces.Repositories;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class UserRepository : IUserRepository
{
    private readonly LavitreeDbContext _dbContext;

    public UserRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public Task<string?> GetFullNameAsync(Guid userId, CancellationToken cancellationToken) =>
        _dbContext.Users
            .Where(u => u.Id == userId)
            .Select(u => (string?)u.FullName)
            .FirstOrDefaultAsync(cancellationToken);

    public Task<bool> ExistsActiveAsync(Guid userId, CancellationToken cancellationToken) =>
        _dbContext.Users.AsNoTracking().AnyAsync(u => u.Id == userId && !u.IsDeleted, cancellationToken);
}
