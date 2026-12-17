using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Persistence.Repositories;

public sealed class ChatSessionRepository : IChatSessionRepository
{
    private readonly LavitreeDbContext _dbContext;

    public ChatSessionRepository(LavitreeDbContext dbContext) => _dbContext = dbContext;

    public Task<List<ChatSession>> ListActiveForUserAsync(Guid userId, int take, CancellationToken cancellationToken) =>
        _dbContext.ChatSessions
            .AsNoTracking()
            .Where(s => !s.IsDeleted && s.UserId == userId)
            .OrderByDescending(s => s.LastMessageAt)
            .Take(take)
            .ToListAsync(cancellationToken);

    public Task<ChatSession?> GetActiveWithMessagesAsync(string conversationId, Guid userId, CancellationToken cancellationToken) =>
        _dbContext.ChatSessions
            .AsNoTracking()
            .Include(s => s.Messages.Where(m => !m.IsDeleted).OrderBy(m => m.SequenceNumber))
            .FirstOrDefaultAsync(
                s => !s.IsDeleted && s.ConversationId == conversationId && s.UserId == userId,
                cancellationToken);

    public Task<ChatSession?> FindActiveTrackedAsync(string conversationId, Guid? userId, CancellationToken cancellationToken) =>
        userId.HasValue
            ? _dbContext.ChatSessions.FirstOrDefaultAsync(
                s => !s.IsDeleted && s.ConversationId == conversationId && s.UserId == userId.Value, cancellationToken)
            : _dbContext.ChatSessions.FirstOrDefaultAsync(
                s => !s.IsDeleted && s.ConversationId == conversationId, cancellationToken);

    public Task<ChatSession?> FindActiveAsync(string conversationId, CancellationToken cancellationToken) =>
        _dbContext.ChatSessions
            .AsNoTracking()
            .FirstOrDefaultAsync(s => !s.IsDeleted && s.ConversationId == conversationId, cancellationToken);

    public Task<bool> IsDeletedConversationAsync(string conversationId, CancellationToken cancellationToken) =>
        _dbContext.ChatSessions.AsNoTracking().AnyAsync(s => s.IsDeleted && s.ConversationId == conversationId, cancellationToken);

    public Task LockConversationAsync(string conversationId, CancellationToken cancellationToken) =>
        _dbContext.Database.ExecuteSqlAsync(
            $"SELECT pg_advisory_xact_lock(hashtextextended({conversationId}, 0))", cancellationToken);

    public Task SoftDeleteMessagesAsync(Guid chatSessionId, DateTime nowUtc, CancellationToken cancellationToken) =>
        _dbContext.ChatMessages
            .Where(m => m.ChatSessionId == chatSessionId && !m.IsDeleted)
            .ExecuteUpdateAsync(set => set
                .SetProperty(m => m.IsDeleted, true)
                .SetProperty(m => m.UpdatedAt, nowUtc), cancellationToken);

    public Task<List<ChatMessage>> GetRecentMessagesAsync(Guid chatSessionId, int take, CancellationToken cancellationToken) =>
        _dbContext.ChatMessages
            .AsNoTracking()
            .Where(m => !m.IsDeleted && m.ChatSessionId == chatSessionId)
            .OrderByDescending(m => m.SequenceNumber)
            .Take(take)
            .OrderBy(m => m.SequenceNumber)
            .ToListAsync(cancellationToken);

    public async Task<int> GetMaxSequenceAsync(Guid chatSessionId, CancellationToken cancellationToken) =>
        await _dbContext.ChatMessages
            .Where(m => m.ChatSessionId == chatSessionId)
            .Select(m => (int?)m.SequenceNumber)
            .MaxAsync(cancellationToken) ?? 0;

    public void Add(ChatSession session) => _dbContext.ChatSessions.Add(session);

    public void AddMessage(ChatMessage message) => _dbContext.ChatMessages.Add(message);
}
