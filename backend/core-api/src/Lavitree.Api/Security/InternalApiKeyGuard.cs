using System.Security.Cryptography;
using System.Text;
using Lavitree.Application.Common;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Lavitree.Api.Security;

/// <summary>
/// Kiểm tra header X-Internal-Key cho các route /api/v1/internal/* (agent-service gọi Core trong mạng Docker).
/// Fail-closed: chưa cấu hình INTERNAL_API_SECRET thì từ chối (503). So sánh hằng thời gian.
/// Dùng chung cho mọi Controller để không sao chép logic bảo mật.
/// </summary>
public static class InternalApiKeyGuard
{
    public const string HeaderName = "X-Internal-Key";

    /// <returns>null nếu hợp lệ; ngược lại là kết quả lỗi cần trả về ngay.</returns>
    public static IActionResult? Validate(
        HttpRequest request,
        IConfiguration configuration,
        ILogger logger,
        string logTag)
    {
        var expected = Environment.GetEnvironmentVariable("INTERNAL_API_SECRET")
            ?? configuration["INTERNAL_API_SECRET"];
        if (string.IsNullOrWhiteSpace(expected))
        {
            logger.LogError("[{LogTag}] INTERNAL_API_SECRET is not configured. Rejecting internal request (fail-closed).", logTag);
            return new ObjectResult(new { detail = "Internal authentication secret is not configured." })
            {
                StatusCode = StatusCodes.Status503ServiceUnavailable
            };
        }

        if (!request.Headers.TryGetValue(HeaderName, out var providedValues))
        {
            return new UnauthorizedObjectResult(new { detail = "Missing X-Internal-Key header." });
        }

        var expectedBytes = Encoding.UTF8.GetBytes(expected);
        var providedBytes = Encoding.UTF8.GetBytes(providedValues.ToString());
        if (expectedBytes.Length != providedBytes.Length
            || !CryptographicOperations.FixedTimeEquals(expectedBytes, providedBytes))
        {
            return new UnauthorizedObjectResult(new { detail = "Invalid X-Internal-Key." });
        }

        return null;
    }
}

/// <summary>
/// Đổi ConcurrencyConflictException (tầng Service) và DbUpdateConcurrencyException (controller chưa tách tầng) (xmin không khớp: dữ liệu vừa bị sửa ở tab/phiên khác) thành 409 Conflict
/// thay vì 500. Gắn ở mức Controller để mọi action ghi đều được bảo vệ.
/// </summary>
public sealed class ConcurrencyConflictFilterAttribute : ExceptionFilterAttribute
{
    public override void OnException(ExceptionContext context)
    {
        if (context.Exception is ConcurrencyConflictException or DbUpdateConcurrencyException)
        {
            context.Result = new ConflictObjectResult(new
            {
                detail = "Dữ liệu vừa được cập nhật ở cửa sổ khác. Vui lòng tải lại trước khi lưu."
            });
            context.ExceptionHandled = true;
        }
    }
}
