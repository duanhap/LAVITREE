using System;
using Lavitree.Domain.Common;

namespace Lavitree.Domain.Entities;

/// <summary>
/// Tin nhắn thuộc một phiên hội thoại bền vững (TASK-14 Persistent STM).
/// </summary>
public class ChatMessage : BaseEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid ChatSessionId { get; set; }
    public ChatSession ChatSession { get; set; } = null!;

    /// <summary>Vai trò người gửi: "user" hoặc "assistant".</summary>
    public string Role { get; set; } = "user";

    public string Content { get; set; } = string.Empty;

    /// <summary>JSON lưu citations, reference_images, suggested_products, trace_id, guardrail_triggered cho UI Web.</summary>
    public string? MetadataJson { get; set; }

    public int SequenceNumber { get; set; }
}
