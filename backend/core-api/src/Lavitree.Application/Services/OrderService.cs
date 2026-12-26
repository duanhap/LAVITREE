using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.Extensions.Logging;

namespace Lavitree.Application.Services;

/// <summary>Nghiệp vụ đơn hàng vật tư: đặt hàng, theo dõi, đổi trạng thái và hủy đơn.</summary>
public sealed class OrderService : IOrderService
{
    private const string OrderNotFound = "Không tìm thấy đơn hàng yêu cầu.";

    private static readonly Dictionary<string, HashSet<string>> AllowedStatusTransitions = new()
    {
        ["PENDING"] = new() { "CONFIRMED", "SHIPPING", "CANCELLED" },
        ["CONFIRMED"] = new() { "SHIPPING", "CANCELLED" },
        ["SHIPPING"] = new() { "COMPLETED", "CANCELLED" },
        ["COMPLETED"] = new(),
        ["CANCELLED"] = new(),
    };

    private readonly IOrderRepository _orders;
    private readonly IProductRepository _products;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<OrderService> _logger;

    public OrderService(
        IOrderRepository orders,
        IProductRepository products,
        IUnitOfWork unitOfWork,
        ILogger<OrderService> logger)
    {
        _orders = orders;
        _products = products;
        _unitOfWork = unitOfWork;
        _logger = logger;
    }

    public async Task<ServiceResult<OrderCreation>> CreateAsync(
        Guid userId, CreateOrderDto dto, string? idempotencyKey, CancellationToken cancellationToken)
    {
        // loi-code/07: cùng người dùng gửi lại cùng khóa (mạng chập chờn, bấm lại, gọi lại API) thì trả đơn cũ
        if (idempotencyKey != null)
        {
            var existing = await _orders.GetByIdempotencyKeyAsync(userId, idempotencyKey, cancellationToken);
            if (existing != null)
            {
                return ServiceResult<OrderCreation>.Ok(new OrderCreation(true, ToResponse(existing)));
            }
        }

        // Ra khỏi hàm khi chưa CommitAsync thì giao dịch tự hoàn lại, kể cả phần tồn kho đã trừ
        await using var transaction = await _unitOfWork.BeginTransactionAsync(cancellationToken);
        try
        {
            var orderItems = new List<OrderItem>();
            var productNames = new Dictionary<int, string>();

            foreach (var item in dto.Items)
            {
                var product = await _products.GetActiveAsync(item.ProductId, cancellationToken);
                if (product == null)
                {
                    return Invalid($"Không tìm thấy sản phẩm có mã {item.ProductId} trên hệ thống.");
                }

                // Chốt chặn bảo mật SSOT: Tuyệt đối không bán thuốc bị cấm lưu hành (IsAllowed == false)
                if (!product.IsAllowed)
                {
                    _logger.LogWarning("Từ chối đặt mua thuốc không được phép lưu hành: {ProductName} (ID: {ProductId})", product.Name, product.Id);
                    return Invalid($"Sản phẩm '{product.Name}' hiện không được phép lưu hành hoặc đã bị đình chỉ theo quy định.");
                }

                // Chốt chặn hàng tham khảo không kinh doanh (Availability == NOT_SOLD)
                if (string.Equals(product.Availability, "NOT_SOLD", StringComparison.OrdinalIgnoreCase))
                {
                    return Invalid($"Sản phẩm '{product.Name}' là mặt hàng tham khảo, cửa hàng không trực tiếp kinh doanh. Bà con vui lòng tìm mua tại đại lý vật tư nông nghiệp địa phương.");
                }

                if (!await _products.TryDecreaseStockAsync(product.Id, item.Quantity, cancellationToken))
                {
                    return Invalid($"Sản phẩm '{product.Name}' không đủ tồn kho để đáp ứng số lượng {item.Quantity}.");
                }

                productNames[product.Id] = product.Name;
                orderItems.Add(new OrderItem
                {
                    ProductId = product.Id,
                    Quantity = item.Quantity,
                    UnitPrice = product.Price
                });
            }

            var order = new Order
            {
                UserId = userId,
                TotalAmount = orderItems.Sum(i => i.UnitPrice * i.Quantity),
                Status = "PENDING",
                PaymentMethod = dto.PaymentMethod?.ToUpperInvariant() == "VIETQR" ? "VIETQR" : "COD",
                ReceiverName = dto.ReceiverName?.Trim(),
                Notes = dto.Notes?.Trim(),
                ShippingAddress = dto.ShippingAddress.Trim(),
                PhoneNumber = dto.PhoneNumber.Trim(),
                CreatedAt = DateTime.UtcNow,
                IdempotencyKey = idempotencyKey,
                Items = orderItems
            };

            _orders.Add(order);
            try
            {
                await _unitOfWork.SaveChangesAsync(cancellationToken);
            }
            catch (UniqueConstraintViolationException) when (idempotencyKey != null)
            {
                // Hai yêu cầu cùng khóa chạy song song: yêu cầu kia đã tạo đơn. Hoàn tác phần trừ kho của yêu cầu này
                await transaction.RollbackAsync(cancellationToken);
                _unitOfWork.DiscardChanges();
                var winner = await _orders.GetByIdempotencyKeyAsync(userId, idempotencyKey, cancellationToken);
                if (winner != null)
                {
                    return ServiceResult<OrderCreation>.Ok(new OrderCreation(true, ToResponse(winner)));
                }
                throw;
            }
            await transaction.CommitAsync(cancellationToken);

            _logger.LogInformation("Đã tạo thành công đơn hàng {OrderId} cho User {UserId}, tổng tiền: {TotalAmount:N0} VNĐ", order.Id, userId, order.TotalAmount);

            return ServiceResult<OrderCreation>.Ok(new OrderCreation(false, ToResponse(order, productNames)));
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Lỗi xảy ra trong quá trình tạo đơn hàng cho User {UserId}", userId);
            throw;
        }
    }

