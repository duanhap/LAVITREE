using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces.Repositories;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class PlantRepository : IPlantRepository
{
    private readonly LavitreeDbContext _dbContext;

    public PlantRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public Task<List<PlantOptionDto>> GetOptionsAsync(CancellationToken cancellationToken) =>
        _dbContext.PlantCategories
            .Where(p => !p.IsDeleted)
            .OrderBy(p => p.Name)
            .Select(p => new PlantOptionDto { Id = p.Id, Name = p.Name })
            .ToListAsync(cancellationToken);

    public Task<bool> ExistsAsync(int id, CancellationToken cancellationToken) =>
        _dbContext.PlantCategories.AnyAsync(p => p.Id == id && !p.IsDeleted, cancellationToken);
}
