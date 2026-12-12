namespace Lavitree.Application.Common;

/// <summary>Dữ liệu vừa bị phiên khác sửa sau khi được đọc (phiên bản xmin không khớp).</summary>
public sealed class ConcurrencyConflictException : Exception
{
    public ConcurrencyConflictException(Exception innerException)
        : base("Dữ liệu vừa được cập nhật bởi một phiên khác.", innerException)
    {
    }
}
