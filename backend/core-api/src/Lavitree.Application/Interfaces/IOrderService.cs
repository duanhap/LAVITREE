using Lavitree.Application.Common;
using Lavitree.Application.DTOs;

namespace Lavitree.Application.Interfaces;

/// <summary>Nghiệp vụ đơn hàng vật tư. Mã đơn nhận cả GUID đầy đủ và dạng rút gọn "ord-xxxxxxxx".</summary>
public interface IOrderService
{
    /// <summary>Kiểm tra từng mặt hàng, trừ tồn kho và tạo đơn trong cùng một giao dịch.</summary>
    /// <param name="userId">Người đặt.</param>
    /// <param name="dto">Nội dung đơn.</param>
    /// <param name="idempotencyKey">loi-code/07: khóa chống trùng (đã kiểm tra định dạng); gửi lại cùng khóa thì trả đơn cũ.</param>
    /// <param name="cancellationToken">Hủy khi người dùng ngắt kết nối.</param>
    Task<ServiceResult<OrderCreation>> CreateAsync(
        Guid userId, CreateOrderDto dto, string? idempotencyKey, CancellationToken cancellationToken);

    Task<List<OrderResponseDto>> ListForUserAsync(Guid userId, CancellationToken cancellationToken);

    /// <summary>Danh sách cho quản trị viên; <paramref name="from"/> và <paramref name="to"/> là ngày giờ Việt Nam (YYYY-MM-DD).</summary>
    Task<ServiceResult<List<OrderResponseDto>>> ListForAdminAsync(
        string? status, string? search, string? from, string? to, CancellationToken cancellationToken);

    Task<ServiceResult<OrderResponseDto>> GetAsync(Guid userId, bool isAdmin, string id, CancellationToken cancellationToken);

    /// <summary>Quản trị viên đổi trạng thái theo luồng giao hàng; hủy đơn thì hoàn trả tồn kho.</summary>
    Task<ServiceResult<OrderStatusChange>> UpdateStatusAsync(string id, string? status, CancellationToken cancellationToken);

    /// <summary>Người dùng tự hủy đơn của mình khi cửa hàng chưa xác nhận.</summary>
    Task<ServiceResult<OrderResponseDto>> CancelAsync(Guid userId, string id, CancellationToken cancellationToken);
}

/// <param name="AlreadyExisted">true khi cùng khóa chống trùng đã tạo đơn từ trước (không tạo đơn mới).</param>
/// <param name="Order">Đơn hàng vừa tạo hoặc đơn cũ.</param>
public sealed record OrderCreation(bool AlreadyExisted, OrderResponseDto Order);

/// <param name="Changed">false khi đơn đã ở sẵn trạng thái được yêu cầu.</param>
/// <param name="Order">Đơn hàng sau khi xử lý.</param>
public sealed record OrderStatusChange(bool Changed, OrderResponseDto Order);
