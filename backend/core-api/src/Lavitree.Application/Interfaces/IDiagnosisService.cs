using Lavitree.Application.Common;
using Lavitree.Application.DTOs;

namespace Lavitree.Application.Interfaces;

public interface IDiagnosisService
{
    /// <param name="image">null khi người dùng không gửi ảnh.</param>
    /// <param name="notes">Ghi chú tùy chọn của nông dân.</param>
    /// <param name="userId">null với khách vãng lai.</param>
    /// <param name="cancellationToken">Hủy khi người dùng ngắt kết nối.</param>
    Task<ServiceResult<DiagnoseResponseDto>> DiagnoseAsync(
        DiagnosisImage? image, string? notes, Guid? userId, CancellationToken cancellationToken);

    Task<DiagnosisHistoryResponseDto> GetHistoryAsync(Guid userId, int page, int pageSize, CancellationToken cancellationToken);

    Task<ServiceResult<DiagnoseResponseDto>> GetHistoryDetailAsync(
        Guid id, Guid userId, bool isAdmin, CancellationToken cancellationToken);

    Task<ServiceResult<RequestExpertResultDto>> RequestExpertAsync(
        Guid id, Guid? userId, bool isAdmin, RequestExpertDto dto, CancellationToken cancellationToken);

    Task<List<EscalationItemDto>> GetEscalationsAsync(
        string? predictedClass, int? expertDiseaseId, string? verdict, CancellationToken cancellationToken);

    Task<ServiceResult<ExpertReviewResultDto>> ReviewAsync(Guid id, ExpertReviewDto dto, CancellationToken cancellationToken);
}
