using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface IFarmerProfileRepository
{
    /// <summary>Hồ sơ nông hộ chưa xóa của một người. <paramref name="tracked"/> true khi sắp sửa hồ sơ.</summary>
    Task<FarmerProfile?> FindActiveAsync(Guid userId, bool tracked, CancellationToken cancellationToken);

    void Add(FarmerProfile profile);
}
