using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class ProductSuggestionRepository : IProductSuggestionRepository
{
    private readonly LavitreeDbContext _dbContext;

    public ProductSuggestionRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public async Task<List<(string ModelClass, string MentionText)>> GetDismissedMentionsAsync(
        IReadOnlyCollection<string> modelClasses, CancellationToken cancellationToken)
    {
        var rows = await _dbContext.ProductSuggestions
            .AsNoTracking()
            .Where(s => !s.IsDeleted && s.Status == "DISMISSED" && modelClasses.Contains(s.ModelClass))
            .Select(s => new { s.ModelClass, s.MentionText })
            .ToListAsync(cancellationToken);
        return rows.Select(r => (r.ModelClass, r.MentionText)).ToList();
    }

    public void Add(ProductSuggestion suggestion) => _dbContext.ProductSuggestions.Add(suggestion);
}