    public async Task<List<OrderResponseDto>> ListForUserAsync(Guid userId, CancellationToken cancellationToken) =>
        (await _orders.GetByUserAsync(userId, cancellationToken)).Select(o => ToResponse(o)).ToList();

    public async Task<ServiceResult<List<OrderResponseDto>>> ListForAdminAsync(
        string? status, string? search, string? from, string? to, CancellationToken cancellationToken)
    {
        // Cùng quy ước kỳ với trang thống kê để phễu đơn hàng mở sang đúng tập đơn
        DateTime? fromUtc = null, toUtcExclusive = null;
        if (!string.IsNullOrWhiteSpace(from) || !string.IsNullOrWhiteSpace(to))
        {
            if (!StatsPeriodResolver.TryResolvePeriod(null, from, to,
                    StatsPeriodResolver.TodayInVietnam(DateTime.UtcNow), out var period, out var periodError))
            {
                return ServiceResult<List<OrderResponseDto>>.Fail(ServiceStatus.Invalid, periodError);
            }
            fromUtc = StatsPeriodResolver.VietnamMidnightUtc(period.From);
            toUtcExclusive = StatsPeriodResolver.VietnamMidnightUtc(period.To.AddDays(1));
        }

        var allStatuses = string.IsNullOrWhiteSpace(status) || string.Equals(status, "ALL", StringComparison.OrdinalIgnoreCase);
        var criteria = new OrderSearchCriteria(
            allStatuses ? null : status!.Trim(),
            fromUtc,
            toUtcExclusive,
            string.IsNullOrWhiteSpace(search) ? null : search.Trim());

        var orders = await _orders.SearchAsync(criteria, cancellationToken);
        return ServiceResult<List<OrderResponseDto>>.Ok(orders.Select(ToAdminResponse).ToList());
    }

    public async Task<ServiceResult<OrderResponseDto>> GetAsync(
        Guid userId, bool isAdmin, string id, CancellationToken cancellationToken)
    {
        // Không phải quản trị viên thì mã rút gọn chỉ tìm trong đơn của chính mình, tránh khớp nhầm đơn người khác
        var order = (await FindAsync(id, isAdmin ? null : userId, 1, cancellationToken)).FirstOrDefault();
        if (order == null)
        {
            return ServiceResult<OrderResponseDto>.Fail(ServiceStatus.NotFound, OrderNotFound);
        }

        // Bảo vệ IDOR
        if (order.UserId != userId && !isAdmin)
        {
            return ServiceResult<OrderResponseDto>.Fail(ServiceStatus.Forbidden, "Bạn không có quyền truy cập đơn hàng này.");
        }

        return ServiceResult<OrderResponseDto>.Ok(ToResponse(order));
    }

