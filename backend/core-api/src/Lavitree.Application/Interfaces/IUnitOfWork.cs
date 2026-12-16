using Lavitree.Application.Common;

namespace Lavitree.Application.Interfaces;

/// <summary>Lưu mọi thay đổi mà các repository trong cùng một request đã ghi nhận.</summary>
public interface IUnitOfWork
{
    /// <exception cref="ConcurrencyConflictException">Dòng cần ghi đã bị phiên khác sửa.</exception>
    Task<int> SaveChangesAsync(CancellationToken cancellationToken = default);

    Task<IUnitOfWorkTransaction> BeginTransactionAsync(CancellationToken cancellationToken = default);

    /// <summary>Bỏ mọi thay đổi chưa lưu, dùng sau khi hoàn lại giao dịch.</summary>
    void DiscardChanges();
}

/// <summary>Giao dịch tự hoàn lại nếu bị hủy trước khi CommitAsync.</summary>
public interface IUnitOfWorkTransaction : IAsyncDisposable
{
    Task CommitAsync(CancellationToken cancellationToken = default);

    Task RollbackAsync(CancellationToken cancellationToken = default);
}
