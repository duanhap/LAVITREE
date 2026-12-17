using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Microsoft.Extensions.Logging.Abstractions;

namespace Lavitree.Application.Tests;

/// <summary>Kiểm nghiệp vụ đơn hàng với repository giả lập (không cần CSDL).</summary>
public class OrderServiceTests
{
    private const int Fungicide = 1;
    private const int Fertilizer = 2;
    private const int Forbidden = 3;
    private const int ReferenceOnly = 4;

    private readonly Guid _userId = Guid.NewGuid();
    private readonly FakeOrders _orders = new();
    private readonly FakeProducts _products = new();
    private readonly FakeUnitOfWork _unitOfWork = new();

    private OrderService CreateService() =>
        new(_orders, _products, _unitOfWork, NullLogger<OrderService>.Instance);

    private Task<ServiceResult<OrderCreation>> CreateWithKey(string? idempotencyKey, string payment = "COD", params (int ProductId, int Quantity)[] items) =>
        CreateService().CreateAsync(
            _userId,
            new CreateOrderDto
            {
                Items = items.Select(i => new CreateOrderItemDto { ProductId = i.ProductId, Quantity = i.Quantity }).ToList(),
                ShippingAddress = " Đà Lạt ",
                PhoneNumber = "0912345678",
                PaymentMethod = payment
            },
            idempotencyKey,
            CancellationToken.None);

    private async Task<ServiceResult<OrderResponseDto>> Create(string payment = "COD", params (int ProductId, int Quantity)[] items)
    {
        var result = await CreateWithKey(null, payment, items);
        return result.Value is { } created
            ? ServiceResult<OrderResponseDto>.Ok(created.Order)
            : ServiceResult<OrderResponseDto>.Fail(result.Status, result.Detail);
    }

    private Order ExistingOrder(string status = "Pending")
    {
        var order = new Order
        {
            UserId = _userId,
            Status = status,
            Items = new List<OrderItem> { new() { ProductId = Fungicide, Quantity = 2 }, new() { ProductId = Fertilizer, Quantity = 1 } }
        };
        _orders.Items.Add(order);
        return order;
    }

    [Fact]
    public async Task Create_with_known_idempotency_key_returns_existing_order_without_new_stock_change()
    {
        var existing = ExistingOrder();
        existing.IdempotencyKey = "0b7f8a4e-3c1d-4f6a-9b2e-1d5c7a9e0f31";

        var result = await CreateWithKey(existing.IdempotencyKey, "COD", (Fungicide, 2));

        Assert.Equal(ServiceStatus.Ok, result.Status);
        Assert.True(result.Value!.AlreadyExisted);
        Assert.Equal($"ord-{existing.Id.ToString()[..8]}", result.Value.Order.OrderId);
        Assert.Single(_orders.Items);
        Assert.Equal(0, _unitOfWork.Saves);
    }

    [Fact]
    public async Task Create_with_new_idempotency_key_stores_it_on_the_order()
    {
        var result = await CreateWithKey("khoa-moi-12345", "COD", (Fungicide, 1));

        Assert.Equal(ServiceStatus.Ok, result.Status);
        Assert.False(result.Value!.AlreadyExisted);
        Assert.Equal("khoa-moi-12345", Assert.Single(_orders.Items).IdempotencyKey);
    }

    [Fact]
    public async Task Create_uses_database_price_and_decreases_stock()
    {
        var result = await Create("vietqr", (Fungicide, 2), (Fertilizer, 1));

        Assert.Equal(ServiceStatus.Ok, result.Status);
        Assert.Equal(250, result.Value!.TotalAmount);
        Assert.Equal("VIETQR", result.Value.PaymentMethod);
        Assert.Equal("Đà Lạt", result.Value.ShippingAddress);
        Assert.Equal(new[] { "Thuốc", "Phân" }, result.Value.Items.Select(i => i.ProductName));
        Assert.Equal((8, 9), (_products.Stock(Fungicide), _products.Stock(Fertilizer)));
        Assert.Equal(1, _unitOfWork.Commits);
    }

    [Theory]
    [InlineData(99, 1, "Không tìm thấy sản phẩm")]
    [InlineData(Forbidden, 1, "không được phép lưu hành")]
    [InlineData(ReferenceOnly, 1, "mặt hàng tham khảo")]
    [InlineData(Fertilizer, 11, "không đủ tồn kho")]
    public async Task Create_is_not_committed_when_any_item_is_invalid(int productId, int quantity, string detail)
    {
        var result = await Create("COD", (Fungicide, 1), (productId, quantity));

        Assert.Equal(ServiceStatus.Invalid, result.Status);
        Assert.Contains(detail, result.Detail);
        Assert.Empty(_orders.Items);
        Assert.Equal(0, _unitOfWork.Commits);
        Assert.Equal(1, _unitOfWork.Disposed);
    }

