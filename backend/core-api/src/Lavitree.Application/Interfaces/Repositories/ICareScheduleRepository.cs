using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface ICareScheduleRepository
{
    Task<CareSchedulePreference?> GetPreferenceAsync(Guid userId, CancellationToken cancellationToken);

    /// <summary>Cài đặt được theo dõi để sửa.</summary>
    Task<CareSchedulePreference?> FindPreferenceAsync(Guid userId, CancellationToken cancellationToken);

    void AddPreference(CareSchedulePreference preference);

    Task<List<CareScheduleBusyDate>> GetBusyDatesAsync(Guid userId, DateOnly from, CancellationToken cancellationToken);

    /// <summary>Thay toàn bộ ngày bận của người dùng, kể cả ngày đã qua.</summary>
    Task ReplaceBusyDatesAsync(
        Guid userId, IReadOnlyCollection<CareScheduleBusyDate> busyDates, CancellationToken cancellationToken);
}
