using System;
using System.Collections.Generic;
using Lavitree.Domain.Common;

namespace Lavitree.Domain.Entities;

/// <summary>
/// TASK-71 phần 2: cuộc trao đổi giữa nông dân và chuyên gia về MỘT ca khám ảnh hoặc MỘT câu trả lời của Lavi.
/// Hai loại ca dùng chung bảng này và bảng tin nhắn.
/// </summary>
public class ExpertThread : BaseEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();

    /// <summary>Nông dân chủ ca.</summary>
    public Guid UserId { get; set; }
    public User User { get; set; } = null!;

    // Đúng một trong hai có giá trị (CK_ExpertThreads_OneCase)
    public Guid? DiagnosisRecordId { get; set; }
    public DiagnosisRecord? DiagnosisRecord { get; set; }
    public Guid? PlanApprovalId { get; set; }
    public ChatPlanApproval? PlanApproval { get; set; }

    /// <summary>WAITING | DISCUSSING | CLOSED (xem ExpertThreadRules).</summary>
    public string Status { get; set; } = "WAITING";

    public DateTime LastActivityAt { get; set; } = DateTime.UtcNow;

    // Mốc đã đọc lưu ở máy chủ để đổi máy vẫn đúng
    public DateTime? FarmerLastReadAt { get; set; }
    public DateTime? ExpertLastReadAt { get; set; }

    /// <summary>Chuyên gia đang xử lý ca (bấm "Nhận ca" hoặc trả lời đầu tiên). Null = chưa ai nhận.</summary>
    public Guid? AssignedExpertId { get; set; }
    public User? AssignedExpert { get; set; }
    public DateTime? AssignedAt { get; set; }

    public ICollection<ExpertThreadMessage> Messages { get; set; } = new List<ExpertThreadMessage>();
}

/// <summary>Một dòng trong cuộc trao đổi. Chỉ thêm, không sửa, không xóa: mọi kết luận cũ đều còn.</summary>
public class ExpertThreadMessage
{
    public long Id { get; set; }

    public Guid ThreadId { get; set; }
    public ExpertThread Thread { get; set; } = null!;

    public Guid? SenderUserId { get; set; }
    public User? SenderUser { get; set; }
    public string SenderName { get; set; } = string.Empty;

    /// <summary>FARMER | EXPERT</summary>
    public string SenderRole { get; set; } = "FARMER";

    /// <summary>TEXT | CONCLUSION | REOPENED</summary>
    public string Kind { get; set; } = "TEXT";

    public string Body { get; set; } = string.Empty;
    public string? ImageUrl { get; set; }

    /// <summary>Mã do web sinh cho mỗi lần bấm gửi: gửi lại vì mạng chập chờn không tạo tin thứ hai.</summary>
    public string? ClientId { get; set; }

    /// <summary>Tin được trả lời (trích dẫn), luôn cùng một ca. Null = nhắn thường. Tin không bao giờ bị xóa nên không cần khóa ngoại.</summary>
    public long? ReplyToId { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