    [Fact]
    public async Task Detail_is_only_visible_to_owner_and_admin()
    {
        var order = ExistingOrder();
        var other = Guid.NewGuid();
        var service = CreateService();
        var shortId = $"ord-{order.Id.ToString()[..8]}";

        Assert.Equal(ServiceStatus.Ok, (await service.GetAsync(_userId, false, shortId, CancellationToken.None)).Status);
        Assert.Equal(ServiceStatus.Ok, (await service.GetAsync(other, true, shortId, CancellationToken.None)).Status);
        Assert.Equal(ServiceStatus.Forbidden, (await service.GetAsync(other, false, order.Id.ToString(), CancellationToken.None)).Status);
        Assert.Equal(ServiceStatus.NotFound, (await service.GetAsync(other, false, shortId, CancellationToken.None)).Status);
    }

    [Theory]
    [InlineData("ord-%%%%%%%%")]
    [InlineData("ord-________")]
    [InlineData("ord-1234567")]
    [InlineData("abc")]
    public async Task Malformed_order_code_never_reaches_the_database(string id)
    {
        ExistingOrder();

        var result = await CreateService().GetAsync(_userId, true, id, CancellationToken.None);

        Assert.Equal(ServiceStatus.NotFound, result.Status);
        Assert.Equal(0, _orders.PrefixQueries);
    }

    [Theory]
    [InlineData("Pending", "confirmed", ServiceStatus.Ok)]
    [InlineData("SHIPPING", "COMPLETED", ServiceStatus.Ok)]
    [InlineData("Pending", "COMPLETED", ServiceStatus.Invalid)]
    [InlineData("CONFIRMED", "PENDING", ServiceStatus.Invalid)]
    [InlineData("COMPLETED", "CANCELLED", ServiceStatus.Invalid)]
    [InlineData("CANCELLED", "PENDING", ServiceStatus.Invalid)]
    [InlineData("Pending", "LẠ", ServiceStatus.Invalid)]
    public async Task Status_only_moves_along_the_delivery_flow(string from, string to, ServiceStatus expected)
    {
        var order = ExistingOrder(from);

        var result = await CreateService().UpdateStatusAsync(order.Id.ToString(), to, CancellationToken.None);

        Assert.Equal(expected, result.Status);
        Assert.Equal(expected == ServiceStatus.Ok ? to.ToUpperInvariant() : from, order.Status);
        Assert.Equal(10, _products.Stock(Fungicide));
    }

    [Fact]
    public async Task Same_status_changes_nothing()
    {
        var order = ExistingOrder();

        var result = await CreateService().UpdateStatusAsync(order.Id.ToString(), "PENDING", CancellationToken.None);

        Assert.False(result.Value!.Changed);
        Assert.Equal(0, _unitOfWork.Commits);
    }

    [Fact]
    public async Task Cancelling_returns_stock_only_once()
    {
        var order = ExistingOrder();
        var service = CreateService();

        Assert.Equal(ServiceStatus.Ok, (await service.CancelAsync(_userId, order.Id.ToString(), CancellationToken.None)).Status);
        var second = await service.CancelAsync(_userId, order.Id.ToString(), CancellationToken.None);

        Assert.Equal(ServiceStatus.Conflict, second.Status);
        Assert.Equal("CANCELLED", second.Value!.OrderStatus);
        Assert.Equal((12, 11), (_products.Stock(Fungicide), _products.Stock(Fertilizer)));
    }

    [Fact]
    public async Task Confirmed_order_cannot_be_cancelled_by_customer()
    {
        var order = ExistingOrder("CONFIRMED");

        var result = await CreateService().CancelAsync(_userId, order.Id.ToString(), CancellationToken.None);

        Assert.Equal(ServiceStatus.Conflict, result.Status);
        Assert.Equal("CONFIRMED", order.Status);
        Assert.Equal(10, _products.Stock(Fungicide));
    }

    [Fact]
    public async Task Cancelling_order_of_another_user_is_not_found()
    {
        var order = ExistingOrder();

        var result = await CreateService().CancelAsync(Guid.NewGuid(), order.Id.ToString(), CancellationToken.None);

        Assert.Equal(ServiceStatus.NotFound, result.Status);
        Assert.Equal("Pending", order.Status);
    }

    [Fact]
    public async Task Stock_is_not_returned_when_someone_else_changed_the_order_first()
    {
        var order = ExistingOrder();
        _orders.ChangedByAnother = true;

        var result = await CreateService().CancelAsync(_userId, order.Id.ToString(), CancellationToken.None);

        Assert.Equal(ServiceStatus.Conflict, result.Status);
        Assert.Equal(10, _products.Stock(Fungicide));
        Assert.Equal(0, _unitOfWork.Commits);
    }

    [Fact]
    public async Task Ambiguous_short_code_is_rejected()
    {
        ExistingOrder().Id = Guid.Parse("abcdef01-0000-0000-0000-000000000001");
        ExistingOrder().Id = Guid.Parse("abcdef01-0000-0000-0000-000000000002");
        var service = CreateService();

        Assert.Equal(ServiceStatus.Conflict, (await service.CancelAsync(_userId, "ord-abcdef01", CancellationToken.None)).Status);
        Assert.Equal(ServiceStatus.Conflict, (await service.UpdateStatusAsync("ord-abcdef01", "CONFIRMED", CancellationToken.None)).Status);
        Assert.All(_orders.Items, o => Assert.Equal("Pending", o.Status));
    }

