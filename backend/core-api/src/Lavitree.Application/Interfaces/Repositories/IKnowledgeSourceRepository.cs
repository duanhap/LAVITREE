using Lavitree.Application.DTOs;

namespace Lavitree.Application.Interfaces.Repositories;

public interface IKnowledgeSourceRepository
{
    /// <summary>Các nguồn mới nhất đã được duyệt thủ công của một lớp bệnh.</summary>
    Task<List<VerifiedSourceDto>> GetApprovedSourcesAsync(string classCode, int take, CancellationToken cancellationToken);
}
