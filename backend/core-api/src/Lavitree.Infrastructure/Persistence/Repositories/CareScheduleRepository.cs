using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class CareScheduleRepository : ICareScheduleRepository
{
    private readonly LavitreeDbContext _dbContext;

    public CareScheduleRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public Task<CareSchedulePreference?> GetPreferenceAsync(Guid userId, CancellationToken cancellationToken) =>
        _dbContext.CareSchedulePreferences.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == userId, cancellationToken);

    public Task<CareSchedulePreference?> FindPreferenceAsync(Guid userId, CancellationToken cancellationToken) =>
        _dbContext.CareSchedulePreferences.FirstOrDefaultAsync(p => p.UserId == userId, cancellationToken);

    public void AddPreference(CareSchedulePreference preference) => _dbContext.CareSchedulePreferences.Add(preference);

    public Task<List<CareScheduleBusyDate>> GetBusyDatesAsync(Guid userId, DateOnly from, CancellationToken cancellationToken) =>
        _dbContext.CareScheduleBusyDates
            .AsNoTracking()
            .Where(d => d.UserId == userId && d.Date >= from)
            .OrderBy(d => d.Date)
            .ToListAsync(cancellationToken);

    public async Task ReplaceBusyDatesAsync(
        Guid userId, IReadOnlyCollection<CareScheduleBusyDate> busyDates, CancellationToken cancellationToken)
    {
        var old = await _dbContext.CareScheduleBusyDates.Where(d => d.UserId == userId).ToListAsync(cancellationToken);
        _dbContext.CareScheduleBusyDates.RemoveRange(old);
        _dbContext.CareScheduleBusyDates.AddRange(busyDates);
    }
}
