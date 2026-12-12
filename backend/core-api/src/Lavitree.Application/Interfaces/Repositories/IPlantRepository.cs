using Lavitree.Application.DTOs;

namespace Lavitree.Application.Interfaces.Repositories;

public interface IPlantRepository
{
    Task<List<PlantOptionDto>> GetOptionsAsync(CancellationToken cancellationToken);

    Task<bool> ExistsAsync(int id, CancellationToken cancellationToken);
}
