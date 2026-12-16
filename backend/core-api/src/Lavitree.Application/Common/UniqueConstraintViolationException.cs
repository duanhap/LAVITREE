namespace Lavitree.Application.Common;

/// <summary>Lần lưu vi phạm ràng buộc duy nhất của CSDL, ví dụ hai yêu cầu cùng khóa chống trùng chạy song song.</summary>
public sealed class UniqueConstraintViolationException : Exception
{
    public UniqueConstraintViolationException(Exception innerException)
        : base("Dữ liệu trùng với một bản ghi đã có.", innerException)
    {
    }
}
