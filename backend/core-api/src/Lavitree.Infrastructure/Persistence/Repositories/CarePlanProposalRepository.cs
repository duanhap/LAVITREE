using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class CarePlanProposalRepository : ICarePlanProposalRepository
{
    private readonly LavitreeDbContext _dbContext;

    public CarePlanProposalRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public void Add(CarePlanProposal proposal) => _dbContext.CarePlanProposals.Add(proposal);

    public Task<CarePlanProposal?> FindAsync(Guid userId, Guid proposalId, CancellationToken cancellationToken) =>
        _dbContext.CarePlanProposals.FirstOrDefaultAsync(
            p => !p.IsDeleted && p.Id == proposalId && p.UserId == userId, cancellationToken);

    public Task<CarePlanProposal?> GetByIdempotencyKeyAsync(Guid userId, string idempotencyKey, CancellationToken cancellationToken) =>
        _dbContext.CarePlanProposals
            .AsNoTracking()
            .FirstOrDefaultAsync(p => p.UserId == userId && p.IdempotencyKey == idempotencyKey && !p.IsDeleted, cancellationToken);

    public Task<int> CountByTraceAsync(Guid userId, string traceId, CancellationToken cancellationToken) =>
        _dbContext.CarePlanProposals.CountAsync(
            p => p.UserId == userId && p.TraceId == traceId && !p.IsDeleted, cancellationToken);

    public Task<List<CarePlanProposal>> GetLatestAsync(
        Guid userId, string? status, DateTime? notExpiredAt, int take, CancellationToken cancellationToken)
    {
        var query = _dbContext.CarePlanProposals
            .AsNoTracking()
            .Where(p => !p.IsDeleted && p.UserId == userId);
        if (status != null)
        {
            query = query.Where(p => p.Status == status);
        }
        if (notExpiredAt.HasValue)
        {
            query = query.Where(p => p.ExpiresAt > notExpiredAt.Value);
        }

        return query
            .OrderByDescending(p => p.CreatedAt)
            .Take(take)
            .ToListAsync(cancellationToken);
    }
}
