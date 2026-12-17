using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface IChatSessionRepository
{
    /// <summary>Các phiên chưa xóa của một người, mới nhắn gần nhất trước; chỉ đọc.</summary>
    Task<List<ChatSession>> ListActiveForUserAsync(Guid userId, int take, CancellationToken cancellationToken);

    /// <summary>Phiên của chính người dùng kèm tin nhắn chưa xóa theo thứ tự; chỉ đọc.</summary>
    Task<ChatSession?> GetActiveWithMessagesAsync(string conversationId, Guid userId, CancellationToken cancellationToken);

    /// <summary>Phiên chưa xóa, có theo dõi thay đổi. <paramref name="userId"/> null thì không lọc chủ phiên.</summary>
    Task<ChatSession?> FindActiveTrackedAsync(string conversationId, Guid? userId, CancellationToken cancellationToken);

    /// <summary>Phiên chưa xóa (của bất kỳ ai), chỉ đọc.</summary>
    Task<ChatSession?> FindActiveAsync(string conversationId, CancellationToken cancellationToken);

    /// <summary>Phiên đã xóa thì mã đó không được dùng lại (kể cả bởi người khác).</summary>
    Task<bool> IsDeletedConversationAsync(string conversationId, CancellationToken cancellationToken);

    /// <summary>Khóa theo conversation_id đến hết giao dịch: ghi lượt và xóa phiên không chen nhau.</summary>
    Task LockConversationAsync(string conversationId, CancellationToken cancellationToken);

    /// <summary>Xóa mềm mọi tin nhắn của phiên bằng một câu UPDATE.</summary>
    Task SoftDeleteMessagesAsync(Guid chatSessionId, DateTime nowUtc, CancellationToken cancellationToken);

    /// <summary><paramref name="take"/> tin nhắn chưa xóa gần nhất, xếp lại theo thứ tự cũ đến mới; chỉ đọc.</summary>
    Task<List<ChatMessage>> GetRecentMessagesAsync(Guid chatSessionId, int take, CancellationToken cancellationToken);

    /// <summary>Số thứ tự lớn nhất của tin nhắn trong phiên (tính cả tin đã xóa), 0 nếu chưa có.</summary>
    Task<int> GetMaxSequenceAsync(Guid chatSessionId, CancellationToken cancellationToken);

    void Add(ChatSession session);

    void AddMessage(ChatMessage message);
}
