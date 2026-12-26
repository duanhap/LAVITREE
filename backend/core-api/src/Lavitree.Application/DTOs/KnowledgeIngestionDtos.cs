using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.DTOs;

public class IngestArticleRequestDto
{
    [JsonPropertyName("model_class")]
    public string? ModelClass { get; set; }

    [Required(ErrorMessage = "Đường dẫn bài viết (source_url) không được để trống.")]
    [Url(ErrorMessage = "Đường dẫn bài viết phải là URL hợp lệ (http:// hoặc https://).")]
    [JsonPropertyName("source_url")]
    public string SourceUrl { get; set; } = string.Empty;

    [MaxLength(500, ErrorMessage = "Tiêu đề không được vượt quá 500 ký tự.")]
    [JsonPropertyName("source_title")]
    public string? SourceTitle { get; set; }

    [MaxLength(255, ErrorMessage = "Tên cơ quan không được vượt quá 255 ký tự.")]
    [JsonPropertyName("organization")]
    public string? Organization { get; set; }

    [JsonPropertyName("published_date")]
    public string? PublishedDate { get; set; }

    [Required(ErrorMessage = "Nội dung bài báo (article_text) không được để trống.")]
    [MaxLength(50000, ErrorMessage = "Văn bản bài báo không được vượt quá 50.000 ký tự.")]
    [JsonPropertyName("article_text")]
    public string ArticleText { get; set; } = string.Empty;
}

public class MentionDto
{
    [JsonPropertyName("text")]
    public string Text { get; set; } = string.Empty;

    [JsonPropertyName("kind")]
    public string Kind { get; set; } = "CHEMICAL"; // CHEMICAL | BIOLOGICAL | SUPPLY | PRACTICE
}

public class ParagraphDto
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("text")]
    public string Text { get; set; } = string.Empty;

    [JsonPropertyName("suggested_unit_type")]
    public string? SuggestedUnitType { get; set; }

    /// <summary>Bệnh AI gợi ý cho riêng đoạn này (một bài có thể gồm nhiều bệnh). Admin vẫn là người chốt.</summary>
    [JsonPropertyName("suggested_model_class")]
    public string? SuggestedModelClass { get; set; }

    [JsonPropertyName("mentions")]
    public List<MentionDto> Mentions { get; set; } = new();
}

public class SuggestedMetadataDto
{
    [JsonPropertyName("model_class")]
    public string? ModelClass { get; set; }

    [JsonPropertyName("source_title")]
    public string? SourceTitle { get; set; }

    [JsonPropertyName("organization")]
    public string? Organization { get; set; }

    [JsonPropertyName("published_date")]
    public string? PublishedDate { get; set; }
}

public class IngestArticleResponseDto
{
    [JsonPropertyName("ingestion_id")]
    public string IngestionId { get; set; } = string.Empty;

    [JsonPropertyName("expires_at")]
    public DateTime ExpiresAt { get; set; }

    [JsonPropertyName("article_length")]
    public int ArticleLength { get; set; }

    [JsonPropertyName("paragraphs")]
    public List<ParagraphDto> Paragraphs { get; set; } = new();

    [JsonPropertyName("suggested_metadata")]
    public SuggestedMetadataDto? SuggestedMetadata { get; set; }

    [JsonPropertyName("ai_suggestion_available")]
    public bool AiSuggestionAvailable { get; set; } = true;

    /// <summary>Số đoạn đã bỏ vì AI viết khác chữ trong bài.</summary>
    [JsonPropertyName("rewritten_dropped_count")]
    public int RewrittenDroppedCount { get; set; }
}

public class CommitSelectionDto
{
    [Required(ErrorMessage = "Mã đoạn (paragraph_id) không được để trống.")]
    [JsonPropertyName("paragraph_id")]
    public string ParagraphId { get; set; } = string.Empty;

