namespace Lavitree.Application.Common;

public enum ServiceStatus
{
    Ok,
    Invalid,
    Forbidden,
    NotFound,
    Unprocessable,
    UpstreamUnavailable,
    StorageUnavailable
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
    public static ServiceResult<T> Fail(ServiceStatus status, string? detail = null) => new(status, null, detail);
}
