namespace Lavitree.Application.Common;

public enum ServiceStatus
{
    Ok,
    Invalid,
    Forbidden,
    NotFound,
    Conflict,
    Unprocessable,
    UpstreamUnavailable,
    StorageUnavailable,
    /// <summary>Dữ liệu tạm đã hết hạn (HTTP 410), ví dụ phiên nhập bài báo.</summary>
    Gone
}

/// <summary>Kết quả của tầng Service, không phụ thuộc HTTP. Controller đổi Status thành mã HTTP.</summary>
public sealed class ServiceResult<T> where T : class
{
    private ServiceResult(ServiceStatus status, T? value, string? detail)
    {
        Status = status;
        Value = value;
        Detail = detail;
    }

    public ServiceStatus Status { get; }
    public T? Value { get; }
    public string? Detail { get; }

    public static ServiceResult<T> Ok(T value) => new(ServiceStatus.Ok, value, null);

    /// <param name="status">Loại lỗi.</param>
    /// <param name="detail">Thông báo cho người dùng.</param>
    /// <param name="value">Dữ liệu hiện tại kèm theo lỗi, ví dụ đơn hàng không còn hủy được.</param>
    public static ServiceResult<T> Fail(ServiceStatus status, string? detail = null, T? value = null) => new(status, value, detail);
}
