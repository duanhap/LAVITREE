using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class CarePlanRevisionRepository : ICarePlanRevisionRepository
{
    private readonly LavitreeDbContext _dbContext;

    public CarePlanRevisionRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public void Add(CarePlanRevision revision) => _dbContext.CarePlanRevisions.Add(revision);

    public Task<CarePlanRevision?> FindAsync(Guid userId, Guid planId, Guid revisionId, CancellationToken cancellationToken) =>
        _dbContext.CarePlanRevisions.FirstOrDefaultAsync(
            r => r.Id == revisionId && r.CarePlanId == planId && r.UserId == userId && !r.IsDeleted, cancellationToken);

    public Task<List<CarePlanRevision>> GetLatestAsync(Guid userId, Guid planId, int take, CancellationToken cancellationToken) =>
        _dbContext.CarePlanRevisions
            .AsNoTracking()
            .Where(r => r.CarePlanId == planId && r.UserId == userId && !r.IsDeleted)
            .OrderByDescending(r => r.CreatedAt)
            .Take(take)
            .ToListAsync(cancellationToken);

    public Task<List<CarePlanRevision>> GetByIdempotencyKeyAsync(
        Guid userId, Guid planId, string idempotencyKey, CancellationToken cancellationToken) =>
        _dbContext.CarePlanRevisions
            .AsNoTracking()
            .Where(r => r.UserId == userId
                && r.CarePlanId == planId
                && r.IdempotencyKey != null
                && (r.IdempotencyKey == idempotencyKey || r.IdempotencyKey.StartsWith(idempotencyKey + ":")))
            .OrderBy(r => r.CreatedAt)
            .ToListAsync(cancellationToken);

    public Task<int> CountAgentEditsAsync(Guid userId, string traceId, CancellationToken cancellationToken) =>
        _dbContext.CarePlanRevisions.CountAsync(
            r => r.UserId == userId && r.TraceId == traceId && r.ActorType == "LAVI" && r.ProposalId == null, cancellationToken);

    public Task<bool> HasNewerActiveAsync(CarePlanRevision revision, CancellationToken cancellationToken) =>
        _dbContext.CarePlanRevisions.AnyAsync(r => r.CarePlanId == revision.CarePlanId
            && r.UserId == revision.UserId
            && !r.IsDeleted
            && r.Id != revision.Id
            && r.CreatedAt > revision.CreatedAt
            && r.UndoneByRevisionId == null
            && r.Action != "UNDO", cancellationToken);
}
