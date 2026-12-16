using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface IDiseaseRepository
{
    /// <summary>Bệnh kèm cây, phác đồ (theo thứ tự bước) và vật tư.</summary>
    Task<Disease?> GetWithTreatmentAsync(string classCode, CancellationToken cancellationToken);

    Task<Dictionary<string, string>> GetNamesByClassCodesAsync(IReadOnlyCollection<string> classCodes, CancellationToken cancellationToken);

    Task<string?> GetNameByClassCodeAsync(string classCode, CancellationToken cancellationToken);

    /// <summary>Bệnh chỉ đọc, chưa bị xóa, không kèm bảng liên quan.</summary>
    Task<Disease?> GetActiveAsync(string classCode, CancellationToken cancellationToken);

    /// <summary>Mọi bệnh chưa bị xóa, chỉ đọc, xếp theo mã bệnh, không kèm bảng liên quan.</summary>
    Task<List<Disease>> ListActiveAsync(CancellationToken cancellationToken);

    Task<bool> ExistsAsync(int id, CancellationToken cancellationToken);

    /// <summary>Tên tiếng Việt của bệnh theo mã số, null nếu không có.</summary>
    Task<string?> GetNameByIdAsync(int id, CancellationToken cancellationToken);
}
