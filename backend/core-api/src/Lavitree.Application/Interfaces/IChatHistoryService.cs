using Lavitree.Application.Common;
using Lavitree.Application.DTOs;

namespace Lavitree.Application.Interfaces;

/// <summary>TASK-14: lịch sử chat Lavi và hồ sơ nông hộ. Mọi hàm của người dùng đều lọc theo chủ tài khoản (chống IDOR).</summary>
public interface IChatHistoryService
{
    Task<ChatSessionListDto> ListSessionsAsync(Guid userId, int limit, CancellationToken cancellationToken);

    Task<ServiceResult<ChatSessionDetailDto>> GetSessionAsync(Guid userId, string conversationId, CancellationToken cancellationToken);

    /// <summary>Xóa mềm phiên và mọi tin nhắn trong một giao dịch, giữ khóa theo conversation_id.</summary>
    Task<ServiceResult<DeletedChatSessionDto>> DeleteSessionAsync(Guid userId, string conversationId, CancellationToken cancellationToken);

    Task<FarmerProfileDto> GetProfileAsync(Guid userId, CancellationToken cancellationToken);

    Task<FarmerProfileDto> UpsertProfileAsync(Guid userId, UpsertFarmerProfileDto payload, CancellationToken cancellationToken);

    /// <summary>agent-service đọc phiên và các tin nhắn gần nhất; phiên đã xóa trả Gone.</summary>
    Task<ServiceResult<InternalChatSessionDto>> GetSessionForAgentAsync(
        string conversationId, Guid? userId, int recentMessages, CancellationToken cancellationToken);

    /// <summary>agent-service ghi một lượt hỏi đáp (tạo phiên nếu chưa có) trong một giao dịch.</summary>
    Task<ServiceResult<AppendTurnResultDto>> AppendTurnAsync(
        string conversationId, InternalAppendTurnDto payload, CancellationToken cancellationToken);

    Task<FarmerDiagnosisHistoryDto> GetDiagnosisHistoryAsync(Guid userId, int limit, CancellationToken cancellationToken);

    Task<InternalFarmerProfileDto> GetProfileForAgentAsync(Guid userId, CancellationToken cancellationToken);
}