    [Required(ErrorMessage = "Loại nội dung (unit_type) không được để trống.")]
    [RegularExpression(@"^(SYMPTOMS|CAUSE_CONDITIONS|PREVENTION|TREATMENT|SUMMARY)$", ErrorMessage = "unit_type phải thuộc: SYMPTOMS, CAUSE_CONDITIONS, PREVENTION, TREATMENT, SUMMARY.")]
    [JsonPropertyName("unit_type")]
    public string UnitType { get; set; } = string.Empty;

    [MaxLength(5000, ErrorMessage = "Nội dung đoạn trích dẫn không được vượt quá 5.000 ký tự.")]
    [JsonPropertyName("custom_text")]
    public string? CustomText { get; set; }

    [JsonPropertyName("mentions")]
    public List<MentionDto>? Mentions { get; set; }

    [JsonPropertyName("model_class")]
    public string? ModelClass { get; set; }
}

public class CommitIngestionRequestDto
{
    [JsonPropertyName("model_class")]
    public string? ModelClass { get; set; }

    [MaxLength(500, ErrorMessage = "Tiêu đề không được vượt quá 500 ký tự.")]
    [JsonPropertyName("source_title")]
    public string? SourceTitle { get; set; }

    [MaxLength(255, ErrorMessage = "Tên cơ quan không được vượt quá 255 ký tự.")]
    [JsonPropertyName("organization")]
    public string? Organization { get; set; }

    [JsonPropertyName("published_date")]
    public string? PublishedDate { get; set; }

    [MaxLength(50, ErrorMessage = "Nguồn bài báo không được vượt quá 50 ký tự.")]
    [JsonPropertyName("source_scope")]
    public string? SourceScope { get; set; }

    [Required(ErrorMessage = "Danh sách đoạn trích không được để trống.")]
    [MinLength(1, ErrorMessage = "Cần chọn ít nhất 1 đoạn trích dẫn.")]
    [MaxLength(30, ErrorMessage = "Mỗi bài chỉ được trích dẫn tối đa 30 đoạn nguyên văn.")]
    [JsonPropertyName("selections")]
    public List<CommitSelectionDto> Selections { get; set; } = new();

    [MaxLength(1000, ErrorMessage = "Ghi chú duyệt không được vượt quá 1000 ký tự.")]
    [JsonPropertyName("reviewer_notes")]
    public string? ReviewerNotes { get; set; }
}

public class CommitIngestionResponseDto
{
    [JsonPropertyName("created_source_ids")]
    public List<string> CreatedSourceIds { get; set; } = new();

    [JsonPropertyName("verbatim_count_for_url")]
    public int VerbatimCountForUrl { get; set; }

    [JsonPropertyName("reindex_status")]
    public string ReindexStatus { get; set; } = "accepted"; // accepted | failed
}

public class ApproveSourceRequestDto
{
    [JsonPropertyName("is_approved")]
    public bool IsApproved { get; set; } = true;

    [MaxLength(1000, ErrorMessage = "Ghi chú không được vượt quá 1000 ký tự.")]
    [JsonPropertyName("reviewer_notes")]
    public string? ReviewerNotes { get; set; }
}

// Sửa thông tin chung của một bài đã lưu (áp cho mọi đoạn cùng URL). Sửa xong các đoạn về "chờ duyệt".
public class UpdateArticleRequestDto
{
    [Required(ErrorMessage = "Thiếu URL bài viết.")]
    [MaxLength(2000)]
    [JsonPropertyName("source_url")]
    public string SourceUrl { get; set; } = string.Empty;

    [JsonPropertyName("model_class")]
    public string? ModelClass { get; set; }

    [MaxLength(500, ErrorMessage = "Tiêu đề không được vượt quá 500 ký tự.")]
    [JsonPropertyName("source_title")]
    public string? SourceTitle { get; set; }

    [MaxLength(300, ErrorMessage = "Cơ quan / tác giả không được vượt quá 300 ký tự.")]
    [JsonPropertyName("organization")]
    public string? Organization { get; set; }

    [MaxLength(50, ErrorMessage = "Ngày / năm xuất bản không được vượt quá 50 ký tự.")]
    [JsonPropertyName("published_date")]
    public string? PublishedDate { get; set; }

