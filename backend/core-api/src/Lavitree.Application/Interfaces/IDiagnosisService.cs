using Lavitree.Application.Common;
using Lavitree.Application.DTOs;

namespace Lavitree.Application.Interfaces;

public interface IDiagnosisService
{
    /// <param name="image">null khi người dùng không gửi ảnh.</param>
    /// <param name="notes">Ghi chú tùy chọn của nông dân.</param>
    /// <param name="userId">null với khách vãng lai.</param>
    /// <param name="harvestDaysLeft">Số ngày còn tới lúc hái, để đánh dấu bước/thuốc vướng thời gian cách ly.</param>
    /// <param name="carePlanId">Kế hoạch chăm vườn muốn gắn ca khám vào (TASK-73).</param>
    /// <param name="cancellationToken">Hủy khi người dùng ngắt kết nối.</param>
    /// <param name="plant">Cây người dùng chọn trước (khóa trong <see cref="PlantHints.Keys"/>); null = để máy tự nhận.</param>
    Task<ServiceResult<DiagnoseResponseDto>> DiagnoseAsync(
        DiagnosisImage? image, string? notes, Guid? userId, int? harvestDaysLeft, Guid? carePlanId, CancellationToken cancellationToken,
        string? plant = null);

    Task<DiagnosisHistoryResponseDto> GetHistoryAsync(Guid userId, int page, int pageSize, CancellationToken cancellationToken);

    Task<ServiceResult<DiagnoseResponseDto>> GetHistoryDetailAsync(
        Guid id, Guid userId, bool isAdmin, int? harvestDaysLeft, CancellationToken cancellationToken);

    /// <summary>Gắn/gỡ kế hoạch và cập nhật tình trạng hồi phục của một ca khám (TASK-73).</summary>
    Task<ServiceResult<DiagnosisRecoveryResultDto>> UpdateRecoveryAsync(
        Guid id, Guid userId, UpdateDiagnosisRecoveryRequestDto dto, CancellationToken cancellationToken);

    Task<ServiceResult<RequestExpertResultDto>> RequestExpertAsync(
        Guid id, Guid? userId, bool isAdmin, RequestExpertDto dto, CancellationToken cancellationToken);

    Task<List<EscalationItemDto>> GetEscalationsAsync(
        string? predictedClass, int? expertDiseaseId, string? verdict, Guid? id, CancellationToken cancellationToken);

    /// <param name="reviewerId">Chuyên gia đang kết luận, để ghi kết luận vào cuộc trao đổi (TASK-71).</param>
    /// <summary>Cách chữa của một mã bệnh và cùng bệnh trên cây khác (người dùng sửa tên cây ở trang kết quả).</summary>
    Task<ServiceResult<ClassGuideDto>> GetClassGuideAsync(string classCode, int? harvestDaysLeft, CancellationToken cancellationToken);

    Task<ServiceResult<ExpertReviewResultDto>> ReviewAsync(Guid id, Guid? reviewerId, ExpertReviewDto dto, CancellationToken cancellationToken);
}
