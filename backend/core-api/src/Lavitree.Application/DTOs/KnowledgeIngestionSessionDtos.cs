namespace Lavitree.Application.DTOs;

/// <summary>Phiên nhập bài báo lưu tạm giữa Bước 1 (dán bài) và Bước 2 (tick chọn đoạn để duyệt).</summary>
public class CachedIngestionSession
{
    public string IngestionId { get; set; } = string.Empty;
    public string ModelClass { get; set; } = string.Empty;
    public string PlantName { get; set; } = string.Empty;
    public string DiseaseName { get; set; } = string.Empty;
    public string SourceUrl { get; set; } = string.Empty;
    public string SourceTitle { get; set; } = string.Empty;
    public string Organization { get; set; } = string.Empty;
    public string? PublishedDate { get; set; }
    public int ArticleLength { get; set; }
    public string ArticleText { get; set; } = string.Empty;
    public List<ParagraphDto> Paragraphs { get; set; } = new();
    public SuggestedMetadataDto? SuggestedMetadata { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Giới hạn trích dẫn nguyên văn cho một bài báo (đọc từ biến môi trường INGEST_*).</summary>
public sealed record KnowledgeIngestionLimits(int MaxChunks, int MaxChunkChars, int MaxRatioPercent, int MinQuotaFloor);

/// <summary>Kết quả Agent cắt bài: null khi Agent bận, lỗi hoặc không trả đoạn nào.</summary>
public sealed record AgentSegmentationResult(List<ParagraphDto>? Segments, AgentSuggestedMetadata? Metadata);

/// <summary>Nhãn Agent gán cho các đoạn đã cắt theo quy tắc; LabelMap rỗng khi Agent không trả lời.</summary>
public sealed record AgentLabelingResult(Dictionary<string, AgentParagraphLabel> LabelMap, AgentSuggestedMetadata? Metadata);
