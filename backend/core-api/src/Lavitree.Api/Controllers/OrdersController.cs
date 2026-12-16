using System;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Lavitree.Api.Security;
using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;

namespace Lavitree.Api.Controllers;

[ApiController]
[Route("api/v1/[controller]")]
public class OrdersController : ControllerBase
{
    private readonly IOrderService _orderService;

    public OrdersController(IOrderService orderService)
    {
        _orderService = orderService;
    }

    /// <summary>
    /// POST /api/v1/orders
    /// Tạo đơn hàng Vật tư Nông nghiệp - COD (api-contracts.md Mục 3.6)
    /// </summary>
    [HttpPost]
    [Authorize]
    [ProducesResponseType(typeof(OrderResponseDto), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> CreateOrder(
        [FromBody] CreateOrderDto dto,
        CancellationToken cancellationToken,
        [FromHeader(Name = IdempotencyHeader)] string? idempotencyKey = null)
    {
        idempotencyKey = string.IsNullOrWhiteSpace(idempotencyKey) ? null : idempotencyKey.Trim();
        if (idempotencyKey != null && !IsValidIdempotencyKey(idempotencyKey))
        {
            return BadRequest(new { detail = "Mã chống trùng đơn (Idempotency-Key) không hợp lệ." });
        }

        if (GetUserId() is not { } userId)
        {
            return Unauthorized(new { detail = "Phiên làm việc không hợp lệ hoặc đã hết hạn." });
        }

        var result = await _orderService.CreateAsync(userId, dto, idempotencyKey, cancellationToken);
        if (result.Status != ServiceStatus.Ok)
        {
            return Error(result.Status, result.Detail);
        }

        // Gửi lại cùng khóa: trả đơn cũ với 200, đơn mới tạo trả 201
        var (alreadyExisted, order) = result.Value!;
        return alreadyExisted ? Ok(order) : StatusCode(StatusCodes.Status201Created, order);
    }

    public const string IdempotencyHeader = "Idempotency-Key";

    /// <summary>Khóa 8–100 ký tự chữ, số, '-', '_', ':' (web dùng UUID).</summary>
    public static bool IsValidIdempotencyKey(string key) =>
        key.Length is >= 8 and <= 100 && key.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or ':');

    /// <summary>
    /// GET /api/v1/orders
    /// Lấy danh sách lịch sử đơn hàng của người dùng hiện tại
    /// </summary>
    [HttpGet]
    [Authorize]
    public async Task<IActionResult> GetMyOrders(CancellationToken cancellationToken)
    {
        if (GetUserId() is not { } userId)
        {
            return InvalidSession();
        }

        return Ok(await _orderService.ListForUserAsync(userId, cancellationToken));
    }

    /// <summary>
    /// GET /api/v1/orders/admin
    /// Lấy toàn bộ danh sách đơn hàng cho Admin quản lý
    /// </summary>
    [HttpGet("admin")]
    [Authorize(Policy = AuthPolicies.AdminOnly)]
    public async Task<IActionResult> GetAllOrdersForAdmin(
        [FromQuery] string? status,
        [FromQuery] string? search,
        [FromQuery] string? from,
        [FromQuery] string? to,
        CancellationToken cancellationToken)
    {
        var result = await _orderService.ListForAdminAsync(status, search, from, to, cancellationToken);
        return result.Status == ServiceStatus.Ok ? Ok(result.Value) : Error(result.Status, result.Detail);
    }

    /// <summary>
    /// GET /api/v1/orders/{id}
    /// Xem chi tiết một đơn hàng kèm bảo vệ IDOR
    /// </summary>
    [HttpGet("{id}")]
    [Authorize]
    public async Task<IActionResult> GetOrderById(string id, CancellationToken cancellationToken)
    {
        if (GetUserId() is not { } userId)
        {
            return InvalidSession();
        }

        var role = User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("role")?.Value;
        var isAdmin = string.Equals(role, "ADMIN", StringComparison.OrdinalIgnoreCase);

        var result = await _orderService.GetAsync(userId, isAdmin, id, cancellationToken);
        return result.Status == ServiceStatus.Ok ? Ok(result.Value) : Error(result.Status, result.Detail);
    }

    /// <summary>
    /// PATCH /api/v1/orders/{id}/status
    /// Cập nhật trạng thái đơn hàng (Dành riêng cho Quản trị viên)
    /// </summary>
    [HttpPatch("{id}/status")]
    [Authorize(Policy = AuthPolicies.AdminOnly)]
    public async Task<IActionResult> UpdateOrderStatus(
        string id,
        [FromBody] UpdateOrderStatusDto dto,
        CancellationToken cancellationToken)
    {
        var result = await _orderService.UpdateStatusAsync(id, dto.Status, cancellationToken);
        if (result.Status != ServiceStatus.Ok)
        {
            return Error(result.Status, result.Detail);
        }

        var (changed, order) = result.Value!;
        return changed
            ? Ok(order)
            : Ok(new { message = "Trạng thái đơn hàng không thay đổi.", order_id = order.OrderId, order_status = order.OrderStatus });
    }

    /// <summary>
    /// POST /api/v1/orders/{id}/cancel
    /// Người dùng tự hủy đơn của chính mình, chỉ khi đơn còn "Chờ xác nhận" (PENDING).
    /// Đơn không tồn tại hoặc của người khác đều trả 404 (không lộ đơn nào có thật).
    /// </summary>
    [HttpPost("{id}/cancel")]
    [Authorize]
    public async Task<IActionResult> CancelMyOrder(string id, CancellationToken cancellationToken)
    {
        if (GetUserId() is not { } userId)
        {
            return InvalidSession();
        }

        var result = await _orderService.CancelAsync(userId, id, cancellationToken);
        if (result.Status == ServiceStatus.Ok)
        {
            return Ok(result.Value);
        }

        return result.Value == null
            ? Error(result.Status, result.Detail)
            : Conflict(new { detail = result.Detail, order_status = result.Value.OrderStatus });
    }

    private Guid? GetUserId()
    {
        var value = User.FindFirst(ClaimTypes.NameIdentifier)?.Value
                 ?? User.FindFirst("sub")?.Value
                 ?? User.FindFirst("nameid")?.Value;
        return Guid.TryParse(value, out var userId) ? userId : null;
    }

    private IActionResult InvalidSession() => Unauthorized(new { detail = "Phiên làm việc không hợp lệ." });

    private IActionResult Error(ServiceStatus status, string? detail) => status switch
    {
        ServiceStatus.Forbidden => StatusCode(StatusCodes.Status403Forbidden, new { detail }),
        ServiceStatus.NotFound => NotFound(new { detail }),
        ServiceStatus.Conflict => Conflict(new { detail }),
        _ => BadRequest(new { detail })
    };
}
