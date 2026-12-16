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

    public CarePlanProposal? FindTracked(Guid proposalId) =>
        _dbContext.CarePlanProposals.Local.FirstOrDefault(p => p.Id == proposalId);

    public Task<List<CarePlanProposal>> FindPendingByTracePrefixAsync(Guid? userId, string tracePrefix, CancellationToken cancellationToken) =>
        _dbContext.CarePlanProposals
            .Where(p => !p.IsDeleted && p.Status == "PENDING" && p.TraceId.StartsWith(tracePrefix)
                && (userId == null || p.UserId == userId))
            .ToListAsync(cancellationToken);

    public Task<List<CarePlanProposal>> GetPendingByTracePrefixAsync(
        Guid userId, string tracePrefix, DateTime notExpiredAt, CancellationToken cancellationToken) =>
        _dbContext.CarePlanProposals.AsNoTracking()
            .Where(p => p.UserId == userId && !p.IsDeleted && p.Status == "PENDING" && p.ExpiresAt > notExpiredAt
                && p.TraceId.StartsWith(tracePrefix))
            .OrderBy(p => p.CreatedAt)
            .ToListAsync(cancellationToken);

    public Task<List<string>> GetResolvedIdempotencyKeysAsync(Guid userId, string keyPrefix, CancellationToken cancellationToken) =>
        _dbContext.CarePlanProposals.AsNoTracking()
            .Where(p => p.UserId == userId && !p.IsDeleted && p.Status != "PENDING"
                && p.IdempotencyKey != null && p.IdempotencyKey.StartsWith(keyPrefix))
            .Select(p => p.IdempotencyKey!)
            .ToListAsync(cancellationToken);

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
