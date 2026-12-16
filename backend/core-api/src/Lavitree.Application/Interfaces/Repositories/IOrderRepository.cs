using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

/// <summary>Mọi đơn hàng đọc ra đều chỉ đọc, chưa bị xóa, kèm mặt hàng và sản phẩm.</summary>
public interface IOrderRepository
{
    void Add(Order order);

    /// <summary>Đơn hàng kèm khách đặt.</summary>
    Task<Order?> GetAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Đơn hàng kèm khách đặt, có mã bắt đầu bằng <paramref name="idPrefix"/>.</summary>
    /// <param name="idPrefix">Phần đầu của mã đơn, chỉ gồm chữ số hex và dấu gạch.</param>
    /// <param name="userId">null để tìm trong đơn của mọi người.</param>
    /// <param name="take">Số đơn tối đa trả về.</param>
    /// <param name="cancellationToken">Hủy khi người dùng ngắt kết nối.</param>
    Task<List<Order>> GetByIdPrefixAsync(string idPrefix, Guid? userId, int take, CancellationToken cancellationToken);

    /// <summary>loi-code/07: đơn của chính người dùng có khóa chống trùng này.</summary>
    Task<Order?> GetByIdempotencyKeyAsync(Guid userId, string idempotencyKey, CancellationToken cancellationToken);

    /// <summary>Đơn của một người dùng, mới nhất trước.</summary>
    Task<List<Order>> GetByUserAsync(Guid userId, CancellationToken cancellationToken);

    /// <summary>Đơn của mọi người kèm khách đặt, mới nhất trước.</summary>
    Task<List<Order>> SearchAsync(OrderSearchCriteria criteria, CancellationToken cancellationToken);

    /// <summary>Đổi trạng thái ngay trên CSDL nếu đơn vẫn ở trạng thái vừa đọc; false nếu đã bị người khác đổi.</summary>
    Task<bool> TryChangeStatusAsync(
        Guid id, string expectedStatus, string newStatus, DateTime updatedAt, CancellationToken cancellationToken);
}

/// <param name="Status">null để lấy mọi trạng thái.</param>
/// <param name="FromUtc">Thời điểm đặt sớm nhất, tính cả mốc này.</param>
/// <param name="ToUtcExclusive">Thời điểm đặt muộn nhất, không tính mốc này.</param>
/// <param name="Text">Tìm trong người nhận, số điện thoại, địa chỉ, tên và email khách, mã đơn.</param>
public sealed record OrderSearchCriteria(string? Status, DateTime? FromUtc, DateTime? ToUtcExclusive, string? Text);
