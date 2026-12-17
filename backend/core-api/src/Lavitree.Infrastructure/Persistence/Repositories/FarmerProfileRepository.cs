using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class FarmerProfileRepository : IFarmerProfileRepository
{
    private readonly LavitreeDbContext _dbContext;

    public FarmerProfileRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public Task<FarmerProfile?> FindActiveAsync(Guid userId, bool tracked, CancellationToken cancellationToken)
    {
        var query = tracked ? _dbContext.FarmerProfiles : _dbContext.FarmerProfiles.AsNoTracking();
        return query.FirstOrDefaultAsync(p => !p.IsDeleted && p.UserId == userId, cancellationToken);
    }

    public void Add(FarmerProfile profile) => _dbContext.FarmerProfiles.Add(profile);
}