    [MaxLength(50, ErrorMessage = "Nguồn bài báo không được vượt quá 50 ký tự.")]
    [JsonPropertyName("source_scope")]
    public string? SourceScope { get; set; }
}

// Sửa một đoạn đã lưu: đoạn nguyên văn chỉ đổi loại nội dung hoặc chuyên mục; đoạn tóm tắt được sửa chữ.
public class UpdateSourceUnitRequestDto
{
    [JsonPropertyName("unit_type")]
    public string? UnitType { get; set; }

    [JsonPropertyName("model_class")]
    public string? ModelClass { get; set; }

    [MaxLength(5000, ErrorMessage = "Đoạn trích dẫn không được vượt quá 5.000 ký tự.")]
    [JsonPropertyName("evidence_text")]
    public string? EvidenceText { get; set; }
}

public class SplitSourceUnitRequestDto
{
    [Required(ErrorMessage = "Danh sách các phần sau khi tách không được rỗng.")]
    [MinLength(2, ErrorMessage = "Cần tách thành ít nhất 2 đoạn.")]
    [JsonPropertyName("parts")]
    public List<string> Parts { get; set; } = new();
}

public class ApproveBatchRequestDto
{
    [Required(ErrorMessage = "Danh sách source_ids không được để trống.")]
    [MinLength(1, ErrorMessage = "Cần ít nhất 1 mã bài viết để duyệt.")]
    [JsonPropertyName("source_ids")]
    public List<Guid> SourceIds { get; set; } = new();

    [JsonPropertyName("is_approved")]
    public bool IsApproved { get; set; } = true;

    [MaxLength(1000, ErrorMessage = "Ghi chú không được vượt quá 1000 ký tự.")]
    [JsonPropertyName("reviewer_notes")]
    public string? ReviewerNotes { get; set; }
}

public class ApproveBatchResponseDto
{
    [JsonPropertyName("approved_count")]
    public int ApprovedCount { get; set; }

    [JsonPropertyName("status")]
    public string Status { get; set; } = "success";

    [JsonPropertyName("reindex_status")]
    public string ReindexStatus { get; set; } = "accepted";

    [JsonPropertyName("updated_at")]
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

// DTO giao tiếp nội bộ với agent-service
public class AgentLabelParagraphsRequest
{
    [JsonPropertyName("model_class")]
    public string? ModelClass { get; set; }

    [JsonPropertyName("paragraphs")]
    public List<AgentParagraphItem> Paragraphs { get; set; } = new();
}

public class AgentParagraphItem
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("text")]
    public string Text { get; set; } = string.Empty;
}

public class AgentSuggestedMetadata
{
    [JsonPropertyName("model_class")]
    public string? ModelClass { get; set; }

    [JsonPropertyName("source_title")]
    public string? SourceTitle { get; set; }

    [JsonPropertyName("organization")]
    public string? Organization { get; set; }

    [JsonPropertyName("published_date")]
    public string? PublishedDate { get; set; }
}

public class AgentLabelParagraphsResponse
{
    [JsonPropertyName("labels")]
    public List<AgentParagraphLabel> Labels { get; set; } = new();

    [JsonPropertyName("metadata")]
    public AgentSuggestedMetadata? Metadata { get; set; }
}

public class AgentSegmentArticleRequest
{
    [JsonPropertyName("article_text")]
    public string ArticleText { get; set; } = string.Empty;

    [JsonPropertyName("model_class")]
    public string? ModelClass { get; set; }

    [JsonPropertyName("source_url")]
    public string? SourceUrl { get; set; }
}

public class AgentSegmentArticleResponse
{
    [JsonPropertyName("segments")]
    public List<AgentSegmentItem> Segments { get; set; } = new();

    [JsonPropertyName("metadata")]
    public AgentSuggestedMetadata? Metadata { get; set; }
}

public class AgentSegmentItem
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("text")]
    public string Text { get; set; } = string.Empty;

    [JsonPropertyName("unit_type")]
    public string UnitType { get; set; } = "SUMMARY";

    [JsonPropertyName("model_class")]
    public string? ModelClass { get; set; }

    [JsonPropertyName("mentions")]
    public List<MentionDto>? Mentions { get; set; }
}

