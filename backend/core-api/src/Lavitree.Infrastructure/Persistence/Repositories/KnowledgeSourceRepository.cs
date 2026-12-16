using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces.Repositories;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class KnowledgeSourceRepository : IKnowledgeSourceRepository
{
    private readonly LavitreeDbContext _dbContext;

    public KnowledgeSourceRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public Task<List<VerifiedSourceDto>> GetApprovedSourcesAsync(string classCode, int take, CancellationToken cancellationToken) =>
        _dbContext.KnowledgeSources
            .AsNoTracking()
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
}
