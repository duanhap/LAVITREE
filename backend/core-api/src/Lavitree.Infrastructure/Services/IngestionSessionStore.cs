using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Microsoft.Extensions.Caching.Memory;

namespace Lavitree.Infrastructure.Services;

/// <summary>Giữ phiên nhập bài trong IMemoryCache của Core, hết hạn sau 1 giờ.</summary>
public sealed class IngestionSessionStore : IIngestionSessionStore
{
    private readonly IMemoryCache _memoryCache;

    public IngestionSessionStore(IMemoryCache memoryCache) => _memoryCache = memoryCache;

    public void Save(CachedIngestionSession session)
    {
        // BUG-35: cache có SizeLimit nên phải khai báo Size; ưu tiên cao để phiên của Admin
        // không bị dọn trước các mục thời tiết khi cache gần đầy
        _memoryCache.Set(session.IngestionId, session, new MemoryCacheEntryOptions
        {
            AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(1),
            Size = 1,
            Priority = CacheItemPriority.High
        });
    }

    public CachedIngestionSession? Find(string ingestionId) =>
        _memoryCache.TryGetValue(ingestionId, out CachedIngestionSession? session) ? session : null;
}