public class AgentParagraphLabel
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("unit_type")]
    public string UnitType { get; set; } = string.Empty;

    [JsonPropertyName("mentions")]
    public List<MentionDto> Mentions { get; set; } = new();
}

public class ProductSuggestionDto
{
    [JsonPropertyName("id")]
    public int Id { get; set; }

    [JsonPropertyName("knowledge_source_id")]
    public Guid KnowledgeSourceId { get; set; }

    [JsonPropertyName("model_class")]
    public string ModelClass { get; set; } = string.Empty;

    [JsonPropertyName("plant_name")]
    public string PlantName { get; set; } = string.Empty;

    [JsonPropertyName("disease_name")]
    public string DiseaseName { get; set; } = string.Empty;

    [JsonPropertyName("mention_text")]
    public string MentionText { get; set; } = string.Empty;

    [JsonPropertyName("kind")]
    public string Kind { get; set; } = "CHEMICAL"; // CHEMICAL | BIOLOGICAL | SUPPLY | PRACTICE

    [JsonPropertyName("status")]
    public string Status { get; set; } = "PENDING"; // PENDING | ADDED | LINKED | DISMISSED

    [JsonPropertyName("product_id")]
    public int? ProductId { get; set; }

    [JsonPropertyName("product_name")]
    public string? ProductName { get; set; }

    [JsonPropertyName("evidence_text")]
    public string? EvidenceText { get; set; }

    [JsonPropertyName("source_url")]
    public string? SourceUrl { get; set; }

    [JsonPropertyName("source_title")]
    public string? SourceTitle { get; set; }

    [JsonPropertyName("created_at")]
    public DateTime CreatedAt { get; set; }

    [JsonPropertyName("resolved_at")]
    public DateTime? ResolvedAt { get; set; }
}

public class LinkProductSuggestionRequestDto
{
    [Required]
    [JsonPropertyName("product_id")]
    public int ProductId { get; set; }

    [JsonPropertyName("dosage_instruction")]
    public string? DosageInstruction { get; set; }

    [JsonPropertyName("usage_profile")]
    public UsageProfile? UsageProfile { get; set; }

    [JsonPropertyName("source_url")]
    public string? SourceUrl { get; set; }
}

public class CreateProductRequestDto
{
    [Required(ErrorMessage = "Tên sản phẩm không được để trống.")]
    [MaxLength(200)]
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("active_ingredient")]
    public string? ActiveIngredient { get; set; }

    [JsonPropertyName("image_url")]
    public string? ImageUrl { get; set; }

    [Required]
    [JsonPropertyName("medicine_type")]
    public string MedicineType { get; set; } = "Hóa học"; // "Hóa học" | "Sinh học" | "Vật tư canh tác"

    [Required]
    [Range(typeof(decimal), "0", "1000000000", ErrorMessage = "Giá bán phải từ 0 đến 1.000.000.000 đồng.")]
    [JsonPropertyName("price")]
    public decimal Price { get; set; }

    [MaxLength(50)]
    [JsonPropertyName("unit")]
    public string? Unit { get; set; } = "Chai";

    [JsonPropertyName("dosage_instruction")]
    public string DosageInstruction { get; set; } = "Theo hướng dẫn trên nhãn";

    [JsonPropertyName("phi_days")]
    public int? PhiDays { get; set; }

    [JsonPropertyName("stock_quantity")]
    public int StockQuantity { get; set; } = 100;

    [JsonPropertyName("availability")]
    public string Availability { get; set; } = "IN_STOCK"; // IN_STOCK | OUT_OF_STOCK | NOT_SOLD

    [JsonPropertyName("info_source_url")]
    public string? InfoSourceUrl { get; set; }

    [JsonPropertyName("target_disease_code")]
    public string? TargetDiseaseCode { get; set; }

    /// <summary>Nhiều bệnh hại mục tiêu (ClassCode); gộp chung với target_disease_code.</summary>
    [JsonPropertyName("target_diseases")]
    public List<string>? TargetDiseases { get; set; }

    [JsonPropertyName("suggestion_id")]
    public int? SuggestionId { get; set; }

    [JsonPropertyName("is_allowed")]
    public bool IsAllowed { get; set; } = false;

    /// <summary>Phiếu cách dùng có cấu trúc (TASK-18); null hoặc phiếu rỗng = không lưu.</summary>
    [JsonPropertyName("usage_profile")]
    public Lavitree.Domain.Entities.UsageProfile? UsageProfile { get; set; }

    /// <summary>
    /// TASK-29: liều trên cây của gợi ý (form "Tạo SP" từ vật tư gợi ý). Khi mọi bệnh được gắn thuộc MỘT cây,
    /// server lưu thêm thành liều chung của cây đó trong ProductUsageRules. Nhiều cây → bỏ qua (không biết liều của cây nào).
    /// </summary>
    [JsonPropertyName("plant_usage")]
    public PlantUsageInputDto? PlantUsage { get; set; }
}

