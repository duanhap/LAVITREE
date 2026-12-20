using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces;

/// <summary>
/// TASK-71: cuộc trao đổi hai chiều với chuyên gia trên từng ca. Dùng chung phiên làm việc (DbContext) với IUnitOfWork,
/// nên tin nhắn thêm bằng Append được lưu cùng lần SaveChanges của nghiệp vụ gọi nó.
/// </summary>
public interface IExpertThreadService
{
    /// <summary>Cuộc trao đổi của ca khám, tạo mới nếu ca đã gửi chuyên gia mà chưa có; null nếu ca chưa gửi.</summary>
    Task<ExpertThread?> ForDiagnosisAsync(Guid diagnosisId, CancellationToken ct);

    /// <summary>Thêm một dòng và đổi trạng thái; người gọi tự lưu.</summary>
    ExpertThreadMessage Append(
        ExpertThread thread, Guid senderId, string senderName, string senderRole, string kind, string body,
        string? imageUrl = null, string? clientId = null, long? replyToId = null);
}
