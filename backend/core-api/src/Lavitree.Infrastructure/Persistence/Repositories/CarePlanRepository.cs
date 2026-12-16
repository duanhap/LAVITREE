using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class CarePlanRepository : ICarePlanRepository
{
    private readonly LavitreeDbContext _dbContext;

    public CarePlanRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public void Add(CarePlan plan) => _dbContext.CarePlans.Add(plan);

    public void AddStep(CarePlanStep step) => _dbContext.CarePlanSteps.Add(step);

    public void SetExpectedVersion(CarePlan plan, uint rowVersion) =>
        _dbContext.Entry(plan).Property(p => p.RowVersion).OriginalValue = rowVersion;

    public Task<List<CarePlan>> GetDetailsByUserAsync(Guid userId, string? status, CancellationToken cancellationToken)
    {
        var query = Details().Where(p => p.UserId == userId);
        if (status != null)
        {
            query = query.Where(p => p.Status == status);
        }

        return query
            .OrderByDescending(p => p.UpdatedAt ?? p.CreatedAt)
            .ToListAsync(cancellationToken);
    }

    public Task<CarePlan?> GetDetailAsync(Guid userId, Guid planId, CancellationToken cancellationToken) =>
        Details().FirstOrDefaultAsync(p => p.Id == planId && p.UserId == userId, cancellationToken);

    public Task<CarePlan?> GetWithPlantAsync(Guid userId, Guid planId, CancellationToken cancellationToken) =>
        _dbContext.CarePlans
            .Include(p => p.Plant)
            .AsNoTracking()
            .FirstOrDefaultAsync(p => p.Id == planId && p.UserId == userId && !p.IsDeleted, cancellationToken);

    public Task<CarePlan?> GetWithStepsAsync(Guid userId, Guid planId, CancellationToken cancellationToken) =>
        WithActiveSteps()
            .AsNoTracking()
            .FirstOrDefaultAsync(p => p.Id == planId && p.UserId == userId, cancellationToken);

    public Task<CarePlan?> FindAsync(Guid userId, Guid planId, CancellationToken cancellationToken) =>
        _dbContext.CarePlans.FirstOrDefaultAsync(p => !p.IsDeleted && p.Id == planId && p.UserId == userId, cancellationToken);

    public Task<CarePlan?> FindWithStepsAsync(Guid userId, Guid planId, CancellationToken cancellationToken) =>
        WithActiveSteps().FirstOrDefaultAsync(p => p.Id == planId && p.UserId == userId, cancellationToken);

    public Task<CarePlan?> FindIncludingDeletedAsync(Guid userId, Guid planId, CancellationToken cancellationToken) =>
        _dbContext.CarePlans
            .Include(p => p.Steps)
            .FirstOrDefaultAsync(p => p.Id == planId && p.UserId == userId, cancellationToken);

    public Task<bool> IsOwnedByAsync(Guid userId, Guid planId, CancellationToken cancellationToken) =>
        _dbContext.CarePlans.AnyAsync(p => p.Id == planId && p.UserId == userId, cancellationToken);

    public Task<int> CountByUserAsync(Guid userId, CancellationToken cancellationToken) =>
        _dbContext.CarePlans.CountAsync(p => !p.IsDeleted && p.UserId == userId, cancellationToken);

    public Task<string?> GetTitleAsync(Guid planId, CancellationToken cancellationToken) =>
        _dbContext.CarePlans
            .Where(p => p.Id == planId)
            .Select(p => (string?)p.Title)
            .FirstOrDefaultAsync(cancellationToken);

    public Task<List<CarePlanStep>> GetActiveScheduledStepsAsync(
        Guid userId, Guid? excludedPlanId, CancellationToken cancellationToken)
    {
        var query = _dbContext.CarePlanSteps
            .AsNoTracking()
            .Where(s => !s.IsDeleted && s.ScheduledDate != null && s.Status != "SKIPPED"
                && !s.CarePlan.IsDeleted && s.CarePlan.UserId == userId && s.CarePlan.Status == "ACTIVE");
        if (excludedPlanId.HasValue)
        {
            query = query.Where(s => s.CarePlanId != excludedPlanId.Value);
        }

        return query.ToListAsync(cancellationToken);
    }

    public Task<List<CarePlan>> GetActiveWithUpcomingSpraysAsync(
        Guid? userId, DateOnly from, DateOnly until, CancellationToken cancellationToken) =>
        _dbContext.CarePlans
            .AsNoTracking()
            .Include(p => p.Steps.Where(s => !s.IsDeleted))
            .Where(p => !p.IsDeleted && p.Status == "ACTIVE"
                && (userId == null || p.UserId == userId)
                && p.Steps.Any(s => !s.IsDeleted && s.StepType == "SPRAY" && s.Status == "TODO" && s.ProductId != null
                    && s.ScheduledDate >= from && s.ScheduledDate <= until))
            .ToListAsync(cancellationToken);

    public Task<List<CarePlanStep>> GetActiveStepsByIdsAsync(
        Guid userId, IReadOnlyCollection<Guid> stepIds, CancellationToken cancellationToken) =>
        _dbContext.CarePlanSteps
            .AsNoTracking()
            .Include(s => s.CarePlan)
            .Where(s => stepIds.Contains(s.Id) && !s.IsDeleted && !s.CarePlan.IsDeleted && s.CarePlan.UserId == userId
                && s.CarePlan.Status == "ACTIVE")
            .ToListAsync(cancellationToken);

    private IQueryable<CarePlan> WithActiveSteps() =>
        _dbContext.CarePlans
            .Include(p => p.Steps.Where(s => !s.IsDeleted))
            .Where(p => !p.IsDeleted);

    private IQueryable<CarePlan> Details() =>
        _dbContext.CarePlans
            .AsNoTracking()
            .Include(p => p.Plant)
            .Include(p => p.Steps.Where(s => !s.IsDeleted))
                .ThenInclude(s => s.Product)
            .Where(p => !p.IsDeleted);
}