/// <summary>Danh sách bệnh mà thuốc này trị, chuyên gia chọn.</summary>
public class SetProductDiseasesDto
{
    [JsonPropertyName("target_diseases")]
    public List<string>? TargetDiseases { get; set; }
}

public class PlantUsageInputDto
{
    /// <summary>TASK-31: mã bệnh của gợi ý (vd Tomato___Late_blight) để xác định cây; không có thì lấy cây chung của các bệnh được gắn.</summary>
    [JsonPropertyName("class_code")]
    public string? ClassCode { get; set; }

    [JsonPropertyName("dosage_instruction")]
    public string? DosageInstruction { get; set; }

    [JsonPropertyName("usage_profile")]
    public Lavitree.Domain.Entities.UsageProfile? UsageProfile { get; set; }

    [JsonPropertyName("source_url")]
    public string? SourceUrl { get; set; }
}

public class AgentReindexRequest
{
    [JsonPropertyName("source_id")]
    public string? SourceId { get; set; }

    [JsonPropertyName("action")]
    public string Action { get; set; } = "approve"; // approve | unapprove | delete | manual
}

/// <summary>TASK-18-R4: kiểm tra câu trích nguyên văn có trong trang nguồn không.</summary>
public class VerifyQuotesRequestDto
{
    [Required]
    [JsonPropertyName("items")]
    public List<VerifyQuoteItemDto> Items { get; set; } = new();
}

public class VerifyQuoteItemDto
{
    [Required]
    [MaxLength(1000)]
    [JsonPropertyName("url")]
    public string Url { get; set; } = string.Empty;

    [MaxLength(1000)]
    [JsonPropertyName("quote")]
    public string? Quote { get; set; }
}

public class VerifyQuoteResultDto
{
    [JsonPropertyName("url")]
    public string Url { get; set; } = string.Empty;

    [JsonPropertyName("quote")]
    public string? Quote { get; set; }

    /// <summary>FOUND | PARTIAL | NOT_FOUND | NO_QUOTE (trang mở được, không có câu trích) | FETCH_FAILED | INVALID_URL</summary>
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    [JsonPropertyName("score")]
    public double Score { get; set; }

    [JsonPropertyName("page_snippet")]
    public string? PageSnippet { get; set; }

    [JsonPropertyName("missing_numbers")]
    public List<string> MissingNumbers { get; set; } = new();

    [JsonPropertyName("detail")]
    public string? Detail { get; set; }
}

public class FetchUrlRequestDto
{
    [Required(ErrorMessage = "Vui lòng nhập đường dẫn URL bài viết.")]
    [Url(ErrorMessage = "Đường dẫn bài viết phải là URL hợp lệ (http:// hoặc https://).")]
    [JsonPropertyName("url")]
    public string Url { get; set; } = string.Empty;
}

public class FetchUrlResponseDto
{
    [JsonPropertyName("url")]
    public string Url { get; set; } = string.Empty;

    [JsonPropertyName("html")]
    public string Html { get; set; } = string.Empty;
}
