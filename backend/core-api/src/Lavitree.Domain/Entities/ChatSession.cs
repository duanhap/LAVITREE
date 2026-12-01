using System;
using System.Collections.Generic;
using Lavitree.Domain.Common;

namespace Lavitree.Domain.Entities;

/// <summary>
/// Phiên hội thoại bền vững giữa Nông dân và Trợ lý Lavi (TASK-14 Persistent STM).
/// </summary>
public class ChatSession : BaseEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();

    /// <summary>Mã conversation_id đồng bộ với Agent Service (vd: conv-a1b2c3d4e5f6).</summary>
    public string ConversationId { get; set; } = string.Empty;

    public Guid UserId { get; set; }
    public User User { get; set; } = null!;

    public string Title { get; set; } = "Cuộc trò chuyện mới";

    /// <summary>Bản tóm tắt ngữ cảnh có cấu trúc sau Context Compaction (giữ bệnh, PHI, thuốc đã tư vấn).</summary>
    public string? Summary { get; set; }

    public string? DiseaseCode { get; set; }
    public string? Location { get; set; }
    public int? HarvestDaysLeft { get; set; }

    public int TurnCount { get; set; } = 0;
    public DateTime LastMessageAt { get; set; } = DateTime.UtcNow;

    public ICollection<ChatMessage> Messages { get; set; } = new List<ChatMessage>();
}
