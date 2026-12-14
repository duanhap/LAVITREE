using Lavitree.Api.Controllers;
using Xunit;

namespace Lavitree.Application.Tests;

/// <summary>loi-code/07: định dạng khóa chống trùng đơn (web gửi UUID).</summary>
public class OrderIdempotencyKeyTests
{
    [Theory]
    [InlineData("0b7f8a4e-3c1d-4f6a-9b2e-1d5c7a9e0f31", true)]
    [InlineData("ord-lz2k9-abc123def4", true)]
    [InlineData("short", false)]
    [InlineData("có dấu tiếng Việt 123", false)]
    [InlineData("a b c d e f g h", false)]
    [InlineData("x;DROP TABLE Orders", false)]
    public void IsValidIdempotencyKey(string key, bool expected)
    {
        Assert.Equal(expected, OrdersController.IsValidIdempotencyKey(key));
    }

    [Fact]
    public void TooLongKeyIsRejected()
    {
        Assert.False(OrdersController.IsValidIdempotencyKey(new string('a', 101)));
        Assert.True(OrdersController.IsValidIdempotencyKey(new string('a', 100)));
    }
}
