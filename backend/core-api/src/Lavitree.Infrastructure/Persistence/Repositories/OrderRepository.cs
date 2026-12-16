using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class OrderRepository : IOrderRepository
{
    private readonly LavitreeDbContext _dbContext;

    public OrderRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public void Add(Order order) => _dbContext.Orders.Add(order);

    public Task<Order?> GetAsync(Guid id, CancellationToken cancellationToken) =>
        Details().Include(o => o.User).FirstOrDefaultAsync(o => o.Id == id, cancellationToken);

    public Task<List<Order>> GetByIdPrefixAsync(string idPrefix, Guid? userId, int take, CancellationToken cancellationToken)
    {
        var query = Details()
            .Include(o => o.User)
            .Where(o => EF.Functions.Like(o.Id.ToString(), idPrefix + "%"));
        if (userId.HasValue)
        {
            query = query.Where(o => o.UserId == userId.Value);
        }

        return query.Take(take).ToListAsync(cancellationToken);
    }

    // Như bản trước khi tách tầng: tìm cả đơn đã xóa mềm, để cùng khóa không bao giờ tạo đơn thứ hai
    public Task<Order?> GetByIdempotencyKeyAsync(Guid userId, string idempotencyKey, CancellationToken cancellationToken) =>
        _dbContext.Orders
            .AsNoTracking()
            .Include(o => o.Items)
                .ThenInclude(i => i.Product)
            .FirstOrDefaultAsync(o => o.UserId == userId && o.IdempotencyKey == idempotencyKey, cancellationToken);

    public Task<List<Order>> GetByUserAsync(Guid userId, CancellationToken cancellationToken) =>
        Details()
            .Where(o => o.UserId == userId)
            .OrderByDescending(o => o.CreatedAt)
            .ToListAsync(cancellationToken);

    public Task<List<Order>> SearchAsync(OrderSearchCriteria criteria, CancellationToken cancellationToken)
    {
        IQueryable<Order> query = Details().Include(o => o.User);

        if (criteria.Status != null)
        {
            query = query.Where(o => EF.Functions.ILike(o.Status, criteria.Status));
        }
        if (criteria.FromUtc.HasValue)
        {
            query = query.Where(o => o.CreatedAt >= criteria.FromUtc.Value);
        }
        if (criteria.ToUtcExclusive.HasValue)
        {
            query = query.Where(o => o.CreatedAt < criteria.ToUtcExclusive.Value);
        }
        if (criteria.Text != null)
        {
            var s = criteria.Text;
            var cleanId = s.StartsWith("ord-", StringComparison.OrdinalIgnoreCase) ? s[4..] : s;
            query = query.Where(o =>
                EF.Functions.ILike(o.ReceiverName ?? "", $"%{s}%") ||
                EF.Functions.ILike(o.PhoneNumber, $"%{s}%") ||
                EF.Functions.ILike(o.ShippingAddress, $"%{s}%") ||
                (o.User != null && EF.Functions.ILike(o.User.FullName, $"%{s}%")) ||
                (o.User != null && EF.Functions.ILike(o.User.Email, $"%{s}%")) ||
                EF.Functions.ILike(o.Id.ToString(), $"%{cleanId}%"));
        }

        return query
            .OrderByDescending(o => o.CreatedAt)
            .ToListAsync(cancellationToken);
    }

    public async Task<bool> TryChangeStatusAsync(
        Guid id, string expectedStatus, string newStatus, DateTime updatedAt, CancellationToken cancellationToken) =>
        await _dbContext.Orders
            .Where(o => o.Id == id && !o.IsDeleted && o.Status == expectedStatus)
            .ExecuteUpdateAsync(s => s
                .SetProperty(o => o.Status, newStatus)
                .SetProperty(o => o.UpdatedAt, updatedAt), cancellationToken) > 0;

    private IQueryable<Order> Details() =>
        _dbContext.Orders
            .AsNoTracking()
            .Include(o => o.Items)
                .ThenInclude(i => i.Product)
            .Where(o => !o.IsDeleted);
}
