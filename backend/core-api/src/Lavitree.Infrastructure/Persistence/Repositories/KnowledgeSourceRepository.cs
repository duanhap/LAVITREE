using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class KnowledgeSourceRepository : IKnowledgeSourceRepository
{
    private readonly LavitreeDbContext _dbContext;

    public KnowledgeSourceRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public Task<List<VerifiedSourceDto>> GetApprovedSourcesAsync(string classCode, int take, CancellationToken cancellationToken) =>
        _dbContext.KnowledgeSources
            .AsNoTracking()
            .ExceptHandbook()
            .Where(s => !s.IsDeleted && s.ModelClass == classCode && s.IsManualApproved)
            .OrderByDescending(s => s.CreatedAt)
            .Take(take)
            .Select(s => new VerifiedSourceDto
            {
                Organization = s.Organization,
                Title = s.SourceTitle,
                Url = s.SourceUrl
            })
            .ToListAsync(cancellationToken);

    public Task<List<KnowledgeSource>> GetActiveVerbatimAsync(CancellationToken cancellationToken) =>
        _dbContext.KnowledgeSources
            .Where(s => !s.IsDeleted && s.IsVerbatim)
            .ToListAsync(cancellationToken);

    public void AddRange(IEnumerable<KnowledgeSource> sources) => _dbContext.KnowledgeSources.AddRange(sources);
}
