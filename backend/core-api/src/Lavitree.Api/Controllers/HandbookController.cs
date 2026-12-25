using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Lavitree.Api.Security;
using Lavitree.Domain.Entities;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Services;
using Lavitree.Infrastructure.Persistence;
using Lavitree.Infrastructure.Services;

namespace Lavitree.Api.Controllers;

[ApiController]
[Route("api/v1/handbook")]
public class HandbookController : ControllerBase
{
    private readonly LavitreeDbContext _dbContext;
    private readonly ILogger<HandbookController> _logger;

    private readonly HandbookKnowledgeSync _sync;
    private readonly IKnowledgeAgentClient _agent;

    public HandbookController(LavitreeDbContext dbContext, ILogger<HandbookController> logger, HandbookKnowledgeSync sync, IKnowledgeAgentClient agent)
    {
        _dbContext = dbContext;
        _logger = logger;
        _sync = sync;
        _agent = agent;
    }

    /// <summary>
    /// API công khai lấy bài cẩm nang chuẩn biên tập theo mã bệnh AI.
    /// Nếu bài chưa có hoặc đang là bản nháp (DRAFT), trả về is_fallback = true để giao diện ghép tự động.
    /// </summary>
    [HttpGet("articles/{classCode}")]
    public async Task<IActionResult> GetPublicArticle(string classCode)
    {
        if (string.IsNullOrWhiteSpace(classCode))
        {
            return BadRequest(new { detail = "Mã lớp bệnh (classCode) không được để trống." });
        }

        var decoded = Uri.UnescapeDataString(classCode.Trim());
        var article = await _dbContext.HandbookDiseases
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.ClassCode == decoded);

        if (article == null || article.Status == "DRAFT")
        {
            return Ok(new
            {
                is_fallback = true,
                class_code = decoded,
                message = "Chưa có bài cẩm nang được xuất bản, hiển thị nội dung ghép tự động."
            });
        }