    public async Task<ServiceResult<OrderStatusChange>> UpdateStatusAsync(
        string id, string? status, CancellationToken cancellationToken)
    {
        var targetStatus = status?.Trim().ToUpperInvariant() ?? "";
        if (!AllowedStatusTransitions.ContainsKey(targetStatus))
        {
            return ServiceResult<OrderStatusChange>.Fail(ServiceStatus.Invalid,
                $"Trạng thái '{status}' không hợp lệ. Trạng thái cho phép: PENDING, CONFIRMED, SHIPPING, COMPLETED, CANCELLED.");
        }

        var matches = await FindAsync(id, null, 2, cancellationToken);
        if (matches.Count > 1)
        {
            return ServiceResult<OrderStatusChange>.Fail(ServiceStatus.Conflict,
                "Mã đơn rút gọn trùng với nhiều đơn hàng. Vui lòng dùng mã đầy đủ.");
        }
        if (matches.Count == 0)
        {
            return ServiceResult<OrderStatusChange>.Fail(ServiceStatus.NotFound, OrderNotFound);
        }

        var order = matches[0];
        var currentStatus = order.Status.Trim().ToUpperInvariant();
        if (currentStatus == targetStatus)
        {
            return ServiceResult<OrderStatusChange>.Ok(new OrderStatusChange(false, ToAdminResponse(order)));
        }

        // Chỉ cho đi tiếp theo luồng giao hàng. Đơn đã hoàn tất hoặc đã hủy là trạng thái cuối:
        // không hủy đơn đã giao xong (sẽ cộng kho sai), không quay lùi trạng thái.
        if (!AllowedStatusTransitions.TryGetValue(currentStatus, out var allowedNext) || !allowedNext.Contains(targetStatus))
        {
            return ServiceResult<OrderStatusChange>.Fail(ServiceStatus.Invalid,
                $"Không thể chuyển đơn hàng từ '{currentStatus}' sang '{targetStatus}'.");
        }

        if (!await ApplyStatusChangeAsync(order, targetStatus, cancellationToken))
        {
            return ServiceResult<OrderStatusChange>.Fail(ServiceStatus.Conflict,
                "Đơn hàng vừa được cập nhật bởi người khác. Vui lòng tải lại danh sách.");
        }

        _logger.LogInformation("Admin đã cập nhật trạng thái đơn hàng {OrderId} từ {OldStatus} sang {NewStatus}", order.Id, currentStatus, targetStatus);

        return ServiceResult<OrderStatusChange>.Ok(new OrderStatusChange(true, ToAdminResponse(order)));
    }

    public async Task<ServiceResult<OrderResponseDto>> CancelAsync(
        Guid userId, string id, CancellationToken cancellationToken)
    {
        var matches = await FindAsync(id, userId, 2, cancellationToken);
        if (matches.Count > 1)
        {
            return ServiceResult<OrderResponseDto>.Fail(ServiceStatus.Conflict,
                "Mã đơn rút gọn trùng với nhiều đơn hàng. Vui lòng liên hệ cửa hàng.");
        }

        // Đơn của người khác cũng báo không tìm thấy, để không lộ đơn nào có thật
        var order = matches.FirstOrDefault();
        if (order == null || order.UserId != userId)
        {
            return ServiceResult<OrderResponseDto>.Fail(ServiceStatus.NotFound, OrderNotFound);
        }

        var currentStatus = order.Status.Trim().ToUpperInvariant();
        if (currentStatus == "CANCELLED")
        {
            return ServiceResult<OrderResponseDto>.Fail(ServiceStatus.Conflict,
                "Đơn hàng này đã được hủy trước đó.", ToResponse(order));
        }
        if (currentStatus != "PENDING")
        {
            return ServiceResult<OrderResponseDto>.Fail(ServiceStatus.Conflict,
                "Cửa hàng đã xác nhận đơn nên bạn không thể tự hủy. Vui lòng liên hệ cửa hàng để được hỗ trợ.", ToResponse(order));
        }

        if (!await ApplyStatusChangeAsync(order, "CANCELLED", cancellationToken))
        {
            return ServiceResult<OrderResponseDto>.Fail(ServiceStatus.Conflict,
                "Đơn hàng vừa được cửa hàng cập nhật. Vui lòng tải lại trang.");
        }

        _logger.LogInformation("Người dùng {UserId} đã tự hủy đơn hàng {OrderId}.", userId, order.Id);

        return ServiceResult<OrderResponseDto>.Ok(ToResponse(order));
    }

