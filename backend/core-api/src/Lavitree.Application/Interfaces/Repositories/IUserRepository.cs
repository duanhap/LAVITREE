namespace Lavitree.Application.Interfaces.Repositories;

/// <summary>Đọc thông tin người dùng mà các nghiệp vụ khác cần (chưa gồm đăng nhập, đăng ký).</summary>
public interface IUserRepository
{
    /// <summary>Họ tên người dùng, null nếu không có.</summary>
    Task<string?> GetFullNameAsync(Guid userId, CancellationToken cancellationToken);

    /// <summary>Tài khoản tồn tại và chưa bị xóa.</summary>
    Task<bool> ExistsActiveAsync(Guid userId, CancellationToken cancellationToken);
}
