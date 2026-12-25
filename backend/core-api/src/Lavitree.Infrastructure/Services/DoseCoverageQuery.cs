using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.Services;
using Lavitree.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Services;

/// <summary>
/// Tình trạng liều của mọi sản phẩm. Trang Quản lý liều và số trên menu dùng chung để không lệch nhau.
/// Thứ tự: còn việc phải làm, rồi đã đủ liều, rồi chưa gắn bệnh nào.
/// </summary>
public static class DoseCoverageQuery
{
    public static async Task<List<ProductDoseCoverage>> LoadAsync(LavitreeDbContext db, CancellationToken ct)
    {
        var products = await db.Products.AsNoTracking().AsSplitQuery()
            .Include(p => p.UsageRules.Where(r => !r.IsDeleted)).ThenInclude(r => r.Plant)
            .Include(p => p.DiseaseProducts).ThenInclude(dp => dp.Disease).ThenInclude(d => d!.Plant)
            .Where(p => !p.IsDeleted)
            .ToListAsync(ct);

        return products
            .Select(p => new ProductDoseCoverage
            {
                Id = p.Id,
                Name = p.Name,
                MedicineType = p.MedicineType,
                ActiveIngredient = p.ActiveIngredient,
                IsAllowed = p.IsAllowed,
                Plants = DoseCoverage.ForProduct(p.DiseaseProducts.Where(dp => dp.Disease != null).Select(dp => dp.Disease!), p.UsageRules),
            })
            .OrderBy(p => p.NeedsWork ? 0 : p.Plants.Count > 0 ? 1 : 2)
            .ThenBy(p => p.Name)
            .ToList();
    }
}