    /// <summary>
    /// Đổi trạng thái đơn nguyên tử, dùng chung cho Admin đổi trạng thái và người dùng tự hủy.
    /// Chỉ cập nhật khi đơn vẫn ở trạng thái vừa đọc (2 người thao tác cùng lúc thì người sau nhận false);
    /// chuyển sang CANCELLED thì hoàn trả tồn kho trong cùng giao dịch.
    /// </summary>
    private async Task<bool> ApplyStatusChangeAsync(Order order, string targetStatus, CancellationToken cancellationToken)
    {
        await using var transaction = await _unitOfWork.BeginTransactionAsync(cancellationToken);

        var now = DateTime.UtcNow;
        if (!await _orders.TryChangeStatusAsync(order.Id, order.Status, targetStatus, now, cancellationToken))
        {
            return false;
        }

        if (targetStatus == "CANCELLED")
        {
            foreach (var item in order.Items)
            {
                await _products.IncreaseStockAsync(item.ProductId, item.Quantity, cancellationToken);
            }
            _logger.LogInformation("Đã hoàn trả tồn kho cho các sản phẩm thuộc đơn {OrderId} do hủy đơn.", order.Id);
        }

        await transaction.CommitAsync(cancellationToken);

        order.Status = targetStatus;
        order.UpdatedAt = now;
        return true;
    }

    /// <param name="id">GUID đầy đủ hoặc mã rút gọn "ord-xxxxxxxx".</param>
    /// <param name="prefixOwnerId">Chủ đơn khi tìm bằng mã rút gọn; null để tìm trong đơn của mọi người.</param>
    /// <param name="take">Số đơn tối đa khi tìm bằng mã rút gọn.</param>
    /// <param name="cancellationToken">Hủy khi người dùng ngắt kết nối.</param>
    private async Task<List<Order>> FindAsync(string id, Guid? prefixOwnerId, int take, CancellationToken cancellationToken)
    {
        if (Guid.TryParse(id, out var orderId))
        {
            var order = await _orders.GetAsync(orderId, cancellationToken);
            return order == null ? new List<Order>() : new List<Order> { order };
        }

        if (id.StartsWith("ord-", StringComparison.OrdinalIgnoreCase))
        {
            var prefix = id[4..].Trim().ToLowerInvariant();
            // Chỉ nhận hex và dấu gạch (tối đa 36 ký tự của GUID): chặn ký tự đại diện LIKE (% và _) khớp với đơn bất kỳ
            if (prefix.Length is >= 8 and <= 36 && prefix.All(c => Uri.IsHexDigit(c) || c == '-'))
            {
                return await _orders.GetByIdPrefixAsync(prefix, prefixOwnerId, take, cancellationToken);
            }
        }

        return new List<Order>();
    }

    private static ServiceResult<OrderCreation> Invalid(string detail) =>
        ServiceResult<OrderCreation>.Fail(ServiceStatus.Invalid, detail);

    private static OrderResponseDto ToAdminResponse(Order order)
    {
        var response = ToResponse(order);
        response.UserId = order.UserId;
        response.CustomerName = order.User?.FullName;
        response.CustomerEmail = order.User?.Email;
        response.CustomerPhone = order.User?.Phone;
        return response;
    }

    /// <param name="order">Đơn hàng kèm mặt hàng.</param>
    /// <param name="productNames">Tên sản phẩm khi đơn vừa tạo, chưa nạp sản phẩm từ CSDL.</param>
    private static OrderResponseDto ToResponse(Order order, IReadOnlyDictionary<int, string>? productNames = null) => new()
    {
        OrderId = $"ord-{order.Id.ToString()[..8]}",
        TotalAmount = order.TotalAmount,
        PaymentMethod = order.PaymentMethod,
        OrderStatus = order.Status,
        ReceiverName = order.ReceiverName,
        Notes = order.Notes,
        ShippingAddress = order.ShippingAddress,
        PhoneNumber = order.PhoneNumber,
        CreatedAt = order.CreatedAt,
        UpdatedAt = order.UpdatedAt,
        Items = order.Items.Select(i => new OrderItemResponseDto
        {
            ProductId = i.ProductId,
            ProductName = productNames?.GetValueOrDefault(i.ProductId) ?? i.Product?.Name ?? "Sản phẩm",
            Quantity = i.Quantity,
            UnitPrice = i.UnitPrice
        }).ToList()
    };
}
