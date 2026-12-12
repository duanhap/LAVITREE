using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface IDiseaseRepository
{
    /// <summary>Bệnh kèm cây, phác đồ (theo thứ tự bước) và vật tư.</summary>
    Task<Disease?> GetWithTreatmentAsync(string classCode, CancellationToken cancellationToken);

    Task<Dictionary<string, string>> GetNamesByClassCodesAsync(IReadOnlyCollection<string> classCodes, CancellationToken cancellationToken);

    Task<string?> GetNameByClassCodeAsync(string classCode, CancellationToken cancellationToken);

    Task<bool> ExistsAsync(int id, CancellationToken cancellationToken);
}
