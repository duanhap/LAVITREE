using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class DiseaseRepository : IDiseaseRepository
{
    private readonly LavitreeDbContext _dbContext;

    public DiseaseRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public Task<Disease?> GetWithTreatmentAsync(string classCode, CancellationToken cancellationToken) =>
        _dbContext.Diseases
            .Include(d => d.Plant)
            .Include(d => d.TreatmentPlans.OrderBy(tp => tp.StepOrder))
            .Include(d => d.DiseaseProducts)
                .ThenInclude(dp => dp.Product)
            .FirstOrDefaultAsync(d => d.ClassCode == classCode, cancellationToken);

    public Task<Dictionary<string, string>> GetNamesByClassCodesAsync(
        IReadOnlyCollection<string> classCodes, CancellationToken cancellationToken) =>
        _dbContext.Diseases
            .Where(d => classCodes.Contains(d.ClassCode))
            .ToDictionaryAsync(d => d.ClassCode, d => d.CommonNameVi, cancellationToken);

    public Task<string?> GetNameByClassCodeAsync(string classCode, CancellationToken cancellationToken) =>
        _dbContext.Diseases
            .AsNoTracking()
            .Where(d => d.ClassCode == classCode)
            .Select(d => (string?)d.CommonNameVi)
            .FirstOrDefaultAsync(cancellationToken);

    public Task<Disease?> GetActiveAsync(string classCode, CancellationToken cancellationToken) =>
        _dbContext.Diseases
            .AsNoTracking()
            .FirstOrDefaultAsync(d => d.ClassCode == classCode && !d.IsDeleted, cancellationToken);

    public Task<List<Disease>> ListActiveAsync(CancellationToken cancellationToken) =>
        _dbContext.Diseases
            .AsNoTracking()
            .Where(d => !d.IsDeleted)
            .OrderBy(d => d.ClassCode)
            .ToListAsync(cancellationToken);

    public Task<bool> ExistsAsync(int id, CancellationToken cancellationToken) =>
        _dbContext.Diseases.AnyAsync(d => d.Id == id, cancellationToken);

    public Task<string?> GetNameByIdAsync(int id, CancellationToken cancellationToken) =>
        _dbContext.Diseases
            .Where(d => d.Id == id)
            .Select(d => (string?)d.CommonNameVi)
            .FirstOrDefaultAsync(cancellationToken);
}
