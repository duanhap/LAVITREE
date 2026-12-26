using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Services;
using Xunit;

namespace Lavitree.Application.Tests;

/// <summary>UAT 26/12: giá 20 chữ số vẫn lưu, "Đơn chờ xác nhận" báo 0 khi có 1 đơn.</summary>
public class InventoryNumberTests
{
    [Theory]
    [InlineData(-1, false)]
    [InlineData(0, true)]
    [InlineData(1_000_000_000, true)]
    [InlineData(1_000_000_001, false)]
    public void Price_HasSaneLimits(long price, bool ok) => Assert.Equal(ok, InventoryRules.PriceError(price) == null);

    [Theory]
    [InlineData(-1, false)]
    [InlineData(1_000_000, true)]
    [InlineData(1_000_001, false)]
    public void Stock_HasSaneLimits(int stock, bool ok) => Assert.Equal(ok, InventoryRules.StockError(stock) == null);

    [Theory]
    [InlineData("Pending", false, true)]
    [InlineData("PENDING", false, true)]
    [InlineData("CONFIRMED", false, false)]
    [InlineData("Pending", true, false)]
    public void PendingOrders_CountAnyCase(string status, bool deleted, bool counted) =>
        Assert.Equal(counted, AdminStatsService.IsPendingOrder.Compile()(new Order { Status = status, IsDeleted = deleted }));
}
