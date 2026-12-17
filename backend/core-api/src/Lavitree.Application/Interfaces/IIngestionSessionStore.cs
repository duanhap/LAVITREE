using Lavitree.Application.DTOs;

namespace Lavitree.Application.Interfaces;

/// <summary>Nơi giữ phiên nhập bài tạm thời (bộ nhớ đệm của Core), hết hạn sau 1 giờ.</summary>
public interface IIngestionSessionStore
{
    void Save(CachedIngestionSession session);

    CachedIngestionSession? Find(string ingestionId);
}