        return Ok(new
        {
            is_fallback = false,
            id = article.Id,
            disease_id = article.DiseaseId,
            class_code = article.ClassCode,
            title = article.Title,
            summary = article.Summary,
            content_markdown = article.ContentMarkdown,
            author_name = article.AuthorName,
            faq_json = article.FaqJson,
            status = article.Status,
            review_reason = article.ReviewReason,
            published_at = article.PublishedAt,
            last_reviewed_at = article.LastReviewedAt,
            updated_at = article.UpdatedAt
        });
    }

    /// <summary>
    /// API Admin: Lấy chi tiết bài cẩm nang để biên tập (kể cả DRAFT), kèm danh sách đoạn trích nguồn đã duyệt.
    /// </summary>
    [HttpGet("admin/articles/{classCode}")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> GetAdminArticle(string classCode)
    {
        if (string.IsNullOrWhiteSpace(classCode))
        {
            return BadRequest(new { detail = "Mã lớp bệnh không được để trống." });
        }

        var decoded = Uri.UnescapeDataString(classCode.Trim());
        var disease = await _dbContext.Diseases
            .Include(d => d.Plant)
            .AsNoTracking()
            .FirstOrDefaultAsync(d => d.ClassCode == decoded);

        if (disease == null)
        {
            return NotFound(new { detail = $"Không tìm thấy bệnh có mã '{decoded}'." });
        }

        var article = await _dbContext.HandbookDiseases
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.ClassCode == decoded);

        var approvedSources = await _dbContext.KnowledgeSources.ExceptHandbook()
            .Where(k => k.ModelClass == decoded && k.IsManualApproved && !k.IsDeleted)
            .OrderByDescending(k => k.CreatedAt)
            .Select(k => new
            {
                k.Id,
                k.SourceTitle,
                k.SourceUrl,
                k.UnitType,
                k.ContentType,
                k.EvidenceText,
                k.Organization,
                k.CreatedAt
            })
            .ToListAsync();

        // Bài bị gắn cờ: chỉ rõ các đoạn đã có lúc rà soát gần nhất mà nay bị bỏ duyệt, bị sửa hoặc bị xóa
        var withdrawnQuery = _dbContext.KnowledgeSources.Where(k => false);
        if (article?.Status == "NEEDS_REVIEW")
        {
            var reviewedAt = article.LastReviewedAt ?? article.PublishedAt ?? article.CreatedAt;
            withdrawnQuery = _dbContext.KnowledgeSources.ExceptHandbook().Where(k =>
                k.ModelClass == decoded && (k.IsDeleted || !k.IsManualApproved) && k.CreatedAt <= reviewedAt && k.UpdatedAt > reviewedAt);
        }
        var withdrawnSources = await withdrawnQuery
            .OrderByDescending(k => k.UpdatedAt)
            .Select(k => new
            {
                k.Id,
                k.SourceTitle,
                k.SourceUrl,
                k.UnitType,
                k.EvidenceText,
                k.Organization,
                k.IsDeleted,
                k.UpdatedAt
            })
            .ToListAsync();

        return Ok(new
        {
            disease_info = new
            {
                id = disease.Id,
                class_code = disease.ClassCode,
                common_name_vi = disease.CommonNameVi,
                plant_name = disease.Plant?.Name ?? string.Empty,
                pathogen_type = disease.PathogenType,
                pathogen_name = disease.PathogenName
            },
            article = article == null ? null : new
            {
                id = article.Id,
                disease_id = article.DiseaseId,
                class_code = article.ClassCode,
                title = article.Title,
                summary = article.Summary,
                content_markdown = article.ContentMarkdown,
                author_name = article.AuthorName,
                faq_json = article.FaqJson,
                status = article.Status,
                review_reason = article.ReviewReason,
                published_at = article.PublishedAt,
                last_reviewed_at = article.LastReviewedAt,
                updated_at = article.UpdatedAt
            },
            approved_knowledge_sources = approvedSources,
            withdrawn_knowledge_sources = withdrawnSources
        });
    }

    public class SaveHandbookArticleDto
    {
        [JsonPropertyName("title")]
        public string Title { get; set; } = string.Empty;

        [JsonPropertyName("summary")]
        public string? Summary { get; set; }

        [JsonPropertyName("content_markdown")]
        public string ContentMarkdown { get; set; } = string.Empty;

        [JsonPropertyName("contentMarkdown")]
        public string? ContentMarkdownCamel
        {
            get => ContentMarkdown;
            set { if (!string.IsNullOrWhiteSpace(value)) ContentMarkdown = value; }
        }

        [JsonPropertyName("author_name")]
        public string AuthorName { get; set; } = "Ban Chuyên môn BVTV Lavitree";

        [JsonPropertyName("authorName")]
        public string? AuthorNameCamel
        {
            get => AuthorName;
            set { if (!string.IsNullOrWhiteSpace(value)) AuthorName = value; }
        }

        [JsonPropertyName("faq_json")]
        public string? FaqJson { get; set; }

        [JsonPropertyName("faqJson")]
        public string? FaqJsonCamel
        {
            get => FaqJson;
            set { if (!string.IsNullOrWhiteSpace(value)) FaqJson = value; }
        }

        [JsonPropertyName("status")]
        public string Status { get; set; } = "DRAFT"; // DRAFT hoặc PUBLISHED

        /// <summary>Đã xem danh sách con số khác nguồn và vẫn muốn đăng.</summary>
        [JsonPropertyName("confirm_conflicts")]
        public bool ConfirmConflicts { get; set; }
    }

    /// <summary>
    /// API Admin: Tạo mới hoặc cập nhật bài cẩm nang (Lưu nháp hoặc Xuất bản).
    /// </summary>
    [HttpPut("admin/articles/{classCode}")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> SaveAdminArticle(string classCode, [FromBody] SaveHandbookArticleDto dto)
    {
        if (string.IsNullOrWhiteSpace(classCode))
        {
            return BadRequest(new { detail = "Mã lớp bệnh không được để trống." });
        }

        var decoded = Uri.UnescapeDataString(classCode.Trim());
        var disease = await _dbContext.Diseases
            .Include(d => d.Plant)
            .FirstOrDefaultAsync(d => d.ClassCode == decoded);

        if (disease == null)
        {
            return NotFound(new { detail = $"Không tìm thấy bệnh có mã '{decoded}'." });
        }

        if (string.IsNullOrWhiteSpace(dto.Title))
        {
            return BadRequest(new { detail = "Tiêu đề bài viết cẩm nang không được để trống." });
        }

        var status = (dto.Status ?? "DRAFT").Trim().ToUpperInvariant();
        if (status != "DRAFT" && status != "PUBLISHED")
        {
            status = "DRAFT";
        }

        if (status == "PUBLISHED" && string.IsNullOrWhiteSpace(dto.ContentMarkdown))
        {
            return BadRequest(new { detail = "Không thể xuất bản bài cẩm nang khi nội dung đang để trống." });
        }

        var article = await _dbContext.HandbookDiseases
            .FirstOrDefaultAsync(h => h.ClassCode == decoded);

        var now = DateTime.UtcNow;

        if (article == null)
        {
            article = new HandbookDisease
            {
                DiseaseId = disease.Id,
                ClassCode = disease.ClassCode,
                Title = dto.Title.Trim(),
                Summary = dto.Summary?.Trim(),
                ContentMarkdown = dto.ContentMarkdown ?? string.Empty,
                AuthorName = string.IsNullOrWhiteSpace(dto.AuthorName) ? "Ban Chuyên môn BVTV Lavitree" : dto.AuthorName.Trim(),
                FaqJson = string.IsNullOrWhiteSpace(dto.FaqJson) ? "[]" : dto.FaqJson.Trim(),
                Status = status,
                ReviewReason = null,
                PublishedAt = status == "PUBLISHED" ? now : null,
                LastReviewedAt = status == "PUBLISHED" ? now : null,
                CreatedAt = now,
                UpdatedAt = now
            };
            _dbContext.HandbookDiseases.Add(article);
        }
        else
        {
            article.Title = dto.Title.Trim();
            article.Summary = dto.Summary?.Trim();
            article.ContentMarkdown = dto.ContentMarkdown ?? string.Empty;
            article.AuthorName = string.IsNullOrWhiteSpace(dto.AuthorName) ? "Ban Chuyên môn BVTV Lavitree" : dto.AuthorName.Trim();
            article.FaqJson = string.IsNullOrWhiteSpace(dto.FaqJson) ? "[]" : dto.FaqJson.Trim();
            article.Status = status;
            article.UpdatedAt = now;

            if (status == "PUBLISHED")
            {
                article.PublishedAt ??= now;
                article.LastReviewedAt = now;
                article.ReviewReason = null; // Admin đã chủ động rà soát và lưu bài
            }
        }

        // Liều hoặc ngày cách ly khác kho thuốc hay tài liệu đã duyệt: không tự chọn, để người đăng xem rồi quyết
        string? note = null;
        if (status == "PUBLISHED")
        {
            var conflicts = await _sync.FindConflictsAsync(article, disease, HttpContext.RequestAborted);
            if (conflicts.Count > 0 && !dto.ConfirmConflicts)
            {
                return Conflict(new
                {
                    code = "DOSE_CONFLICT",
                    detail = "Bài ghi liều hoặc ngày cách ly khác với nguồn khác. Xem lại rồi hãy đăng.",
                    conflicts = conflicts.Select(MapConflict)
                });
            }
            if (conflicts.Count > 0)
                note = ConflictNote(conflicts);
        }
        var knowledgeChanged = await _sync.ApplyAsync(article, disease, note, HttpContext.RequestAborted);
        await _dbContext.SaveChangesAsync();
        var reindexStatus = knowledgeChanged ? await _agent.TriggerReindexAsync(null, "manual") : "skipped";

        return Ok(new
        {
            reindex_status = reindexStatus,
            message = status == "PUBLISHED" ? "Đã xuất bản bài cẩm nang thành công." : "Đã lưu bản nháp bài cẩm nang.",
            article = new
            {
                id = article.Id,
                disease_id = article.DiseaseId,
                class_code = article.ClassCode,
                title = article.Title,
                summary = article.Summary,
                content_markdown = article.ContentMarkdown,
                author_name = article.AuthorName,
                faq_json = article.FaqJson,
                status = article.Status,
                review_reason = article.ReviewReason,
                published_at = article.PublishedAt,
                last_reviewed_at = article.LastReviewedAt,
                updated_at = article.UpdatedAt
            }
        });
    }

    /// <summary>
    /// API Admin: Xác nhận đã rà soát bài cẩm nang (Review Ack), chuyển từ NEEDS_REVIEW về PUBLISHED.
    /// </summary>
    [HttpPost("admin/articles/{classCode}/review-ack")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> AcknowledgeReview(string classCode)
    {
        if (string.IsNullOrWhiteSpace(classCode))
        {
            return BadRequest(new { detail = "Mã lớp bệnh không được để trống." });
        }

        var decoded = Uri.UnescapeDataString(classCode.Trim());
        var article = await _dbContext.HandbookDiseases
            .Include(h => h.Disease).ThenInclude(d => d.Plant)
            .FirstOrDefaultAsync(h => h.ClassCode == decoded);

        if (article == null)
        {
            return NotFound(new { detail = $"Chưa có bài cẩm nang cho bệnh '{decoded}'." });
        }

        var now = DateTime.UtcNow;
        article.Status = "PUBLISHED";
        article.ReviewReason = null;
        article.LastReviewedAt = now;
        article.UpdatedAt = now;

        var knowledgeChanged = await _sync.ApplyAsync(article, article.Disease, null, HttpContext.RequestAborted);
        await _dbContext.SaveChangesAsync();
        if (knowledgeChanged) await _agent.TriggerReindexAsync(null, "manual");

        return Ok(new
        {
            message = "Đã xác nhận rà soát thành công, bài cẩm nang đã trở lại trạng thái Đã xuất bản.",
            status = article.Status,
            last_reviewed_at = article.LastReviewedAt
        });
    }

    private static string ConflictNote(List<DoseConflictFinder.Conflict> conflicts) =>
        "Đăng sau khi xem số khác nguồn: " + string.Join("; ", conflicts.Take(5).Select(c => $"{c.Medicine}: bài \"{c.InArticle}\", {c.Source} \"{c.Elsewhere}\""));

    private static object MapConflict(DoseConflictFinder.Conflict c) => new
    {
        medicine = c.Medicine,
        kind = c.Kind,
        in_article = c.InArticle,
        elsewhere = c.Elsewhere,
        source = c.Source,
        source_url = c.Url
    };

    /// <summary>API quản trị: các bài đang đăng mà Lavi chưa học đúng bản hiện tại (bài đăng từ trước khi có chức năng này).</summary>
    [HttpGet("admin/knowledge-sync")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> GetKnowledgeSync()
    {
        var (published, missing) = await MissingFromLaviAsync(HttpContext.RequestAborted);
        return Ok(new { published, missing = missing.Select(a => new { class_code = a.ClassCode, title = a.Title }) });
    }

    /// <summary>API quản trị: đưa các bài đó vào kho của Lavi. Bài có con số khác nguồn thì để lại cho người xem;
    /// người đó xem xong và thấy bài đúng thì gọi lại với <paramref name="confirm"/> là mã bệnh của bài.</summary>
    [HttpPost("admin/knowledge-sync")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> RunKnowledgeSync([FromQuery] string? confirm = null)
    {
        var ct = HttpContext.RequestAborted;
        var (_, missing) = await MissingFromLaviAsync(ct);
        var skipped = new List<object>();
        var added = 0;
        foreach (var article in missing)
        {
            var conflicts = await _sync.FindConflictsAsync(article, article.Disease, ct);
            var confirmed = conflicts.Count > 0 && article.ClassCode == confirm;
            if (conflicts.Count > 0 && !confirmed)
            {
                skipped.Add(new { class_code = article.ClassCode, title = article.Title, conflicts = conflicts.Select(MapConflict) });
                continue;
            }
            await _sync.ApplyAsync(article, article.Disease, confirmed ? ConflictNote(conflicts) : null, ct);
            added++;
        }
        await _dbContext.SaveChangesAsync(ct);
        var reindexStatus = added > 0 ? await _agent.TriggerReindexAsync(null, "manual") : "skipped";
        return Ok(new { added, skipped, reindex_status = reindexStatus });
    }

    private async Task<(int Published, List<HandbookDisease> Missing)> MissingFromLaviAsync(CancellationToken ct)
    {
        var articles = await _dbContext.HandbookDiseases.Include(h => h.Disease).ThenInclude(d => d.Plant)
            .Where(h => h.Status == "PUBLISHED").OrderBy(h => h.ClassCode).ToListAsync(ct);
        var rows = await _dbContext.KnowledgeSources.AsNoTracking()
            .Where(s => !s.IsDeleted && s.IsManualApproved && s.SourceUrl.StartsWith(HandbookPassages.UrlPrefix))
            .Select(s => new { s.SourceUrl, s.UnitType, s.EvidenceText }).ToListAsync(ct);
        var known = rows.ToLookup(r => r.SourceUrl, r => (r.UnitType, r.EvidenceText));
        return (articles.Count, articles.Where(a => !HandbookKnowledgeSync.PassagesOf(a).Select(p => (p.UnitType, p.Text)).ToHashSet()
            .SetEquals(known[HandbookPassages.UrlFor(a.ClassCode)])).ToList());
    }
}
