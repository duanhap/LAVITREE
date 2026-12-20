using Lavitree.Application.Common;
using Lavitree.Application.DTOs;

namespace Lavitree.Application.Interfaces;

/// <summary>Nghiệp vụ kế hoạch chăm vườn: kế hoạch, bước, đề xuất của tác tử, hoàn tác và lập lịch.</summary>
public interface ICarePlanService
{
    Task<List<PlantOptionDto>> ListPlantsAsync(CancellationToken ct);

    Task<List<CarePlanResponse>> ListForUserAsync(Guid userId, string? statusFilter, CancellationToken ct);

    Task<CarePlanResponse?> GetByIdForUserAsync(Guid userId, Guid planId, CancellationToken ct);

    Task<CarePlanResponse> CreateAsync(Guid userId, CreateCarePlanRequest req, CancellationToken ct);

    /// <summary>null khi không tìm thấy kế hoạch của người dùng (áp dụng cho mọi hàm trả về kiểu có thể null).</summary>
    Task<CarePlanResponse?> UpdateAsync(Guid userId, Guid planId, UpdateCarePlanRequest req, CancellationToken ct);

    Task<bool> SoftDeleteAsync(Guid userId, Guid planId, CancellationToken ct);

    Task<CarePlanResponse?> AddStepAsync(Guid userId, Guid planId, CreateCarePlanStepRequest req, CancellationToken ct);

    Task<CarePlanResponse?> UpdateStepAsync(Guid userId, Guid planId, Guid stepId, UpdateCarePlanStepRequest req, CancellationToken ct);

    Task<CarePlanResponse?> DeleteStepAsync(Guid userId, Guid planId, Guid stepId, CancellationToken ct);

    Task<List<CarePlanSummaryResponse>> ListSummariesForUserAsync(Guid userId, string? statusFilter, CancellationToken ct);

    /// <summary>Tác tử ghi thẳng các thay đổi ít rủi ro; thay đổi khác phải qua đề xuất.</summary>
    Task<AgentCarePlanEditResponse?> ApplyAgentDirectEditsAsync(Guid userId, Guid planId, AgentCarePlanEditRequest req, CancellationToken ct);

    /// <summary>Tác tử tạo đề xuất; quy tắc an toàn được kiểm tra ngay lúc tạo.</summary>
    Task<CarePlanProposalResponse?> CreateProposalAsync(Guid userId, CreateCarePlanProposalRequest req, CancellationToken ct);

    Task<List<CarePlanProposalResponse>> ListProposalsForUserAsync(Guid userId, string? statusFilter, CancellationToken ct);

    /// <summary>Người dùng áp dụng đề xuất: thành công toàn bộ hoặc không thay đổi gì.</summary>
    Task<ApplyCarePlanProposalResponse?> ApplyProposalAsync(Guid userId, Guid proposalId, CancellationToken ct);

    Task<CarePlanProposalResponse?> DismissProposalAsync(Guid userId, Guid proposalId, CancellationToken ct);

    Task<List<CarePlanRevisionResponse>?> ListRevisionsForPlanAsync(Guid userId, Guid planId, CancellationToken ct);

    Task<ServiceResult<UndoCarePlanRevisionResponse>> UndoRevisionAsync(Guid userId, Guid planId, Guid revisionId, CancellationToken ct);

    Task<CareSchedulePreferencesDto> GetSchedulePreferencesAsync(Guid userId, CancellationToken ct);

    Task<CareSchedulePreferencesDto> SaveSchedulePreferencesAsync(Guid userId, CareSchedulePreferencesDto req, CancellationToken ct);

    /// <summary>Tính lịch gợi ý, không ghi dữ liệu.</summary>
    Task<SchedulePreviewResponse?> PreviewScheduleAsync(Guid userId, Guid planId, SchedulePreviewRequest req, CancellationToken ct);

    Task<ScheduleApplyResponse?> ApplyScheduleAsync(Guid userId, Guid planId, ScheduleApplyRequest req, CancellationToken ct);

    Task<InternalScheduleProposalResponse?> CreateScheduleProposalAsync(Guid userId, Guid planId, InternalScheduleProposalRequest req, CancellationToken ct);

    /// <summary>TASK-73: dòng thời gian hồi phục của kế hoạch; null nếu không phải của người dùng.</summary>
    Task<CarePlanTimelineResponse?> GetTimelineAsync(Guid userId, Guid planId, CancellationToken ct);

    /// <summary>TASK-70: lịch chung các kế hoạch đang chạy kèm dự báo theo buổi; null nếu <paramref name="planId"/> không phải của người dùng.</summary>
    Task<CarePlanCalendarResponse?> GetCalendarAsync(
        Guid userId, DateOnly from, DateOnly to, Guid? planId, CancellationToken ct, string? weatherLocation = null, bool includeOverdue = false);

    /// <summary>Thời tiết buổi sáng / chiều cho lịch tuần của một kế hoạch; null nếu không phải của người dùng.</summary>
    Task<PlanWeatherSlotsResponse?> GetPlanWeatherAsync(Guid userId, Guid planId, CancellationToken ct);

    /// <summary>TASK-69: kiểm tra lại mưa cho bước phun sắp tới. <paramref name="onlyUserId"/> null = mọi người; write false = chỉ tính.</summary>
    Task<RainRecheckRunResponse> RunRainRecheckAsync(Guid? onlyUserId, bool write, CancellationToken ct);

    /// <summary>TASK-69: thẻ dời vì mưa đang chờ của người dùng.</summary>
    Task<List<RainRecheckPendingDto>> ListPendingRainRechecksAsync(Guid userId, CancellationToken ct);
}
