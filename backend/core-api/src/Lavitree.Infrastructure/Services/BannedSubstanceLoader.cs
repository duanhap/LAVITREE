using Lavitree.Application.Services;
using Lavitree.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Services;

/// <summary>Nạp danh mục hoạt chất cấm từ CSDL vào BannedSubstanceRegistry.</summary>
public static class BannedSubstanceLoader
{
    public static async Task ReloadAsync(LavitreeDbContext db, CancellationToken ct = default)
    {
        var substances = await db.BannedSubstances
            .AsNoTracking()
            .Where(s => !s.IsDeleted)
            .Include(s => s.Decisions)
            .ToListAsync(ct);
        BannedSubstanceRegistry.Load(substances);
    }
}
