namespace Lavitree.Application.Interfaces;

/// <summary>Lưu mọi thay đổi mà các repository trong cùng một request đã ghi nhận.</summary>
public interface IUnitOfWork
{
    Task<int> SaveChangesAsync(CancellationToken cancellationToken = default);
}
