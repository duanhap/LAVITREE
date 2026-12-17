using Lavitree.Application.DTOs;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface IKnowledgeSourceRepository
{
    /// <summary>Các nguồn mới nhất đã được duyệt thủ công của một lớp bệnh.</summary>
    Task<List<VerifiedSourceDto>> GetApprovedSourcesAsync(string classCode, int take, CancellationToken cancellationToken);

    /// <summary>Mọi đoạn nguyên văn chưa xóa, có theo dõi thay đổi. Lọc theo URL chuẩn hoá ở phía gọi vì URL cũ có thể chưa chuẩn hoá.</summary>
    Task<List<KnowledgeSource>> GetActiveVerbatimAsync(CancellationToken cancellationToken);

    void AddRange(IEnumerable<KnowledgeSource> sources);
}