    [Fact]
    public async Task Admin_list_converts_vietnam_days_to_utc()
    {
        var service = CreateService();

        await service.ListForAdminAsync("ALL", " bà ", "2026-01-01", "2026-01-01", CancellationToken.None);

        Assert.Equal(
            new OrderSearchCriteria(
                null,
                new DateTime(2025, 12, 31, 17, 0, 0, DateTimeKind.Utc),
                new DateTime(2026, 1, 1, 17, 0, 0, DateTimeKind.Utc),
                "bà"),
            _orders.LastCriteria);
        var invalid = await service.ListForAdminAsync(null, null, "2026-01-02", "2026-01-01", CancellationToken.None);
        Assert.Equal(ServiceStatus.Invalid, invalid.Status);
    }

    private sealed class FakeOrders : IOrderRepository
    {
        public List<Order> Items { get; } = new();
        public int PrefixQueries { get; private set; }
        public bool ChangedByAnother { get; set; }
        public OrderSearchCriteria? LastCriteria { get; private set; }

        public void Add(Order order) => Items.Add(order);

        public Task<Order?> GetAsync(Guid id, CancellationToken cancellationToken) => Task.FromResult(Items.Find(o => o.Id == id));

        public Task<List<Order>> GetByIdPrefixAsync(string idPrefix, Guid? userId, int take, CancellationToken cancellationToken)
        {
            PrefixQueries++;
            return Task.FromResult(Items
                .Where(o => o.Id.ToString().StartsWith(idPrefix) && (userId == null || o.UserId == userId))
                .Take(take)
                .ToList());
        }

        public Task<Order?> GetByIdempotencyKeyAsync(Guid userId, string idempotencyKey, CancellationToken cancellationToken) =>
            Task.FromResult(Items.Find(o => o.UserId == userId && o.IdempotencyKey == idempotencyKey));

        public Task<List<Order>> GetByUserAsync(Guid userId, CancellationToken cancellationToken) => throw new NotSupportedException();

        public Task<List<Order>> SearchAsync(OrderSearchCriteria criteria, CancellationToken cancellationToken)
        {
            LastCriteria = criteria;
            return Task.FromResult(Items);
        }

        public Task<bool> TryChangeStatusAsync(
            Guid id, string expectedStatus, string newStatus, DateTime updatedAt, CancellationToken cancellationToken) =>
            Task.FromResult(!ChangedByAnother && Items.Exists(o => o.Id == id && o.Status == expectedStatus));
    }

    private sealed class FakeProducts : IProductRepository
    {
        private readonly List<Product> _items = new()
        {
            new Product { Id = Fungicide, Name = "Thuốc", Price = 100, StockQuantity = 10 },
            new Product { Id = Fertilizer, Name = "Phân", Price = 50, StockQuantity = 10 },
            new Product { Id = Forbidden, Name = "Bị cấm", StockQuantity = 10, IsAllowed = false },
            new Product { Id = ReferenceOnly, Name = "Tham khảo", StockQuantity = 10, Availability = "NOT_SOLD" }
        };

        public int Stock(int id) => _items.Single(p => p.Id == id).StockQuantity;

        public Task<List<Product>> ListActiveAsync(CancellationToken cancellationToken) => Task.FromResult(_items.ToList());

        public Task<Product?> GetActiveAsync(int id, CancellationToken cancellationToken) => Task.FromResult(_items.Find(p => p.Id == id));

        public Task<bool> TryDecreaseStockAsync(int id, int quantity, CancellationToken cancellationToken)
        {
            var product = _items.Single(p => p.Id == id);
            if (product.StockQuantity < quantity) return Task.FromResult(false);
            product.StockQuantity -= quantity;
            return Task.FromResult(true);
        }

        public Task IncreaseStockAsync(int id, int quantity, CancellationToken cancellationToken)
        {
            _items.Single(p => p.Id == id).StockQuantity += quantity;
            return Task.CompletedTask;
        }

        public Task<List<Product>> GetActiveByIdsAsync(IReadOnlyCollection<int> ids, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<Product>> GetByIdsIncludingDeletedAsync(IReadOnlyCollection<int> ids, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<ProductUsageRule>> GetVerifiedUsageRulesAsync(IReadOnlyCollection<int> productIds, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    private sealed class FakeUnitOfWork : IUnitOfWork, IUnitOfWorkTransaction
    {
        public int Commits { get; private set; }
        public int Disposed { get; private set; }

        public int Saves { get; private set; }

        public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default) => Task.FromResult(++Saves);
        public Task<IUnitOfWorkTransaction> BeginTransactionAsync(CancellationToken cancellationToken = default) => Task.FromResult<IUnitOfWorkTransaction>(this);
        public void DiscardChanges() => throw new NotSupportedException();
        public Task CommitAsync(CancellationToken cancellationToken = default) { Commits++; return Task.CompletedTask; }
        public Task RollbackAsync(CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public ValueTask DisposeAsync() { Disposed++; return ValueTask.CompletedTask; }
    }
}
