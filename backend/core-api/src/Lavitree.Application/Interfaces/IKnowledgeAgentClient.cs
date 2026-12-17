using Lavitree.Application.DTOs;

namespace Lavitree.Application.Interfaces;

/// <summary>Các lệnh nội bộ gửi sang agent-service cho kho tri thức. Lỗi mạng không ném ra ngoài.</summary>
public interface IKnowledgeAgentClient
{
    /// <summary>POST /internal/knowledge/segment-article: AI đọc toàn bài và cắt thành các khối tri thức.</summary>
    Task<AgentSegmentationResult> SegmentArticleAsync(string? modelClass, string rawArticleText, string? sourceUrl);

    /// <summary>POST /internal/knowledge/label-paragraphs: AI gán loại nội dung cho các đoạn đã cắt theo quy tắc.</summary>
    Task<AgentLabelingResult> LabelParagraphsAsync(string? modelClass, List<ParagraphDto> paragraphs, string? rawArticleText);

    /// <summary>POST /internal/reindex; trả "accepted" hoặc "failed".</summary>
    Task<string> TriggerReindexAsync(string? sourceId, string action);
}

/// <summary>Đọc giới hạn nhập bài ở mỗi lần gọi để đổi biến môi trường không cần khởi động lại.</summary>
public interface IKnowledgeIngestionSettings
{
    KnowledgeIngestionLimits GetLimits();
}
