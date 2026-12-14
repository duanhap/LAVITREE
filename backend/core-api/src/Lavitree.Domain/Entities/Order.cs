using System;
using System.Collections.Generic;
using Lavitree.Domain.Common;

namespace Lavitree.Domain.Entities;

public class Order : BaseEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();
    
    public Guid UserId { get; set; }
    public User User { get; set; } = null!;

    public decimal TotalAmount { get; set; }
    public string Status { get; set; } = "PENDING"; // PENDING | CONFIRMED | SHIPPING | COMPLETED | CANCELLED
    public string PaymentMethod { get; set; } = "COD"; // COD | VIETQR
    public string ShippingAddress { get; set; } = string.Empty;
    public string PhoneNumber { get; set; } = string.Empty;
    public string? ReceiverName { get; set; }
    public string? Notes { get; set; }

    /// <summary>
    /// loi-code/07: khóa chống trùng do web sinh cho mỗi lần bấm "Đặt hàng" (header Idempotency-Key).
    /// Duy nhất theo người dùng; gửi lại cùng khóa thì trả lại đơn cũ, không tạo đơn và trừ kho lần nữa.
    /// </summary>
    public string? IdempotencyKey { get; set; }

    public ICollection<OrderItem> Items { get; set; } = new List<OrderItem>();
}

public class OrderItem
{
    public int Id { get; set; }
    public Guid OrderId { get; set; }
    public Order Order { get; set; } = null!;

    public int ProductId { get; set; }
    public Product Product { get; set; } = null!;

    public int Quantity { get; set; }
    public decimal UnitPrice { get; set; }
}
