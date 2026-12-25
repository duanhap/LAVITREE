using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Security.Claims;
using System.Text;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using System.Collections.Concurrent;
using System.Web;
using Lavitree.Api.Security;
using Lavitree.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.RateLimiting;
using Lavitree.Application.DTOs;
using Lavitree.Application.Services;
using Lavitree.Application.Interfaces;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;
using Lavitree.Infrastructure.Services;
using Lavitree.Application.Common;
using static Lavitree.Application.Services.KnowledgeClassCatalog;
using static Lavitree.Application.Services.KnowledgeTextRules;

namespace Lavitree.Api.Controllers;

[ApiController]
[Route("api/v1/[controller]")]
public class KnowledgeController : ControllerBase
{
    private readonly LavitreeDbContext _dbContext;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IConfiguration _configuration;
    private readonly ILogger<KnowledgeController> _logger;
    private readonly IMinioStorageService _minioStorageService;
    private readonly IKnowledgeIngestionService _ingestionService;
    private readonly IKnowledgeAgentClient _agentClient;
    private readonly HandbookKnowledgeSync _handbookSync;

    public KnowledgeController(
        LavitreeDbContext dbContext,
        IHttpClientFactory httpClientFactory,
        IConfiguration configuration,
        ILogger<KnowledgeController> logger,
        IMinioStorageService minioStorageService,
        IKnowledgeIngestionService ingestionService,
        IKnowledgeAgentClient agentClient, HandbookKnowledgeSync handbookSync)
    {
        _dbContext = dbContext;
        _httpClientFactory = httpClientFactory;
        _configuration = configuration;
        _logger = logger;
        _minioStorageService = minioStorageService;
        _ingestionService = ingestionService;
        _agentClient = agentClient;
        _handbookSync = handbookSync;
    }

    // 1. GET /api/v1/knowledge/classes
    [HttpGet("classes")]
    public async Task<IActionResult> GetClasses()
    {
        var counts = await _dbContext.KnowledgeSources.ExceptHandbook()
            .Where(s => !s.IsDeleted)
            .GroupBy(s => s.ModelClass)
            .Select(g => new { ModelClass = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.ModelClass, x => x.Count);

        var result = All38Classes.Select(c =>
        {
            var count = counts.GetValueOrDefault(c.ModelClass, 0);
            var status = count >= 2 ? "Đủ nguồn (>=2)" : (count == 1 ? "Đang thu thập (1)" : "Chưa có nguồn");
            return new
            {
                c.ModelClass,
                c.PlantName,
                c.DiseaseName,
                c.Phase,
                c.PhaseName,
                c.IsHealthy,
                c.SuggestedKeywords,
                c.SuggestedKeywordsVn,
                c.GuidanceNotes,
                SourcesCount = count,
                Status = status
            };
        });

        return Ok(result);
    }

    // 2. GET /api/v1/knowledge/stats
    [HttpGet("stats")]
    public async Task<IActionResult> GetStats()
    {
        var counts = await _dbContext.KnowledgeSources.ExceptHandbook()
            .Where(s => !s.IsDeleted)
            .GroupBy(s => s.ModelClass)
            .Select(g => new { ModelClass = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.ModelClass, x => x.Count);

        var totalClasses = All38Classes.Count; // 40
        var completedClasses = All38Classes.Count(c => counts.GetValueOrDefault(c.ModelClass, 0) >= 2);
        var inProgressClasses = All38Classes.Count(c => counts.GetValueOrDefault(c.ModelClass, 0) == 1);
        var unstartedClasses = All38Classes.Count(c => counts.GetValueOrDefault(c.ModelClass, 0) == 0);
        var totalSources = await _dbContext.KnowledgeSources.ExceptHandbook().CountAsync(s => !s.IsDeleted);

        // Phase 1 (16 classes)
        var p1 = All38Classes.Where(c => c.Phase == 1).ToList();
        var p1Done = p1.Count(c => counts.GetValueOrDefault(c.ModelClass, 0) >= 2);

        // Phase 2 (10 classes)
        var p2 = All38Classes.Where(c => c.Phase == 2).ToList();
        var p2Done = p2.Count(c => counts.GetValueOrDefault(c.ModelClass, 0) >= 2);

        // Phase 3 (14 classes)
        var p3 = All38Classes.Where(c => c.Phase == 3).ToList();
        var p3Done = p3.Count(c => counts.GetValueOrDefault(c.ModelClass, 0) >= 2);

        return Ok(new
        {
            TotalClasses = totalClasses,
            CompletedClasses = completedClasses,
            InProgressClasses = inProgressClasses,
            UnstartedClasses = unstartedClasses,
            TotalSources = totalSources,
            CompletionPercentage = Math.Round((double)completedClasses / totalClasses * 100, 1),
            Phase1 = new { Total = p1.Count, Completed = p1Done, Percent = Math.Round((double)p1Done / p1.Count * 100, 1) },
            Phase2 = new { Total = p2.Count, Completed = p2Done, Percent = Math.Round((double)p2Done / p2.Count * 100, 1) },
            Phase3 = new { Total = p3.Count, Completed = p3Done, Percent = Math.Round((double)p3Done / p3.Count * 100, 1) }
        });
    }

    // BUG-31: giới hạn số dòng trả về
    private const int MaxSourcesPageSize = 200;
    private const int MaxPublicSourcesWithoutPaging = 500;

    // 3. GET /api/v1/knowledge/sources
    // Có page (từ 1) thì trả đúng trang (pageSize 1–200, mặc định 50). Không có page: Admin nhận đủ
    // (trang Duyệt tri thức cần toàn bộ), khách / nông dân tối đa 500 dòng mới nhất.
    // Header X-Total-Count luôn cho biết tổng số dòng khớp bộ lọc.
    [HttpGet("sources")]
    [EnableRateLimiting("public_api_policy")]
    public async Task<IActionResult> GetSources(
        [FromQuery] string? modelClass, 
        [FromQuery] string? search,
        [FromQuery] bool? isApproved,
        [FromQuery] int? page,
        [FromQuery] int? pageSize,
        CancellationToken cancellationToken)
    {
        var isAdmin = User.IsExpertOrAdmin();

        if (page is < 1 || pageSize is < 1 or > MaxSourcesPageSize)
        {
            return BadRequest(new { detail = $"page phải ≥ 1, pageSize từ 1 đến {MaxSourcesPageSize}." });
        }

        // Khách/Nông dân không có quyền lọc hoặc xem bài chưa duyệt
        if (!isAdmin && isApproved == false)
        {
            return Forbid();
        }

        // Đoạn sinh từ bài Sổ tay sửa ở trang Sổ tay, không duyệt hay sửa lẻ ở đây
        var query = _dbContext.KnowledgeSources.ExceptHandbook()
            .Where(s => !s.IsDeleted)
            .OrderByDescending(s => s.CreatedAt)
            .ThenBy(s => s.Id) // nhiều đoạn cùng thời điểm tạo: cần thứ tự cố định để phân trang không lặp / sót
            .AsNoTracking();

        if (!isAdmin)
        {
            query = query.Where(s => s.IsManualApproved);
        }
        else if (isApproved.HasValue)
        {
            query = query.Where(s => s.IsManualApproved == isApproved.Value);
        }

        if (!string.IsNullOrWhiteSpace(modelClass))
        {
            query = query.Where(s => s.ModelClass == modelClass);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            query = query.Where(s => s.SourceTitle.Contains(search) || 
                                     s.Organization.Contains(search) || 
                                     s.DiseaseName.Contains(search) || 
                                     s.PlantName.Contains(search));
        }

        Response.Headers["X-Total-Count"] = (await query.CountAsync(cancellationToken)).ToString();
        if (page.HasValue)
        {
            var size = pageSize ?? 50;
            query = query.Skip((page.Value - 1) * size).Take(size);
        }
        else if (!isAdmin)
        {
            query = query.Take(MaxPublicSourcesWithoutPaging);
        }

        if (!isAdmin)
        {
            // Trả về DTO công khai, ẩn ReviewerNotes và các trường quản trị nội bộ
            var publicList = await query.Select(s => new
            {
                s.Id,
                s.ModelClass,
                s.PlantName,
                s.DiseaseName,
                s.SourceUrl,
                s.SourceTitle,
                s.Organization,
                s.PublishedDate,
                s.MatchLevel,
                s.SourceScope,
                s.EvidenceText,
                s.ContentType,
                s.UnitType,
                s.IsVerbatim,
                s.SourceQuality,
                s.CreatedAt
            }).ToListAsync(cancellationToken);

            var names = await CurrentDiseaseNamesAsync(cancellationToken);
            return Ok(publicList.Select(s => s with { DiseaseName = names.GetValueOrDefault(s.ModelClass) ?? s.DiseaseName }));
        }

        var list = await query.ToListAsync(cancellationToken);
        // Đoạn lưu tên bệnh lúc nhập; bệnh đổi tên sau đó (vd "đốm mắt chim" → "đốm mục tiêu") thì hiện tên mới trong danh mục
        var currentNames = await CurrentDiseaseNamesAsync(cancellationToken);
        foreach (var s in list)
        {
            if (currentNames.TryGetValue(s.ModelClass, out var name)) s.DiseaseName = name;
        }
        return Ok(list);
    }

    private async Task<Dictionary<string, string>> CurrentDiseaseNamesAsync(CancellationToken ct) =>
        (await _dbContext.Diseases.AsNoTracking()
            .Where(d => d.CommonNameVi != null && d.CommonNameVi != "")
            .Select(d => new { d.ClassCode, d.CommonNameVi })
            .ToListAsync(ct))
        .GroupBy(d => d.ClassCode)
        .ToDictionary(g => g.Key, g => g.First().CommonNameVi);

    public record CreateSourceDto(
        string ModelClass,
        string PlantName,
        string DiseaseName,
        string SourceUrl,
        string SourceTitle,
        string Organization,
        string? PublishedDate,
        string? MatchLevel,
        string? SourceScope,
        string EvidenceText,
        string ContentType,
        bool? HasCultivationTechnique,
        bool IsManualApproved,
        string? ReviewerNotes
    );

    // 4. POST /api/v1/knowledge/sources
    [HttpPost("sources")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> CreateSource([FromBody] CreateSourceDto dto)
    {
        if (string.IsNullOrWhiteSpace(dto.ModelClass) || string.IsNullOrWhiteSpace(dto.SourceUrl))
        {
            return BadRequest(new { message = "Vui lòng chọn lớp cây–bệnh và nhập đường dẫn URL." });
        }

        // BUG-32: link nguồn hiện cho nông dân bấm, chỉ nhận http/https (chặn javascript:, data:, file:)
        if (dto.SourceUrl.Length > 2048
            || !Uri.TryCreate(dto.SourceUrl.Trim(), UriKind.Absolute, out var sourceUri)
            || (sourceUri.Scheme != Uri.UriSchemeHttp && sourceUri.Scheme != Uri.UriSchemeHttps))
        {
            return BadRequest(new { message = "Đường dẫn nguồn phải là URL http:// hoặc https:// (tối đa 2048 ký tự)." });
        }

        if (HandbookPassages.IsHandbookUrl(dto.SourceUrl)) return BadRequest(new { message = HandbookPassages.EditElsewhere });

        // Cùng một bài dù link khác đuôi theo dõi (srsltid, utm...) hay có/không "www", "/" cuối
        var normalizedUrl = NormalizeUrl(dto.SourceUrl);
        var existingSources = string.IsNullOrEmpty(normalizedUrl)
            ? new List<KnowledgeSource>()
            : await LoadArticleRowsAsync(normalizedUrl, tracking: false);

        var existingSameClass = existingSources.FirstOrDefault(s => s.ModelClass == dto.ModelClass);

        if (dto.IsManualApproved && existingSources.Count >= 8)
        {
            return BadRequest(new { message = "Mỗi URL bài viết chỉ được phép lưu tối đa 8 đoạn nguyên văn theo quy tắc trích dẫn (TASK-15)." });
        }

        if (existingSameClass != null && !existingSameClass.IsVerbatim)
        {
            return Conflict(new { message = $"URL này đã được lưu trước đó cho lớp '{dto.DiseaseName}' ({dto.ModelClass}) rồi. Vui lòng không lưu trùng!" });
        }

        // Automatic domain quality evaluation
        string evaluatedQuality;
        var lowerUrl = dto.SourceUrl.ToLowerInvariant();

        if (dto.IsManualApproved)
        {
            evaluatedQuality = "Duyệt ngoại lệ";
        }
        else if (lowerUrl.Contains(".edu") || lowerUrl.Contains(".gov") || lowerUrl.Contains(".ac.uk") || 
                 lowerUrl.Contains("cals.cornell.edu") || lowerUrl.Contains("extension.") || lowerUrl.Contains("ipm.ucanr.edu"))
        {
            evaluatedQuality = "Cao (Đại học/Khuyến nông)";
        }
        else if (lowerUrl.Contains("nongnghiep.vn") || lowerUrl.Contains("khuyennongvn") || lowerUrl.Contains("vienduoctlieu") || lowerUrl.Contains("iasvn.org"))
        {
            evaluatedQuality = "Trung bình (Báo/Viện nông nghiệp)";
        }
        else
        {
            evaluatedQuality = "Cần kiểm tra (Tên miền khác)";
        }

        var source = new KnowledgeSource
        {
            Id = Guid.NewGuid(),
            ModelClass = dto.ModelClass,
            PlantName = dto.PlantName,
            DiseaseName = dto.DiseaseName,
            SourceUrl = string.IsNullOrEmpty(normalizedUrl) ? dto.SourceUrl.Trim() : normalizedUrl,
            SourceTitle = string.IsNullOrWhiteSpace(dto.SourceTitle) ? dto.SourceUrl : dto.SourceTitle,
            Organization = string.IsNullOrWhiteSpace(dto.Organization) ? "Chưa xác định" : dto.Organization,
            PublishedDate = string.IsNullOrWhiteSpace(dto.PublishedDate) ? "Không ghi ngày" : dto.PublishedDate,
            MatchLevel = string.IsNullOrWhiteSpace(dto.MatchLevel) ? "Khớp trực tiếp" : dto.MatchLevel,
            SourceScope = string.IsNullOrWhiteSpace(dto.SourceScope) ? "Việt Nam" : dto.SourceScope,
            EvidenceText = dto.EvidenceText ?? string.Empty,
            ContentType = string.IsNullOrWhiteSpace(dto.ContentType) ? "Triệu chứng & Biện pháp" : dto.ContentType,
            HasCultivationTechnique = dto.HasCultivationTechnique ?? false,
            SourceQuality = evaluatedQuality,
            IsManualApproved = dto.IsManualApproved,
            ReviewerNotes = dto.ReviewerNotes
        };

        _dbContext.KnowledgeSources.Add(source);
        await _dbContext.SaveChangesAsync();

        if (source.IsManualApproved)
        {
            await _handbookSync.FlagContradictedAsync(new[] { source.Id }, HttpContext.RequestAborted);
            await TriggerReindexAsync(source.Id.ToString(), "approve");
        }

        return Ok(source);
    }

    // 4.1. PATCH /api/v1/knowledge/sources/{id}/approve (Duyệt/Bỏ duyệt từng bài)
    [HttpPatch("sources/{id:guid}/approve")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> ApproveSource(Guid id, [FromBody] ApproveSourceRequestDto dto)
    {
        var source = await _dbContext.KnowledgeSources.ExceptHandbook().FirstOrDefaultAsync(s => s.Id == id && !s.IsDeleted);
        if (source == null)
        {
            return NotFound(new { detail = "Không tìm thấy nguồn tri thức." });
        }

        var wasApproved = source.IsManualApproved;
        source.IsManualApproved = dto.IsApproved;
        if (!string.IsNullOrWhiteSpace(dto.ReviewerNotes))
        {
            source.ReviewerNotes = dto.ReviewerNotes;
        }
        source.UpdatedAt = DateTime.UtcNow;

        await _dbContext.SaveChangesAsync();

        // Đoạn chưa từng được duyệt thì bài sổ tay không dựa vào nó, không cần rà soát lại
        if (!dto.IsApproved && wasApproved)
        {
            await InvalidateHandbookArticlesAsync(new[] { source.ModelClass }, source.SourceTitle, "bỏ duyệt");
        }

        if (dto.IsApproved && !wasApproved) await _handbookSync.FlagContradictedAsync(new[] { source.Id }, HttpContext.RequestAborted);

        var reindexAction = dto.IsApproved ? "approve" : "unapprove";
        var reindexStatus = await TriggerReindexAsync(source.Id.ToString(), reindexAction);

        return Ok(new
        {
            source_id = source.Id,
            is_manual_approved = source.IsManualApproved,
            reindex_status = reindexStatus,
            updated_at = source.UpdatedAt
        });
    }

    // 4.2. PATCH /api/v1/knowledge/sources/approve-batch (Duyệt hàng loạt - Bulk Approve)
    [HttpPatch("sources/approve-batch")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> ApproveBatchSources([FromBody] ApproveBatchRequestDto dto)
    {
        if (dto.SourceIds == null || dto.SourceIds.Count == 0)
        {
            return BadRequest(new { detail = "Danh sách source_ids không được để trống." });
        }

        var sources = await _dbContext.KnowledgeSources.ExceptHandbook()
            .Where(s => dto.SourceIds.Contains(s.Id) && !s.IsDeleted)
            .ToListAsync();

        if (sources.Count == 0)
        {
            return NotFound(new { detail = "Không tìm thấy nguồn tri thức nào phù hợp trong danh sách cung cấp." });
        }

        var now = DateTime.UtcNow;
        var newlyApproved = sources.Where(s => !s.IsManualApproved).Select(s => s.Id).ToList();
        var affectedClasses = sources.Where(s => s.IsManualApproved).Select(s => s.ModelClass).ToList();
        foreach (var s in sources)
        {
            s.IsManualApproved = dto.IsApproved;
            if (!string.IsNullOrWhiteSpace(dto.ReviewerNotes))
            {
                s.ReviewerNotes = dto.ReviewerNotes;
            }
            s.UpdatedAt = now;
        }

        await _dbContext.SaveChangesAsync();

        if (!dto.IsApproved)
        {
            await InvalidateHandbookArticlesAsync(affectedClasses, "nhiều nguồn", "bỏ duyệt");
        }
        else if (newlyApproved.Count > 0)
        {
            await _handbookSync.FlagContradictedAsync(newlyApproved, HttpContext.RequestAborted);
        }

        var reindexAction = dto.IsApproved ? "approve" : "unapprove";
        var reindexStatus = await TriggerReindexAsync(null, reindexAction);

        return Ok(new ApproveBatchResponseDto
        {
            ApprovedCount = sources.Count,
            Status = "success",
            ReindexStatus = reindexStatus,
            UpdatedAt = now
        });
    }

    private async Task<List<KnowledgeSource>> LoadArticleRowsAsync(string normalizedUrl, bool tracking)
    {
        // URL cũ (seed CSV) có thể chưa chuẩn hoá nên so khớp sau khi chuẩn hoá cả hai phía
        var query = _dbContext.KnowledgeSources.ExceptHandbook().Where(s => !s.IsDeleted);
        if (!tracking) query = query.AsNoTracking();
        var all = await query.ToListAsync();
        return all.Where(s => NormalizeUrl(s.SourceUrl) == normalizedUrl)
            .OrderByDescending(s => s.IsVerbatim)
            .ThenBy(s => s.CreatedAt)
            .ToList();
    }

    // 4.2a. GET /api/v1/knowledge/sources/by-url?url=... (Mở lại bài đã lưu để sửa)
    [HttpGet("sources/by-url")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> GetArticleByUrl([FromQuery] string? url)
    {
        var normalizedUrl = NormalizeUrl(url ?? string.Empty);
        if (string.IsNullOrEmpty(normalizedUrl))
        {
            return BadRequest(new { detail = "URL bài viết không hợp lệ (chỉ hỗ trợ http:// hoặc https://)." });
        }

        var rows = await LoadArticleRowsAsync(normalizedUrl, tracking: false);
        if (rows.Count == 0)
        {
            return NotFound(new { detail = "Không tìm thấy bài viết đã lưu với URL này." });
        }

        return Ok(new
        {
            source_url = rows[0].SourceUrl,
            normalized_url = normalizedUrl,
            verbatim_count = rows.Count(r => r.IsVerbatim),
            verbatim_chars = rows.Where(r => r.IsVerbatim).Sum(r => (r.EvidenceText ?? string.Empty).Length),
            sources = rows
        });
    }

    // 4.2b. PATCH /api/v1/knowledge/sources/by-url (Sửa thông tin chung của bài, áp cho mọi đoạn cùng URL)
    [HttpPatch("sources/by-url")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> UpdateArticle([FromBody] UpdateArticleRequestDto dto)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        var normalizedUrl = NormalizeUrl(dto.SourceUrl);
        if (string.IsNullOrEmpty(normalizedUrl))
        {
            return BadRequest(new { detail = "URL bài viết không hợp lệ (chỉ hỗ trợ http:// hoặc https://)." });
        }
        if (HandbookPassages.IsHandbookUrl(dto.SourceUrl)) return BadRequest(new { detail = HandbookPassages.EditElsewhere });
        ClassMetadata? classMeta = null;
        if (!string.IsNullOrWhiteSpace(dto.ModelClass))
        {
            classMeta = All38Classes.FirstOrDefault(c => c.ModelClass == dto.ModelClass.Trim());
            if (classMeta == null)
            {
                return BadRequest(new { detail = $"Mã lớp '{dto.ModelClass}' không thuộc 38 lớp được hỗ trợ." });
            }
        }

        var urlLock = UrlLocks.GetOrAdd(normalizedUrl, _ => new SemaphoreSlim(1, 1));
        await urlLock.WaitAsync();
        try
        {
            var rows = await LoadArticleRowsAsync(normalizedUrl, tracking: true);
            if (rows.Count == 0)
            {
                return NotFound(new { detail = "Không tìm thấy bài viết đã lưu với URL này." });
            }

            var now = DateTime.UtcNow;
            var changedIds = new List<Guid>();
            foreach (var s in rows)
            {
                var before = (s.ModelClass, s.SourceTitle, s.Organization, s.PublishedDate, s.SourceScope);
                if (classMeta != null)
                {
                    s.ModelClass = classMeta.ModelClass;
                    s.PlantName = classMeta.PlantName;
                    s.DiseaseName = classMeta.DiseaseName;
                }
                if (!string.IsNullOrWhiteSpace(dto.SourceTitle)) s.SourceTitle = dto.SourceTitle.Trim();
                if (!string.IsNullOrWhiteSpace(dto.Organization)) s.Organization = dto.Organization.Trim();
                if (dto.PublishedDate != null)
                {
                    s.PublishedDate = string.IsNullOrWhiteSpace(dto.PublishedDate) ? "Không ghi ngày" : dto.PublishedDate.Trim();
                }
                if (!string.IsNullOrWhiteSpace(dto.SourceScope))
                {
                    s.SourceScope = ResolveSourceScope(dto.SourceScope, normalizedUrl, s.Organization);
                }

                if (before != (s.ModelClass, s.SourceTitle, s.Organization, s.PublishedDate, s.SourceScope))
                {
                    // Sửa xong phải duyệt lại; bỏ duyệt + reindex để Lavi không dùng bản cũ trong lúc chờ
                    s.IsManualApproved = false;
                    s.ReviewerNotes = "Đã sửa thông tin bài, chờ duyệt lại";
                    s.UpdatedAt = now;
                    changedIds.Add(s.Id);
                }
            }

            if (changedIds.Count == 0)
            {
                return Ok(new { updated_count = 0, reindex_status = "skipped" });
            }

            if (classMeta != null)
            {
                // Gợi ý vật tư chưa xử lý đi theo bệnh mới của bài
                var pending = await _dbContext.ProductSuggestions
                    .Where(p => !p.IsDeleted && ProductSuggestionStatus.Open.Contains(p.Status) && changedIds.Contains(p.KnowledgeSourceId))
                    .ToListAsync();
                foreach (var p in pending) p.ModelClass = classMeta.ModelClass;
            }

            await _dbContext.SaveChangesAsync();
            var reindexStatus = await TriggerReindexAsync(null, "unapprove");

            return Ok(new { updated_count = changedIds.Count, reindex_status = reindexStatus });
        }
        finally
        {
            urlLock.Release();
        }
    }

    // 4.2c. PATCH /api/v1/knowledge/sources/{id} (Sửa một đoạn: nguyên văn chỉ đổi loại, tóm tắt sửa được chữ)
    [HttpPatch("sources/{id:guid}")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> UpdateSourceUnit(Guid id, [FromBody] UpdateSourceUnitRequestDto dto)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        var source = await _dbContext.KnowledgeSources.ExceptHandbook().FirstOrDefaultAsync(s => s.Id == id && !s.IsDeleted);
        if (source == null)
        {
            return NotFound(new { detail = "Không tìm thấy đoạn tri thức." });
        }

        var changed = false;
        if (!string.IsNullOrWhiteSpace(dto.ModelClass))
        {
            var targetClass = dto.ModelClass.Trim();
            var classMeta = All38Classes.FirstOrDefault(c => c.ModelClass == targetClass);
            if (classMeta == null)
            {
                return BadRequest(new { detail = $"Mã lớp '{dto.ModelClass}' không thuộc 38 lớp được hỗ trợ." });
            }
            if (source.ModelClass != classMeta.ModelClass)
            {
                source.ModelClass = classMeta.ModelClass;
                source.PlantName = classMeta.PlantName;
                source.DiseaseName = classMeta.DiseaseName;

                var pendingSuggestions = await _dbContext.ProductSuggestions
                    .Where(p => !p.IsDeleted && ProductSuggestionStatus.Open.Contains(p.Status) && p.KnowledgeSourceId == source.Id)
                    .ToListAsync();
                foreach (var p in pendingSuggestions)
                {
                    p.ModelClass = classMeta.ModelClass;
                }

                changed = true;
            }
        }

        if (!string.IsNullOrWhiteSpace(dto.UnitType))
        {
            var unit = dto.UnitType.Trim().ToUpperInvariant();
            if (!source.IsVerbatim)
            {
                if (unit != (source.UnitType ?? "SUMMARY").ToUpperInvariant())
                {
                    return BadRequest(new { detail = "Đoạn tóm tắt không đổi loại được. Muốn có đoạn Triệu chứng/Phòng trị, hãy dán lại bài và chọn đoạn nguyên văn." });
                }
            }
            else
            {
                if (!VerbatimUnitTypes.Contains(unit))
                {
                    return BadRequest(new { detail = $"Loại nội dung '{dto.UnitType}' không hợp lệ. Chỉ chấp nhận: SYMPTOMS, CAUSE_CONDITIONS, PREVENTION, TREATMENT, SUMMARY." });
                }
                if (!string.Equals(source.UnitType, unit, StringComparison.OrdinalIgnoreCase))
                {
                    source.UnitType = unit;
                    source.ContentType = ContentTypeForUnit(unit);
                    changed = true;
                }
            }
        }

        if (dto.EvidenceText != null && dto.EvidenceText.Trim() != (source.EvidenceText ?? string.Empty).Trim())
        {
            if (source.IsVerbatim)
            {
                return BadRequest(new { detail = "Đoạn trích dẫn nguyên văn không được phép chỉnh sửa nội dung theo Điều 25 Luật SHTT. Vui lòng sử dụng tính năng Tách đoạn." });
            }
            if (dto.EvidenceText.Trim().Length < 20)
            {
                return BadRequest(new { detail = "Đoạn trích phải có ít nhất 20 ký tự." });
            }
            source.EvidenceText = dto.EvidenceText.Trim();
            changed = true;
        }

        if (!changed)
        {
            return Ok(new { source_id = source.Id, is_manual_approved = source.IsManualApproved, reindex_status = "skipped" });
        }

        var wasApproved = source.IsManualApproved;
        source.IsManualApproved = false;
        source.ReviewerNotes = "Đã sửa đoạn, chờ duyệt lại";
        source.UpdatedAt = DateTime.UtcNow;
        await _dbContext.SaveChangesAsync();

        if (wasApproved)
        {
            await InvalidateHandbookArticlesAsync(new[] { source.ModelClass }, source.SourceTitle, "sửa nội dung và thu hồi duyệt");
        }

        var reindexStatus = await TriggerReindexAsync(source.Id.ToString(), "unapprove");
        return Ok(new { source_id = source.Id, is_manual_approved = false, reindex_status = reindexStatus });
    }

    // 4.2c2. POST /api/v1/knowledge/sources/{id}/split (Tách 1 đoạn đã lưu thành 2 hoặc nhiều đoạn)
    [HttpPost("sources/{id:guid}/split")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> SplitSourceUnit(Guid id, [FromBody] SplitSourceUnitRequestDto dto)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        if (dto.Parts == null || dto.Parts.Count < 2)
        {
            return BadRequest(new { detail = "Vui lòng cung cấp ít nhất 2 đoạn văn sau khi tách." });
        }

        var source = await _dbContext.KnowledgeSources.ExceptHandbook().FirstOrDefaultAsync(s => s.Id == id && !s.IsDeleted);
        if (source == null)
        {
            return NotFound(new { detail = "Không tìm thấy đoạn tri thức cần tách." });
        }

        // Kiểm tra độ dài mỗi đoạn con
        for (int i = 0; i < dto.Parts.Count; i++)
        {
            var p = (dto.Parts[i] ?? string.Empty).Trim();
            if (p.Length < 20)
            {
                return BadRequest(new { detail = $"Đoạn #{i + 1} quá ngắn (< 20 ký tự). Vui lòng chọn mốc ngắt hợp lý." });
            }
        }

        var now = DateTime.UtcNow;

        // 1. Cập nhật đoạn gốc thành Part 0
        source.EvidenceText = dto.Parts[0].Trim();
        source.IsManualApproved = false;
        source.ReviewerNotes = $"Đã tách đoạn vào ngày {now:dd/MM/yyyy HH:mm}";
        source.UpdatedAt = now;

        // 2. Tạo các đoạn mới cho Part 1..k
        var newSourceIds = new List<Guid> { source.Id };
        for (int i = 1; i < dto.Parts.Count; i++)
        {
            var newSource = new KnowledgeSource
            {
                Id = Guid.NewGuid(),
                ModelClass = source.ModelClass,
                PlantName = source.PlantName,
                DiseaseName = source.DiseaseName,
                SourceUrl = source.SourceUrl,
                SourceTitle = source.SourceTitle,
                Organization = source.Organization,
                PublishedDate = source.PublishedDate,
                SourceScope = source.SourceScope,
                SourceQuality = source.SourceQuality,
                MatchLevel = source.MatchLevel,
                HasCultivationTechnique = source.HasCultivationTechnique,
                UnitType = source.UnitType,
                ContentType = source.ContentType,
                EvidenceText = dto.Parts[i].Trim(),
                IsVerbatim = source.IsVerbatim,
                IsManualApproved = false,
                ReviewerNotes = $"Tách từ đoạn {source.Id} vào ngày {now:dd/MM/yyyy HH:mm}",
                CreatedAt = source.CreatedAt.AddMilliseconds(i * 100),
                UpdatedAt = now
            };
            _dbContext.KnowledgeSources.Add(newSource);
            newSourceIds.Add(newSource.Id);
        }

        await _dbContext.SaveChangesAsync();

        // Kích hoạt reindex unapprove cho đoạn gốc
        var reindexStatus = await TriggerReindexAsync(source.Id.ToString(), "unapprove");

        return Ok(new
        {
            message = $"Đã tách thành công thành {dto.Parts.Count} đoạn.",
            source_ids = newSourceIds,
            reindex_status = reindexStatus
        });
    }

    // 4.2d. POST /api/v1/knowledge/fetch-url (Tải HTML bài báo từ URL an toàn chống SSRF cho Admin)
    [HttpPost("fetch-url")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> FetchArticleUrl([FromBody] FetchUrlRequestDto dto, [FromServices] IMemoryCache cache, CancellationToken cancellationToken)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        var (currentUri, validationError) = await ValidateSafePublicUrlAsync(dto.Url, cancellationToken);
        if (currentUri == null)
        {
            return BadRequest(new { detail = validationError ?? "URL không hợp lệ." });
        }

        // Nhớ trang vừa tải 1 giờ: Admin bấm crawl lại thì không phải xin trang nguồn lần nữa (trang hay chặn khi bị hỏi dồn)
        var cacheKey = $"article-html:{currentUri.AbsoluteUri}";
        if (cache.TryGetValue(cacheKey, out FetchUrlResponseDto? cached) && cached != null)
        {
            return Ok(cached);
        }

        var fetched = await FetchPublicHtmlAsync(currentUri, cancellationToken);
        if (fetched.Html == null)
        {
            _logger.LogWarning("Không tải được bài từ {Host}: {Error}", currentUri.Host, fetched.Error);
            return fetched.ErrorStatus == 400
                ? BadRequest(new { detail = fetched.Error })
                : StatusCode(StatusCodes.Status422UnprocessableEntity, new { detail = fetched.Error });
        }

        var page = new FetchUrlResponseDto
        {
            Url = fetched.FinalUri!.ToString(),
            Html = fetched.Html
        };
        // Size 200 trên tổng 10.000: giữ tối đa khoảng 50 trang, không chiếm hết bộ nhớ đệm chung
        cache.Set(cacheKey, page, new MemoryCacheEntryOptions { Size = 200, AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(1) });
        return Ok(page);
    }

    // 4.2e. POST /api/v1/knowledge/verify-quotes (TASK-18-R4)
    // Kiểm tra câu "trích nguyên văn" AI đưa ra có thật trong trang nguồn không. Tải trang qua FetchPublicHtmlAsync (chống SSRF).
    private const int MaxVerifyItems = 8;
    private const int MaxVerifyUrls = 5;

    [HttpPost("verify-quotes")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> VerifyQuotes([FromBody] VerifyQuotesRequestDto dto, CancellationToken cancellationToken)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }
        var items = (dto.Items ?? new List<VerifyQuoteItemDto>())
            .Where(i => !string.IsNullOrWhiteSpace(i.Url))
            .Select(i => new VerifyQuoteItemDto { Url = i.Url.Trim(), Quote = i.Quote?.Trim() })
            .ToList();
        if (items.Count == 0)
        {
            return BadRequest(new { detail = "Không có link nào để kiểm tra." });
        }
        if (items.Count > MaxVerifyItems || items.Select(i => i.Url).Distinct().Count() > MaxVerifyUrls)
        {
            return BadRequest(new { detail = $"Kiểm tra tối đa {MaxVerifyItems} câu trích trên {MaxVerifyUrls} link mỗi lần." });
        }

        // Tải mỗi link một lần, song song
        var pages = new Dictionary<string, (string? Text, string? Error, bool Invalid)>();
        var tasks = items.Select(i => i.Url).Distinct().Select(async url =>
        {
            var (uri, invalid) = await ValidateSafePublicUrlAsync(url, cancellationToken);
            if (uri == null) return (url, (Text: (string?)null, Error: invalid, Invalid: true));
            var fetched = await FetchPublicHtmlAsync(uri, cancellationToken);
            return fetched.Html == null
                ? (url, (Text: (string?)null, Error: fetched.Error, Invalid: fetched.ErrorStatus == 400))
                : (url, (Text: QuoteMatcher.HtmlToText(fetched.Html), Error: (string?)null, Invalid: false));
        });
        foreach (var (url, page) in await Task.WhenAll(tasks))
        {
            pages[url] = page;
        }

        var results = items.Select(i =>
        {
            var page = pages[i.Url];
            if (page.Text == null)
            {
                return new VerifyQuoteResultDto
                {
                    Url = i.Url,
                    Quote = i.Quote,
                    Status = page.Invalid ? "INVALID_URL" : "FETCH_FAILED",
                    Detail = page.Error
                };
            }
            if (string.IsNullOrWhiteSpace(i.Quote))
            {
                return new VerifyQuoteResultDto { Url = i.Url, Status = "NO_QUOTE", Detail = "Trang mở được nhưng không có câu trích để đối chiếu." };
            }
            var m = QuoteMatcher.Match(page.Text, i.Quote);
            return new VerifyQuoteResultDto
            {
                Url = i.Url,
                Quote = i.Quote,
                Status = m.Status,
                Score = m.Score,
                PageSnippet = m.PageSnippet,
                MissingNumbers = m.MissingNumbers
            };
        }).ToList();

        return Ok(new { results });
    }

    private sealed record SafeFetchResult(string? Html, Uri? FinalUri, int ErrorStatus, string? Error);

    /// <summary>
    /// Tải HTML từ URL công khai, chống SSRF (chặn IP nội bộ lúc kết nối, kiểm tra lại từng lần chuyển hướng,
    /// tối đa 3 lần), tối đa 2 MB, hết giờ 45 giây. Dùng chung cho fetch-url và verify-quotes.
    /// ErrorStatus: 400 = URL không an toàn, 422 = trang không tải được.
    /// </summary>
    private async Task<SafeFetchResult> FetchPublicHtmlAsync(Uri currentUri, CancellationToken cancellationToken)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        cts.CancelAfter(TimeSpan.FromSeconds(45));

        using var handler = new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseProxy = false,
            ConnectTimeout = TimeSpan.FromSeconds(10),
            AutomaticDecompression = DecompressionMethods.All,
            ConnectCallback = async (context, token) =>
            {
                var hostIps = await Dns.GetHostAddressesAsync(context.DnsEndPoint.Host, token);
                var safeIps = hostIps.Where(ip => !IsPrivateOrReservedIp(ip)).ToArray();
                if (safeIps.Length == 0 || safeIps.Length != hostIps.Length)
                {
                    throw new HttpRequestException("Địa chỉ IP đích nằm trong dải mạng nội bộ bị chặn (SSRF protection).");
                }

                Exception? lastEx = null;
                foreach (var ip in safeIps)
                {
                    var socket = new Socket(ip.AddressFamily, SocketType.Stream, ProtocolType.Tcp)
                    {
                        NoDelay = true
                    };
                    try
                    {
                        await socket.ConnectAsync(ip, context.DnsEndPoint.Port, token);
                        return new NetworkStream(socket, ownsSocket: true);
                    }
                    catch (Exception ex)
                    {
                        socket.Dispose();
                        lastEx = ex;
                    }
                }
                throw lastEx ?? new HttpRequestException("Không thể kết nối tới máy chủ bài báo.");
            }
        };

        using var httpClient = new HttpClient(handler)
        {
            Timeout = TimeSpan.FromSeconds(45)
        };

        try
        {
            HttpResponseMessage? response = null;
            const int maxRedirects = 3;

            for (int hop = 0; hop <= maxRedirects; hop++)
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, currentUri);
                req.Headers.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36");
                req.Headers.TryAddWithoutValidation("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
                req.Headers.TryAddWithoutValidation("Accept-Language", "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7");

                response?.Dispose();
                response = await httpClient.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cts.Token);

                var statusCode = (int)response.StatusCode;
                if (statusCode is 301 or 302 or 303 or 307 or 308 && response.Headers.Location != null)
                {
                    if (hop == maxRedirects)
                    {
                        response.Dispose();
                        return new SafeFetchResult(null, null, 422, "Trang web chuyển hướng quá nhiều lần. Vui lòng mở trang gốc và nhấn Ctrl+A, Ctrl+C để copy thủ công.");
                    }

                    var nextUri = response.Headers.Location.IsAbsoluteUri
                        ? response.Headers.Location
                        : new Uri(currentUri, response.Headers.Location);

                    var (validatedNext, redirectErr) = await ValidateSafePublicUrlAsync(nextUri.ToString(), cts.Token);
                    if (validatedNext == null)
                    {
                        response.Dispose();
                        return new SafeFetchResult(null, null, 400, redirectErr ?? "Chuyển hướng sang URL không an toàn (SSRF protection).");
                    }

                    currentUri = validatedNext;
                    continue;
                }

                break;
            }

            if (response == null)
            {
                return new SafeFetchResult(null, null, 422, "Trang web không phản hồi. Vui lòng mở trang gốc và nhấn Ctrl+A, Ctrl+C để copy thủ công.");
            }

            using (response)
            {
                if (!response.IsSuccessStatusCode)
                {
                    return new SafeFetchResult(null, null, 422, $"Trang web không cho phép tải tự động hoặc phản hồi lỗi (HTTP {(int)response.StatusCode}). Vui lòng mở trang gốc và nhấn Ctrl+A, Ctrl+C để copy thủ công.");
                }

                var mediaType = response.Content.Headers.ContentType?.MediaType;
                if (!string.IsNullOrWhiteSpace(mediaType) &&
                    !mediaType.Contains("html", StringComparison.OrdinalIgnoreCase) &&
                    !mediaType.Contains("xml", StringComparison.OrdinalIgnoreCase) &&
                    !mediaType.StartsWith("text/", StringComparison.OrdinalIgnoreCase))
                {
                    return new SafeFetchResult(null, null, 422, $"URL trả về định dạng '{mediaType}' không phải trang web HTML. Vui lòng copy nội dung thủ công.");
                }

                var html = await ReadLimitedHtmlAsync(response.Content, maxBytes: 2 * 1024 * 1024, cts.Token);
                if (string.IsNullOrWhiteSpace(html))
                {
                    return new SafeFetchResult(null, null, 422, "Trang web trả về nội dung trống (có thể trang dùng JavaScript render). Vui lòng mở trang gốc và nhấn Ctrl+A, Ctrl+C để copy thủ công.");
                }

                return new SafeFetchResult(html, currentUri, 0, null);
            }
        }
        catch (HttpRequestException ex)
        {
            _logger.LogWarning(ex, "Failed to fetch article URL safely: {Url}", currentUri);
            if (ex.Message.Contains("SSRF", StringComparison.OrdinalIgnoreCase))
            {
                return new SafeFetchResult(null, null, 400, ex.Message);
            }
            return new SafeFetchResult(null, null, 422, "Trang web không cho phép tải tự động hoặc phản hồi lỗi. Vui lòng mở trang gốc và nhấn Ctrl+A, Ctrl+C để copy thủ công.");
        }
        catch (OperationCanceledException)
        {
            return new SafeFetchResult(null, null, 422, "Hết thời gian chờ tải trang web (45s). Vui lòng mở trang gốc và nhấn Ctrl+A, Ctrl+C để copy thủ công.");
        }
    }

    // 4.3. POST /api/v1/knowledge/ingestions (Nhập bài báo - Bước 1: Dán văn bản, AI gợi ý đoạn)
    [HttpPost("ingestions")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> IngestArticle([FromBody] IngestArticleRequestDto dto)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        var result = await _ingestionService.IngestAsync(dto, CancellationToken.None);
        return result.Status == ServiceStatus.Ok ? Ok(result.Value) : IngestionError(result);
    }

    // 4.4. POST /api/v1/knowledge/ingestions/{ingestion_id}/commit (Nhập bài báo - Bước 2: Admin tick chọn đoạn = Duyệt)
    [HttpPost("ingestions/{ingestionId}/commit")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> CommitIngestion(string ingestionId, [FromBody] CommitIngestionRequestDto dto)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        var result = await _ingestionService.CommitAsync(ingestionId, dto, CancellationToken.None);
        if (result.Status == ServiceStatus.Ok && result.Value is { } saved)
        {
            // Đoạn vừa nhập ghi liều khác bài Sổ tay: rút bài khỏi Lavi rồi dựng lại chỉ mục lần nữa
            var ids = saved.CreatedSourceIds.Select(Guid.Parse).ToList();
            if (await _handbookSync.FlagContradictedAsync(ids, CancellationToken.None) > 0) await TriggerReindexAsync(null, "manual");
        }
        return result.Status == ServiceStatus.Ok
            ? StatusCode(StatusCodes.Status201Created, result.Value)
            : IngestionError(result);
    }

    private IActionResult IngestionError<T>(ServiceResult<T> result) where T : class => result.Status switch
    {
        ServiceStatus.Gone => StatusCode(StatusCodes.Status410Gone, new { detail = result.Detail }),
        _ => BadRequest(new { detail = result.Detail })
    };

    // 4.5. GET /api/v1/knowledge/reindex-status (Xem trạng thái reindex của Agent Service)
    [HttpGet("reindex-status")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> GetReindexStatus()
    {
        try
        {
            var httpClient = _httpClientFactory.CreateClient("AgentServiceClient");
            var internalKey = GetInternalApiKey();

            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            using var request = new HttpRequestMessage(HttpMethod.Get, "/internal/reindex/status");
            request.Headers.Add("X-Internal-Key", internalKey);

            var response = await httpClient.SendAsync(request, cts.Token);
            if (response.IsSuccessStatusCode)
            {
                var content = await response.Content.ReadAsStringAsync(cts.Token);
                return Content(content, "application/json");
            }

            return StatusCode((int)response.StatusCode, new { detail = "Không lấy được trạng thái reindex từ Agent service." });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Lỗi kết nối tới Agent service để lấy reindex status.");
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { detail = "Agent service chưa sẵn sàng hoặc không phản hồi." });
        }
    }

    // 5. DELETE /api/v1/knowledge/sources/{id}
    [HttpDelete("sources/{id:guid}")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> DeleteSource(Guid id)
    {
        var item = await _dbContext.KnowledgeSources.ExceptHandbook().FirstOrDefaultAsync(s => s.Id == id);
        if (item == null) return NotFound(new { message = "Không tìm thấy nguồn dữ liệu." });

        var now = DateTime.UtcNow;
        item.IsDeleted = true;
        item.UpdatedAt = now;

        // Cascade xóa mềm các gợi ý vật tư liên kết với đoạn trích này
        var relatedSuggestions = await _dbContext.ProductSuggestions
            .Where(ps => ps.KnowledgeSourceId == id && !ps.IsDeleted)
            .ToListAsync();
        foreach (var s in relatedSuggestions)
        {
            s.IsDeleted = true;
            s.UpdatedAt = now;
        }

        await _dbContext.SaveChangesAsync();

        if (item.IsManualApproved)
        {
            await InvalidateHandbookArticlesAsync(new[] { item.ModelClass }, item.SourceTitle, "xóa");
        }

        await TriggerReindexAsync(item.Id.ToString(), "delete");

        return Ok(new { message = "Đã xóa nguồn dữ liệu thành công." });
    }

    // 5b. POST /api/v1/knowledge/sources/batch-delete
    [HttpPost("sources/batch-delete")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> BatchDeleteSources([FromBody] List<Guid> ids)
    {
        if (ids == null || ids.Count == 0)
        {
            return BadRequest(new { detail = "Danh sách ID xóa không được để trống." });
        }

        var items = await _dbContext.KnowledgeSources.ExceptHandbook()
            .Where(s => ids.Contains(s.Id) && !s.IsDeleted)
            .ToListAsync();

        if (items.Count == 0)
        {
            return Ok(new { message = "Không có đoạn nào cần xóa.", deleted_count = 0 });
        }

        var now = DateTime.UtcNow;
        foreach (var item in items)
        {
            item.IsDeleted = true;
            item.UpdatedAt = now;
        }

        // Cascade xóa mềm các gợi ý vật tư liên kết với các đoạn trích bị xóa
        var relatedSuggestions = await _dbContext.ProductSuggestions
            .Where(ps => ids.Contains(ps.KnowledgeSourceId) && !ps.IsDeleted)
            .ToListAsync();
        foreach (var s in relatedSuggestions)
        {
            s.IsDeleted = true;
            s.UpdatedAt = now;
        }

        await _dbContext.SaveChangesAsync();

        await InvalidateHandbookArticlesAsync(items.Where(s => s.IsManualApproved).Select(s => s.ModelClass), "nhiều nguồn", "xóa");

        // Agent chỉ nhận action approve/unapprove/delete/manual (Literal trong app/main.py);
        // "batch_delete" bị 422 → không reindex → Lavi vẫn trích đoạn đã xóa. Agent rebuild toàn bộ nên dùng "delete".
        await TriggerReindexAsync(items.First().Id.ToString(), "delete");

        return Ok(new { message = $"Đã xóa thành công {items.Count} đoạn tri thức.", deleted_count = items.Count });
    }

    // 6. GET /api/v1/knowledge/export
    [HttpGet("export")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> ExportCsv()
    {
        var sources = await _dbContext.KnowledgeSources.ExceptHandbook()
            .Where(s => !s.IsDeleted)
            .OrderBy(s => s.ModelClass)
            .ToListAsync();

        var sb = new StringBuilder();
        // UTF-8 BOM for Excel support
        sb.Append('\uFEFF');
        sb.AppendLine("ID,Model_Class,Plant_Name,Disease_Name,Source_Title,Organization,Published_Date,Source_Scope,Source_URL,Content_Type,Has_Cultivation,Match_Level,Source_Quality,Is_Manual_Approved,Evidence_Text,Reviewer_Notes,Created_At");

        foreach (var s in sources)
        {
            var title = EscapeCsv(s.SourceTitle);
            var org = EscapeCsv(s.Organization);
            var pubDate = EscapeCsv(s.PublishedDate ?? "Không ghi ngày");
            var scope = EscapeCsv(s.SourceScope ?? "Việt Nam");
            var url = EscapeCsv(s.SourceUrl);
            var match = EscapeCsv(s.MatchLevel ?? "Khớp trực tiếp");
            var evidence = EscapeCsv(s.EvidenceText ?? "");
            var notes = EscapeCsv(s.ReviewerNotes ?? "");
            var hasCultivation = s.HasCultivationTechnique ? "Có" : "Không";

            sb.AppendLine($"{s.Id},{EscapeCsv(s.ModelClass)},{EscapeCsv(s.PlantName)},{EscapeCsv(s.DiseaseName)},{title},{org},{pubDate},{scope},{url},{EscapeCsv(s.ContentType)},{hasCultivation},{match},{EscapeCsv(s.SourceQuality)},{s.IsManualApproved},{evidence},{notes},{s.CreatedAt:yyyy-MM-dd HH:mm}");
        }

        var bytes = Encoding.UTF8.GetBytes(sb.ToString());
        return File(bytes, "text/csv", $"Lavitree_Knowledge_Sources_{DateTime.UtcNow:yyyyMMdd}.csv");
    }

    private static string EscapeCsv(string? value)
    {
        if (string.IsNullOrEmpty(value)) return "";
        // BUG-33: ô bắt đầu bằng = + - @ (hoặc tab / xuống dòng) bị Excel hiểu là công thức (CSV injection).
        // Thêm dấu ' phía trước để Excel hiện nguyên văn, không chạy.
        if ("=+-@\t\r".IndexOf(value[0]) >= 0)
        {
            value = "'" + value;
        }
        if (value.Contains(',') || value.Contains('"') || value.Contains('\n') || value.Contains('\r'))
        {
            return $"\"{value.Replace("\"", "\"\"")}\"";
        }
        return value;
    }

    private Task<string> TriggerReindexAsync(string? sourceId, string action) =>
        _agentClient.TriggerReindexAsync(sourceId, action);


    private string GetInternalApiKey()
    {
        var key = Environment.GetEnvironmentVariable("INTERNAL_API_SECRET")
               ?? _configuration["InternalApi:Secret"]
               ?? _configuration["INTERNAL_API_SECRET"];

        if (string.IsNullOrWhiteSpace(key))
        {
            throw new InvalidOperationException("Biến môi trường INTERNAL_API_SECRET chưa được cấu hình. Hệ thống từ chối thực hiện tác vụ nội bộ theo nguyên tắc Fail-Closed.");
        }

        return key;
    }

    private const string KnowledgeBucketName = "lavitree-images";

    private static bool IsPrivateOrReservedIp(IPAddress ip)
    {
        if (ip.IsIPv4MappedToIPv6)
        {
            ip = ip.MapToIPv4();
        }

        if (IPAddress.IsLoopback(ip))
        {
            return true;
        }

        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = ip.GetAddressBytes();
            if (b[0] == 0) return true;                                  // 0.0.0.0/8
            if (b[0] == 10) return true;                                 // 10.0.0.0/8
            if (b[0] == 127) return true;                                // 127.0.0.0/8
            if (b[0] == 169 && b[1] == 254) return true;                 // 169.254.0.0/16 (Link-local & Cloud Metadata)
            if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return true;    // 172.16.0.0/12
            if (b[0] == 192 && b[1] == 168) return true;                 // 192.168.0.0/16
            if (b[0] == 100 && b[1] >= 64 && b[1] <= 127) return true;   // 100.64.0.0/10 (CGNAT)
            if (b[0] == 192 && b[1] == 0 && b[2] == 0) return true;      // 192.0.0.0/24
            if (b[0] == 192 && b[1] == 0 && b[2] == 2) return true;      // 192.0.2.0/24
            if (b[0] == 198 && (b[1] == 18 || b[1] == 19)) return true;  // 198.18.0.0/15
            if (b[0] == 198 && b[1] == 51 && b[2] == 100) return true;   // 198.51.100.0/24
            if (b[0] == 203 && b[1] == 0 && b[2] == 113) return true;    // 203.0.113.0/24
            if (b[0] >= 224) return true;                                // 224.0.0.0/4 Multicast & 240.0.0.0/4 Reserved
            return false;
        }

        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            if (ip.Equals(IPAddress.IPv6Any) || ip.Equals(IPAddress.IPv6None)) return true;
            if (ip.IsIPv6LinkLocal || ip.IsIPv6Multicast || ip.IsIPv6SiteLocal || ip.IsIPv6Teredo) return true;
            var b = ip.GetAddressBytes();
            if ((b[0] & 0xFE) == 0xFC) return true;                      // fc00::/7 Unique Local
            if (b[0] == 0xFE && (b[1] & 0xC0) == 0x80) return true;      // fe80::/10 Link Local
            // 64:ff9b::/96 & 64:ff9b:1::/48 (NAT64 có thể nhúng IPv4 nội bộ)
            if (b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xFF && b[3] == 0x9B) return true;
            // 2002::/16 (6to4 nhúng IPv4 ở 2 byte tiếp theo)
            if (b[0] == 0x20 && b[1] == 0x02) return true;
            // ::/96 (IPv4-compatible IPv6 đã deprecated)
            if (b.Take(12).All(x => x == 0)) return true;
            return false;
        }

        return true;
    }

    private static async Task<(Uri? Uri, string? Error)> ValidateSafePublicUrlAsync(string rawUrl, CancellationToken ct)
    {
        if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out var uri))
        {
            return (null, "Đường dẫn URL không hợp lệ.");
        }

        if (!string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            return (null, "Chỉ hỗ trợ giao thức http:// hoặc https://.");
        }

        var host = uri.DnsSafeHost.Trim().TrimEnd('.').ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(host) ||
            host == "localhost" ||
            host == "127.0.0.1" ||
            host == "0.0.0.0" ||
            host == "::1" ||
            host.EndsWith(".local", StringComparison.Ordinal) ||
            host.EndsWith(".internal", StringComparison.Ordinal) ||
            host.EndsWith(".localhost", StringComparison.Ordinal))
        {
            return (null, "URL không được phép trỏ tới địa chỉ nội bộ (SSRF protection).");
        }

        if (IPAddress.TryParse(host, out var literalIp))
        {
            if (IsPrivateOrReservedIp(literalIp))
            {
                return (null, "URL không được phép trỏ tới IP mạng nội bộ hoặc riêng tư (SSRF protection).");
            }
            return (uri, null);
        }

        IPAddress[] addresses;
        try
        {
            addresses = await Dns.GetHostAddressesAsync(host, ct);
        }
        catch (Exception)
        {
            return (null, "Không thể phân giải tên miền của URL này.");
        }

        if (addresses.Length == 0 || addresses.Any(IsPrivateOrReservedIp))
        {
            return (null, "Tên miền trỏ tới địa chỉ IP nội bộ hoặc không hợp lệ (SSRF protection).");
        }

        return (uri, null);
    }

    private static async Task<string> ReadLimitedHtmlAsync(HttpContent content, int maxBytes, CancellationToken ct)
    {
        await using var stream = await content.ReadAsStreamAsync(ct);
        using var ms = new MemoryStream();
        var buffer = new byte[16384];
        var totalRead = 0;

        while (totalRead < maxBytes)
        {
            var toRead = Math.Min(buffer.Length, maxBytes - totalRead);
            var read = await stream.ReadAsync(buffer.AsMemory(0, toRead), ct);
            if (read == 0) break;
            ms.Write(buffer, 0, read);
            totalRead += read;
        }

        var bytes = ms.ToArray();
        var encoding = Encoding.UTF8;
        var charset = content.Headers.ContentType?.CharSet?.Trim('"', '\'', ' ');
        if (!string.IsNullOrWhiteSpace(charset))
        {
            try
            {
                encoding = Encoding.GetEncoding(charset);
            }
            catch
            {
                encoding = Encoding.UTF8;
            }
        }

        return encoding.GetString(bytes);
    }
    private static readonly HashSet<string> AllowedImageExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".jpg", ".jpeg", ".png", ".webp"
    };

    // =========================================================================
    // 5. QUẢN LÝ ẢNH TRIỆU CHỨNG (TASK-15 PHA 2)
    // =========================================================================

    // 5.1. GET /api/v1/knowledge/images
    [HttpGet("images")]
    public async Task<IActionResult> GetKnowledgeImages(
        [FromQuery] string? model_class = null,
        [FromQuery] string? plant_part = null,
        [FromQuery] bool? is_approved = null,
        [FromQuery] string? search = null,
        [FromQuery] string? source_url = null,
        CancellationToken cancellationToken = default)
    {
        var isAdmin = User.IsExpertOrAdmin();

        var query = _dbContext.KnowledgeImages
            .AsNoTracking()
            .Where(img => !img.IsDeleted);

        // Khách hoặc người dùng thường chỉ thấy ảnh đã duyệt
        if (!isAdmin)
        {
            query = query.Where(img => img.IsManualApproved);
        }
        else if (is_approved.HasValue)
        {
            query = query.Where(img => img.IsManualApproved == is_approved.Value);
        }

        if (!string.IsNullOrWhiteSpace(model_class))
        {
            query = query.Where(img => img.ModelClass == model_class.Trim());
        }

        if (!string.IsNullOrWhiteSpace(source_url))
        {
            var sUrl = source_url.Trim();
            var sUrlNoSlash = sUrl.TrimEnd('/');
            query = query.Where(img => img.SourceUrl == sUrl || img.SourceUrl == sUrlNoSlash || img.SourceUrl == sUrlNoSlash + "/");
        }

        if (!string.IsNullOrWhiteSpace(plant_part))
        {
            query = query.Where(img => img.PlantPart == plant_part.Trim().ToUpperInvariant());
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim().ToLower();
            query = query.Where(img =>
                img.Caption.ToLower().Contains(s) ||
                img.Credit.ToLower().Contains(s) ||
                img.ModelClass.ToLower().Contains(s));
        }

        // Ảnh lá rời của bộ PlantVillage xếp sau, để trợ lý và Sổ tay (lấy vài ảnh đầu) ưu tiên ảnh ngoài vườn
        var list = await query
            .OrderBy(img => img.Credit.StartsWith("PlantVillage"))
            .ThenByDescending(img => img.CreatedAt)
            .ToListAsync(cancellationToken);

        var dtoList = list.Select(img =>
        {
            var classMeta = All38Classes.FirstOrDefault(c => c.ModelClass == img.ModelClass);
            var displayUrl = !string.IsNullOrWhiteSpace(img.StorageKey)
                ? _minioStorageService.GetPublicUrl(KnowledgeBucketName, img.StorageKey)
                : (img.ImageUrl ?? string.Empty);

            return new KnowledgeImageDto
            {
                Id = img.Id,
                ModelClass = img.ModelClass,
                PlantName = classMeta?.PlantName ?? "Cây trồng",
                DiseaseName = classMeta?.DiseaseName ?? img.ModelClass,
                SourceUrl = img.SourceUrl,
                ImageUrl = displayUrl,
                StorageKey = img.StorageKey,
                Caption = img.Caption,
                PlantPart = img.PlantPart,
                Credit = img.Credit,
                LicenseNote = img.LicenseNote,
                IsManualApproved = img.IsManualApproved,
                CreatedAt = img.CreatedAt
            };
        }).ToList();

        return Ok(dtoList);
    }

    // 5.2. POST /api/v1/knowledge/images (Admin tải ảnh lên MinIO hoặc dán HTTPS URL)
    [HttpPost("images")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    [Consumes("multipart/form-data")]
    public async Task<IActionResult> CreateKnowledgeImage(
        [FromForm] CreateKnowledgeImageRequestDto dto,
        [FromForm] IFormFile? file = null,
        CancellationToken cancellationToken = default)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        var classMeta = All38Classes.FirstOrDefault(c => c.ModelClass == dto.ModelClass);
        if (classMeta == null)
        {
            return BadRequest(new { detail = $"Mã lớp '{dto.ModelClass}' không thuộc 38 lớp được hỗ trợ." });
        }

        if (!dto.SourceUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
            !dto.SourceUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            return BadRequest(new { detail = "Đường dẫn bài viết gốc (source_url) phải là URL hợp lệ." });
        }

        string? storageKey = null;
        string? externalImageUrl = null;

        if (file != null && file.Length > 0)
        {
            var ext = Path.GetExtension(file.FileName);
            if (string.IsNullOrEmpty(ext) || !AllowedImageExtensions.Contains(ext))
            {
                return BadRequest(new { detail = "Định dạng tệp không được hỗ trợ. Chỉ chấp nhận .jpg, .jpeg, .png, .webp." });
            }

            if (file.Length > 10 * 1024 * 1024)
            {
                return BadRequest(new { detail = "Kích thước tệp vượt quá giới hạn 10MB." });
            }

            byte[] cleanImage;
            try
            {
                await using var origStream = file.OpenReadStream();
                cleanImage = await ImageMetadataStripper.StripAsync(origStream, cancellationToken);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Lỗi giải mã hoặc xóa metadata của ảnh tải lên.");
                return UnprocessableEntity(new { detail = "Tệp hình ảnh bị lỗi cấu trúc hoặc không thể giải mã." });
            }

            var objectName = $"knowledge-images/{Guid.NewGuid():N}_{dto.PlantPart.ToLowerInvariant()}{ext}";
            var contentType = ext.ToLowerInvariant() switch
            {
                ".jpg" or ".jpeg" => "image/jpeg",
                ".png" => "image/png",
                ".webp" => "image/webp",
                _ => "application/octet-stream"
            };

            try
            {
                using var memStream = new MemoryStream(cleanImage);
                await _minioStorageService.UploadFileAsync(
                    KnowledgeBucketName,
                    objectName,
                    memStream,
                    contentType,
                    cancellationToken);
                storageKey = objectName;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Lỗi tải ảnh triệu chứng lên MinIO.");
                return StatusCode(StatusCodes.Status502BadGateway, new { detail = "Lỗi khi lưu trữ ảnh lên dịch vụ MinIO." });
            }
        }
        else if (!string.IsNullOrWhiteSpace(dto.ImageUrl))
        {
            var trimmedUrl = dto.ImageUrl.Trim();
            if (!trimmedUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                return BadRequest(new { detail = "Ảnh ngoài bắt buộc phải sử dụng giao thức HTTPS bảo mật (https://)." });
            }
            externalImageUrl = trimmedUrl;
        }
        else
        {
            return BadRequest(new { detail = "Vui lòng đính kèm tệp ảnh tải lên hoặc cung cấp đường dẫn ảnh ngoài (https://)." });
        }

        var imageEntity = new KnowledgeImage
        {
            ModelClass = dto.ModelClass.Trim(),
            SourceUrl = NormalizeUrl(dto.SourceUrl),
            ImageUrl = externalImageUrl,
            StorageKey = storageKey,
            Caption = dto.Caption.Trim(),
            PlantPart = dto.PlantPart.Trim().ToUpperInvariant(),
            Credit = dto.Credit.Trim(),
            LicenseNote = dto.LicenseNote?.Trim(),
            IsManualApproved = dto.IsManualApproved ?? true,
            CreatedAt = DateTime.UtcNow
        };

        _dbContext.KnowledgeImages.Add(imageEntity);
        await _dbContext.SaveChangesAsync(cancellationToken);

        var displayUrl = !string.IsNullOrWhiteSpace(imageEntity.StorageKey)
            ? _minioStorageService.GetPublicUrl(KnowledgeBucketName, imageEntity.StorageKey)
            : (imageEntity.ImageUrl ?? string.Empty);

        return StatusCode(StatusCodes.Status201Created, new KnowledgeImageDto
        {
            Id = imageEntity.Id,
            ModelClass = imageEntity.ModelClass,
            PlantName = classMeta.PlantName,
            DiseaseName = classMeta.DiseaseName,
            SourceUrl = imageEntity.SourceUrl,
            ImageUrl = displayUrl,
            StorageKey = imageEntity.StorageKey,
            Caption = imageEntity.Caption,
            PlantPart = imageEntity.PlantPart,
            Credit = imageEntity.Credit,
            LicenseNote = imageEntity.LicenseNote,
            IsManualApproved = imageEntity.IsManualApproved,
            CreatedAt = imageEntity.CreatedAt
        });
    }

    // 5.3. PATCH /api/v1/knowledge/images/{id}/approve (Admin duyệt / bỏ duyệt ảnh)
    [HttpPatch("images/{id}/approve")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> ApproveKnowledgeImage(
        int id,
        [FromBody] ApproveKnowledgeImageRequestDto dto,
        CancellationToken cancellationToken = default)
    {
        var image = await _dbContext.KnowledgeImages.FirstOrDefaultAsync(img => img.Id == id && !img.IsDeleted, cancellationToken);
        if (image == null)
        {
            return NotFound(new { detail = "Không tìm thấy ảnh triệu chứng." });
        }

        image.IsManualApproved = dto.IsApproved;
        image.UpdatedAt = DateTime.UtcNow;

        await _dbContext.SaveChangesAsync(cancellationToken);

        return Ok(new { message = $"Đã cập nhật trạng thái duyệt ảnh #{id}.", is_approved = image.IsManualApproved });
    }

    // 5.3b. PATCH /api/v1/knowledge/images/{id} (Admin sửa thông tin ảnh)
    public class UpdateKnowledgeImageRequestDto
    {
        [JsonPropertyName("model_class")]
        public string? ModelClass { get; set; }

        [JsonPropertyName("caption")]
        public string? Caption { get; set; }

        [JsonPropertyName("plant_part")]
        public string? PlantPart { get; set; }

        [JsonPropertyName("credit")]
        public string? Credit { get; set; }

        [JsonPropertyName("source_url")]
        public string? SourceUrl { get; set; }
    }

    [HttpPatch("images/{id}")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> UpdateKnowledgeImage(
        int id,
        [FromBody] UpdateKnowledgeImageRequestDto dto,
        CancellationToken cancellationToken = default)
    {
        var image = await _dbContext.KnowledgeImages.FirstOrDefaultAsync(img => img.Id == id && !img.IsDeleted, cancellationToken);
        if (image == null)
        {
            return NotFound(new { detail = "Không tìm thấy ảnh triệu chứng." });
        }

        if (!string.IsNullOrWhiteSpace(dto.ModelClass))
        {
            var classMeta = All38Classes.FirstOrDefault(c => c.ModelClass == dto.ModelClass.Trim());
            if (classMeta == null)
            {
                return BadRequest(new { detail = $"Mã lớp '{dto.ModelClass}' không thuộc 38 lớp được hỗ trợ." });
            }
            image.ModelClass = classMeta.ModelClass;
        }

        if (dto.Caption != null)
        {
            var cap = dto.Caption.Trim();
            if (string.IsNullOrWhiteSpace(cap))
            {
                return BadRequest(new { detail = "Chú thích / Mô tả triệu chứng không được để trống." });
            }
            image.Caption = cap;
        }

        if (!string.IsNullOrWhiteSpace(dto.PlantPart))
        {
            image.PlantPart = dto.PlantPart.Trim().ToUpperInvariant();
        }

        if (dto.Credit != null)
        {
            var cred = dto.Credit.Trim();
            if (string.IsNullOrWhiteSpace(cred))
            {
                return BadRequest(new { detail = "Nguồn / Tác giả sở hữu ảnh không được để trống." });
            }
            image.Credit = cred;
        }

        if (dto.SourceUrl != null)
        {
            var src = dto.SourceUrl.Trim();
            if (!src.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                !src.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                return BadRequest(new { detail = "Đường dẫn bài viết gốc (source_url) phải là URL hợp lệ." });
            }
            image.SourceUrl = src;
        }

        image.UpdatedAt = DateTime.UtcNow;
        await _dbContext.SaveChangesAsync(cancellationToken);

        var updatedMeta = All38Classes.FirstOrDefault(c => c.ModelClass == image.ModelClass);
        var displayUrl = !string.IsNullOrWhiteSpace(image.StorageKey)
            ? _minioStorageService.GetPublicUrl(KnowledgeBucketName, image.StorageKey)
            : (image.ImageUrl ?? string.Empty);

        return Ok(new KnowledgeImageDto
        {
            Id = image.Id,
            ModelClass = image.ModelClass,
            PlantName = updatedMeta?.PlantName ?? string.Empty,
            DiseaseName = updatedMeta?.DiseaseName ?? string.Empty,
            SourceUrl = image.SourceUrl,
            ImageUrl = displayUrl,
            StorageKey = image.StorageKey,
            Caption = image.Caption,
            PlantPart = image.PlantPart,
            Credit = image.Credit,
            LicenseNote = image.LicenseNote,
            IsManualApproved = image.IsManualApproved,
            CreatedAt = image.CreatedAt
        });
    }

    // 5.4. DELETE /api/v1/knowledge/images/{id} (Admin gỡ ảnh)
    [HttpDelete("images/{id}")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> DeleteKnowledgeImage(
        int id,
        CancellationToken cancellationToken = default)
    {
        var image = await _dbContext.KnowledgeImages.FirstOrDefaultAsync(img => img.Id == id && !img.IsDeleted, cancellationToken);
        if (image == null)
        {
            return NotFound(new { detail = "Không tìm thấy ảnh triệu chứng." });
        }

        image.IsDeleted = true;
        image.UpdatedAt = DateTime.UtcNow;

        await _dbContext.SaveChangesAsync(cancellationToken);

        return Ok(new { message = $"Đã xóa ảnh triệu chứng #{id} thành công." });
    }

    // =========================================================================
    // 6. GỢI Ý VẬT TƯ & THUỐC TỪ TRI THỨC (TASK-15 PHA 3)
    // =========================================================================

    // 6.1. GET /api/v1/knowledge/product-suggestions
    [HttpGet("product-suggestions")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> GetProductSuggestions(
        [FromQuery] string? model_class = null,
        [FromQuery] string? kind = null,
        [FromQuery] string? status = null,
        [FromQuery] string? search = null,
        [FromQuery] int? productId = null,
        CancellationToken cancellationToken = default)
    {
        // 1. Tự động đồng bộ soft-delete các gợi ý mồ côi (nếu đoạn trích liên quan đã bị xóa mềm hoặc xóa hẳn trước đó)
        var orphanedSuggestions = await _dbContext.ProductSuggestions
            .Include(ps => ps.KnowledgeSource)
            .Where(ps => !ps.IsDeleted && (ps.KnowledgeSource == null || ps.KnowledgeSource.IsDeleted))
            .ToListAsync(cancellationToken);

        if (orphanedSuggestions.Count > 0)
        {
            var now = DateTime.UtcNow;
            foreach (var os in orphanedSuggestions)
            {
                os.IsDeleted = true;
                os.UpdatedAt = now;
            }
            await _dbContext.SaveChangesAsync(cancellationToken);
        }

        // 2. Chỉ truy vấn các gợi ý còn hiệu lực VÀ đoạn trích bằng chứng còn tồn tại (chưa bị xóa)
        var query = _dbContext.ProductSuggestions
            .Include(ps => ps.KnowledgeSource)
            .Include(ps => ps.Product)
            .Where(ps => !ps.IsDeleted && ps.KnowledgeSource != null && !ps.KnowledgeSource.IsDeleted)
            .AsNoTracking();

        if (productId.HasValue)
        {
            query = query.Where(ps => ps.ProductId == productId.Value);
        }

        if (!string.IsNullOrWhiteSpace(model_class) && model_class != "ALL")
        {
            query = query.Where(ps => ps.ModelClass == model_class);
        }

        if (!string.IsNullOrWhiteSpace(kind) && kind != "ALL")
        {
            query = query.Where(ps => ps.Kind == kind);
        }

        if (!string.IsNullOrWhiteSpace(status) && status != "ALL")
        {
            query = query.Where(ps => ps.Status == status);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var q = search.Trim().ToLower();
            query = query.Where(ps => ps.MentionText.ToLower().Contains(q) ||
                                      (ps.KnowledgeSource != null && ps.KnowledgeSource.EvidenceText.ToLower().Contains(q)));
        }

        var list = await query
            // Kho vừa trả lời đứng đầu, rồi tới việc còn chờ, để không bị cắt mất khi có nhiều gợi ý đã xong
            .OrderByDescending(ps => ps.Status == ProductSuggestionStatus.Stocked || ps.Status == ProductSuggestionStatus.Declined)
            .ThenByDescending(ps => ProductSuggestionStatus.Open.Contains(ps.Status))
            .ThenByDescending(ps => ps.CreatedAt)
            .Take(500)
            .ToListAsync(cancellationToken);

        var results = list.Select(ps =>
        {
            var classMeta = All38Classes.FirstOrDefault(c => c.ModelClass == ps.ModelClass);
            return new ProductSuggestionDto
            {
                Id = ps.Id,
                KnowledgeSourceId = ps.KnowledgeSourceId,
                ModelClass = ps.ModelClass,
                PlantName = classMeta?.PlantName ?? "Cây trồng",
                DiseaseName = classMeta?.DiseaseName ?? ps.ModelClass,
                MentionText = ps.MentionText,
                Kind = ps.Kind,
                Status = ps.Status,
                ProductId = ps.ProductId,
                ProductName = ps.Product?.Name,
                EvidenceText = ps.KnowledgeSource?.EvidenceText,
                SourceUrl = ps.KnowledgeSource?.SourceUrl,
                SourceTitle = ps.KnowledgeSource?.SourceTitle,
                CreatedAt = ps.CreatedAt,
                ResolvedAt = ps.ResolvedAt
            };
        }).ToList();

        return Ok(results);
    }

    // 6.2. POST /api/v1/knowledge/product-suggestions/{id}/link
    [HttpPost("product-suggestions/{id}/link")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> LinkProductSuggestion(
        int id,
        [FromBody] LinkProductSuggestionRequestDto dto,
        CancellationToken cancellationToken = default)
    {
        try
        {
            var suggestion = await _dbContext.ProductSuggestions
                .Include(ps => ps.KnowledgeSource)
                .FirstOrDefaultAsync(ps => ps.Id == id && !ps.IsDeleted, cancellationToken);

            if (suggestion == null)
            {
                return NotFound(new { detail = "Không tìm thấy gợi ý vật tư." });
            }

            var product = await _dbContext.Products
                .FirstOrDefaultAsync(p => p.Id == dto.ProductId && !p.IsDeleted, cancellationToken);

            if (product == null)
            {
                return NotFound(new { detail = "Không tìm thấy sản phẩm cần gắn kết." });
            }

            if (!ProductSuggestionStatus.Open.Contains(suggestion.Status) && suggestion.Status != ProductSuggestionStatus.Dismissed)
            {
                return Conflict(new { detail = "Gợi ý này đã được xử lý trước đó." });
            }

            // Không bao giờ gắn thuốc cấm vào bệnh, kể cả khi trang kết quả khám đã lọc IsAllowed
            if (MedicinesController.IsBannedIngredient(product.Name) || MedicinesController.IsBannedIngredient(product.ActiveIngredient))
            {
                return BadRequest(new { detail = $"Sản phẩm '{product.Name}' chứa hoạt chất cấm, không được gắn vào bệnh." });
            }

            // Tự động gắn kết cho các gợi ý đang chờ có cùng tên vật tư VÀ cùng cây (TASK-31: không lan sang cây khác)
            var targetMention = suggestion.MentionText.Trim().ToLower();
            var targetPlant = SuggestionPlantKey(suggestion.ModelClass);
            var sameSuggestions = (await _dbContext.ProductSuggestions
                .Where(ps => !ps.IsDeleted && ProductSuggestionStatus.Open.Contains(ps.Status) && ps.MentionText.Trim().ToLower() == targetMention)
                .ToListAsync(cancellationToken))
                .Where(ps => SuggestionPlantKey(ps.ModelClass) == targetPlant)
                .ToList();

            if (!sameSuggestions.Any(s => s.Id == suggestion.Id))
            {
                sameSuggestions.Add(suggestion);
            }

            var diseaseCodesToLink = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (var s in sameSuggestions)
            {
                s.Status = "LINKED";
                s.ProductId = product.Id;
                s.ResolvedAt = DateTime.UtcNow;

                // Bài về "cây khỏe mạnh" vẫn là căn cứ của sản phẩm, nhưng không phải bệnh để gắn thuốc
                if (!string.IsNullOrWhiteSpace(s.ModelClass) && !s.ModelClass.Trim().EndsWith("healthy", StringComparison.OrdinalIgnoreCase))
                {
                    diseaseCodesToLink.Add(s.ModelClass.Trim());
                }
            }

            // Tự động liên kết vào DiseaseProducts cho các bệnh chưa liên kết (tránh trùng khóa / duplicate tracking)
            foreach (var code in diseaseCodesToLink)
            {
                var disease = await _dbContext.Diseases
                    .FirstOrDefaultAsync(d => d.ClassCode == code, cancellationToken);
                if (disease != null)
                {
                    var existsInDb = await _dbContext.DiseaseProducts
                        .AnyAsync(dp => dp.DiseaseId == disease.Id && dp.ProductId == product.Id, cancellationToken);
                    var existsInLocal = _dbContext.DiseaseProducts.Local
                        .Any(dp => dp.DiseaseId == disease.Id && dp.ProductId == product.Id);

                    if (!existsInDb && !existsInLocal)
                    {
                        _dbContext.DiseaseProducts.Add(new DiseaseProduct
                        {
                            DiseaseId = disease.Id,
                            ProductId = product.Id
                        });
                    }
                }
            }

            // TASK-29: liều lưu ở ProductUsageRules theo cây trồng, không lồng trong Products.UsageProfile nữa.
            // - Cây chưa có liều chung → liều Admin nhập thành liều chung của cây (mọi bệnh của cây dùng chung).
            // - Cây đã có liều chung và Admin giữ nguyên → không tạo gì (bệnh tự dùng liều cây).
            // - Admin nhập liều khác liều chung → tạo / sửa liều riêng cho đúng bệnh này, không đụng bệnh khác.
            if (!string.IsNullOrWhiteSpace(suggestion.ModelClass) &&
                (!string.IsNullOrWhiteSpace(dto.DosageInstruction) || dto.UsageProfile != null))
            {
                var linkCode = suggestion.ModelClass.Trim().ToLower();
                var targetDisease = await _dbContext.Diseases
                    .FirstOrDefaultAsync(d => d.ClassCode.ToLower() == linkCode && !d.IsDeleted, cancellationToken);

                var ruleText = string.IsNullOrWhiteSpace(dto.DosageInstruction) ? null : dto.DosageInstruction.Trim();
                var ruleProfile = dto.UsageProfile ?? new UsageProfile();
                ruleProfile.Normalize();
                var profileErrors = ruleProfile.Validate();
                if (profileErrors.Count > 0)
                {
                    return BadRequest(new { detail = "Phiếu cách dùng không hợp lệ: " + string.Join(" ", profileErrors) });
                }
                if ((ruleText != null || !ruleProfile.IsEmpty) && !ruleProfile.HasDose)
                {
                    return BadRequest(new { detail = UsageProfile.MissingDoseMessage + " Hoặc để trống phần liều, gắn trước rồi ghi sau." });
                }

                if (targetDisease != null && (ruleText != null || !ruleProfile.IsEmpty))
                {
                    var rawSource = !string.IsNullOrWhiteSpace(dto.SourceUrl)
                        ? dto.SourceUrl.Trim()
                        : suggestion.KnowledgeSource?.SourceUrl;
                    var ruleSource = Uri.TryCreate(rawSource, UriKind.Absolute, out var srcUri)
                                     && (srcUri.Scheme == Uri.UriSchemeHttp || srcUri.Scheme == Uri.UriSchemeHttps)
                        ? rawSource
                        : null;

                    var relatedRules = await _dbContext.ProductUsageRules
                        .Where(r => r.ProductId == product.Id && !r.IsDeleted &&
                                    (r.DiseaseId == targetDisease.Id || (r.DiseaseId == null && r.PlantId == targetDisease.PlantId)))
                        .ToListAsync(cancellationToken);
                    var overrideRule = relatedRules.FirstOrDefault(r => r.DiseaseId == targetDisease.Id);
                    var plantRule = relatedRules.FirstOrDefault(r => r.DiseaseId == null);
                    var now = DateTime.UtcNow;
                    // Chuyên gia lưu là dùng, không còn bước duyệt riêng
                    var savedBy = User.FindFirst(ClaimTypes.Email)?.Value ?? User.FindFirst("email")?.Value ?? "expert";
                    var doseLog = $"{product.Name}, {targetDisease.CommonNameVi}: {UsageRuleResolver.DoseSummary(ruleProfile)}";

                    if (overrideRule != null)
                    {
                        if (!UsageRuleResolver.SameContent(overrideRule, ruleText, ruleProfile))
                        {
                            overrideRule.DosageInstruction = ruleText;
                            overrideRule.Profile = ruleProfile;
                            overrideRule.SourceUrl = ruleSource ?? overrideRule.SourceUrl;
                            overrideRule.IsVerified = true;
                            overrideRule.VerifiedBy = savedBy;
                            overrideRule.VerifiedAt = now;
                            overrideRule.UpdatedAt = now;
                            AdminAudit.Add(_dbContext, User, AdminActions.DoseSave, "PRODUCT", product.Id, $"Sửa liều {doseLog}");
                        }
                    }
                    else if (plantRule == null || !UsageRuleResolver.SameContent(plantRule, ruleText, ruleProfile))
                    {
                        _dbContext.ProductUsageRules.Add(new ProductUsageRule
                        {
                            ProductId = product.Id,
                            PlantId = targetDisease.PlantId,
                            DiseaseId = plantRule == null ? null : targetDisease.Id,
                            DosageInstruction = ruleText,
                            Profile = ruleProfile,
                            SourceUrl = ruleSource,
                            IsVerified = true,
                            VerifiedBy = savedBy,
                            VerifiedAt = now,
                            CreatedAt = now,
                            UpdatedAt = now
                        });
                        AdminAudit.Add(_dbContext, User, AdminActions.DoseSave, "PRODUCT", product.Id, $"Ghi liều {doseLog}");
                    }
                }
            }

            await _dbContext.SaveChangesAsync(cancellationToken);
            return Ok(new { message = $"Đã gắn gợi ý '{suggestion.MentionText}' (áp dụng cho {sameSuggestions.Count} đoạn) với sản phẩm '{product.Name}' thành công." });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Lỗi khi liên kết gợi ý vật tư ID {SuggestionId} vào sản phẩm ID {ProductId}", id, dto?.ProductId);
            return StatusCode(500, new { detail = $"Lỗi máy chủ khi liên kết sản phẩm: {ex.Message}" });
        }
    }

    // 6.2b. POST /api/v1/knowledge/product-suggestions/{id:int}/unlink (TASK-21)
    [HttpPost("product-suggestions/{id:int}/unlink")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> UnlinkProductSuggestion(
        int id,
        CancellationToken cancellationToken = default)
    {
        var suggestion = await _dbContext.ProductSuggestions
            .FirstOrDefaultAsync(ps => ps.Id == id && !ps.IsDeleted, cancellationToken);

        if (suggestion == null)
        {
            return NotFound(new { detail = "Không tìm thấy gợi ý hoặc gợi ý đã bị xóa." });
        }

        if (suggestion.Status != "LINKED" && suggestion.Status != "ADDED")
        {
            return Conflict(new { detail = $"Gợi ý này chưa được gắn vào sản phẩm nào (trạng thái hiện tại: {suggestion.Status})." });
        }

        var targetProductId = suggestion.ProductId;
        var targetKnowledgeSourceId = suggestion.KnowledgeSourceId;
        var targetModelClass = suggestion.ModelClass;

        // Đặt mọi gợi ý cùng KnowledgeSourceId và cùng ProductId về Status = "PENDING", ProductId = null, ResolvedAt = null
        var sameLinked = await _dbContext.ProductSuggestions
            .Where(ps => !ps.IsDeleted && ps.KnowledgeSourceId == targetKnowledgeSourceId && ps.ProductId == targetProductId)
            .ToListAsync(cancellationToken);

        foreach (var s in sameLinked)
        {
            s.Status = "PENDING";
            s.ProductId = null;
            s.ResolvedAt = null;
            s.UpdatedAt = DateTime.UtcNow;
        }

        await _dbContext.SaveChangesAsync(cancellationToken);

        // Đếm số căn cứ còn lại của bệnh đó cho sản phẩm này
        int remainingEvidence = 0;
        if (targetProductId.HasValue && !string.IsNullOrWhiteSpace(targetModelClass))
        {
            remainingEvidence = await _dbContext.ProductSuggestions
                .Where(ps => !ps.IsDeleted 
                          && ps.ProductId == targetProductId.Value 
                          && ps.ModelClass == targetModelClass 
                          && (ps.Status == "LINKED" || ps.Status == "ADDED"))
                .Select(ps => ps.KnowledgeSourceId)
                .Distinct()
                .CountAsync(cancellationToken);
        }

        return Ok(new
        {
            message = "Đã gỡ gợi ý khỏi sản phẩm và đưa về trạng thái chờ xử lý.",
            remaining_evidence_for_disease = remainingEvidence
        });
    }

    // 6.3. POST /api/v1/knowledge/product-suggestions/{id}/dismiss
    [HttpPost("product-suggestions/{id}/dismiss")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> DismissProductSuggestion(
        int id,
        CancellationToken cancellationToken = default)
    {
        var suggestion = await _dbContext.ProductSuggestions
            .FirstOrDefaultAsync(ps => ps.Id == id && !ps.IsDeleted, cancellationToken);

        if (suggestion == null)
        {
            return NotFound(new { detail = "Không tìm thấy gợi ý vật tư." });
        }

        // Bỏ qua các gợi ý đang chờ có cùng tên vật tư VÀ cùng cây (TASK-31)
        var targetMention = suggestion.MentionText.Trim().ToLower();
        var targetPlant = SuggestionPlantKey(suggestion.ModelClass);
        var sameSuggestions = (await _dbContext.ProductSuggestions
            .Where(ps => !ps.IsDeleted && ProductSuggestionStatus.Open.Contains(ps.Status) && ps.MentionText.Trim().ToLower() == targetMention)
            .ToListAsync(cancellationToken))
            .Where(ps => SuggestionPlantKey(ps.ModelClass) == targetPlant)
            .ToList();

        if (!sameSuggestions.Any(s => s.Id == suggestion.Id))
        {
            sameSuggestions.Add(suggestion);
        }

        foreach (var s in sameSuggestions)
        {
            s.Status = "DISMISSED";
            s.ResolvedAt = DateTime.UtcNow;
        }

        await _dbContext.SaveChangesAsync(cancellationToken);
        return Ok(new { message = $"Đã bỏ qua gợi ý '{suggestion.MentionText}' (áp dụng cho {sameSuggestions.Count} đoạn)." });
    }

    // 6.3b. POST /api/v1/knowledge/product-suggestions/{id}/request-product: chuyên gia nhờ thêm thuốc chưa có vào kho
    [HttpPost("product-suggestions/{id:int}/request-product")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> RequestProductForSuggestion(int id, CancellationToken cancellationToken = default)
    {
        var group = await SuggestionGroupAsync(id, ProductSuggestionStatus.WaitingForExpert, cancellationToken);
        if (group == null) return NotFound(new { detail = "Không tìm thấy gợi ý vật tư." });
        if (group.Count == 0) return Conflict(new { detail = "Gợi ý này đã được xử lý hoặc đã nhờ thêm vào kho." });

        var mention = group[0].MentionText;
        if (MedicinesController.IsBannedIngredient(mention))
        {
            return BadRequest(new { detail = $"'{mention}' chứa hoạt chất cấm, không nhờ thêm vào kho được." });
        }

        foreach (var s in group)
        {
            s.Status = ProductSuggestionStatus.Requested;
            s.UpdatedAt = DateTime.UtcNow;
        }
        await _dbContext.SaveChangesAsync(cancellationToken);
        return Ok(new { message = $"Đã nhờ quản trị viên thêm '{mention}' vào kho." });
    }

    // 6.3c. POST /api/v1/knowledge/product-suggestions/{id}/decline-product: quản trị viên không nhập thuốc này
    [HttpPost("product-suggestions/{id:int}/decline-product")]
    [Authorize(Policy = AuthPolicies.AdminOnly)]
    public async Task<IActionResult> DeclineProductForSuggestion(int id, CancellationToken cancellationToken = default)
    {
        var group = await SuggestionGroupAsync(id, new[] { ProductSuggestionStatus.Requested }, cancellationToken, anyPlant: true);
        if (group == null) return NotFound(new { detail = "Không tìm thấy gợi ý vật tư." });
        if (group.Count == 0) return Conflict(new { detail = "Chuyên gia không còn nhờ thêm thuốc này." });

        foreach (var s in group)
        {
            s.Status = ProductSuggestionStatus.Declined;
            s.UpdatedAt = DateTime.UtcNow;
        }
        await _dbContext.SaveChangesAsync(cancellationToken);
        return Ok(new { message = $"Đã báo chuyên gia là kho không nhập '{group[0].MentionText}'." });
    }

    /// <summary>
    /// Các gợi ý cùng tên vật tư với gợi ý này, đang ở một trong các trạng thái đã cho. null = không có gợi ý.
    /// Việc của chuyên gia tính theo từng cây; việc của kho thì không phân biệt cây (anyPlant).
    /// </summary>
    private async Task<List<ProductSuggestion>?> SuggestionGroupAsync(
        int id, string[] statuses, CancellationToken cancellationToken, bool anyPlant = false)
    {
        var suggestion = await _dbContext.ProductSuggestions.FirstOrDefaultAsync(ps => ps.Id == id && !ps.IsDeleted, cancellationToken);
        if (suggestion == null) return null;
        if (!statuses.Contains(suggestion.Status)) return new List<ProductSuggestion>();

        var mention = suggestion.MentionText.Trim().ToLower();
        var plant = SuggestionPlantKey(suggestion.ModelClass);
        return (await _dbContext.ProductSuggestions
            .Where(ps => !ps.IsDeleted && statuses.Contains(ps.Status) && ps.MentionText.Trim().ToLower() == mention)
            .ToListAsync(cancellationToken))
            .Where(ps => anyPlant || SuggestionPlantKey(ps.ModelClass) == plant)
            .ToList();
    }

    // 6.4. DELETE /api/v1/knowledge/product-suggestions/{id}
    [HttpDelete("product-suggestions/{id:int}")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> DeleteProductSuggestion(
        int id,
        CancellationToken cancellationToken = default)
    {
        var suggestion = await _dbContext.ProductSuggestions
            .FirstOrDefaultAsync(ps => ps.Id == id && !ps.IsDeleted, cancellationToken);

        if (suggestion == null)
        {
            return NotFound(new { detail = "Không tìm thấy gợi ý vật tư." });
        }

        // Xóa mềm kèm các gợi ý cùng tên vật tư, cùng cây và CHƯA xử lý (TASK-31: không xóa gợi ý đã LINKED / ADDED,
        // vì đó là căn cứ của sản phẩm; không lan sang cây khác)
        var targetMention = suggestion.MentionText.Trim().ToLower();
        var targetPlant = SuggestionPlantKey(suggestion.ModelClass);
        var sameSuggestions = (await _dbContext.ProductSuggestions
            .Where(ps => !ps.IsDeleted && ps.MentionText.Trim().ToLower() == targetMention
                         && ps.Status != "LINKED" && ps.Status != "ADDED")
            .ToListAsync(cancellationToken))
            .Where(ps => SuggestionPlantKey(ps.ModelClass) == targetPlant)
            .ToList();

        if (!sameSuggestions.Any(s => s.Id == suggestion.Id))
        {
            sameSuggestions.Add(suggestion);
        }

        var now = DateTime.UtcNow;
        foreach (var s in sameSuggestions)
        {
            s.IsDeleted = true;
            s.UpdatedAt = now;
        }

        await _dbContext.SaveChangesAsync(cancellationToken);
        return Ok(new { message = $"Đã xóa gợi ý '{suggestion.MentionText}' ({sameSuggestions.Count} bản ghi) thành công." });
    }

    // 6.5. DELETE /api/v1/knowledge/product-suggestions/dismissed
    [HttpDelete("product-suggestions/dismissed")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> DeleteDismissedProductSuggestions(CancellationToken cancellationToken = default)
    {
        var targetList = await _dbContext.ProductSuggestions
            .Include(ps => ps.KnowledgeSource)
            .Where(ps => !ps.IsDeleted && (ps.Status == "DISMISSED" || ps.KnowledgeSource == null || ps.KnowledgeSource.IsDeleted))
            .ToListAsync(cancellationToken);

        if (targetList.Count == 0)
        {
            return Ok(new { message = "Không có gợi ý đã bỏ qua hoặc mồ côi nào cần dọn dẹp.", deleted_count = 0 });
        }

        var now = DateTime.UtcNow;
        foreach (var s in targetList)
        {
            s.IsDeleted = true;
            s.UpdatedAt = now;
        }

        await _dbContext.SaveChangesAsync(cancellationToken);
        return Ok(new { message = $"Đã dọn dẹp thành công {targetList.Count} gợi ý (bao gồm đã bỏ qua và mồ côi từ đoạn trích đã xóa).", deleted_count = targetList.Count });
    }

    /// <summary>
    /// Cơ chế tự động đánh dấu bài cẩm nang cần rà soát (Staleness Invalidation - TASK-27)
    /// khi nguồn tri thức bị xóa hoặc bỏ duyệt.
    /// </summary>
    private async Task InvalidateHandbookArticlesAsync(IEnumerable<string> modelClasses, string sourceTitle, string action)
    {
        try
        {
            var classes = modelClasses
                .Where(c => !string.IsNullOrWhiteSpace(c))
                .Distinct()
                .ToList();

            if (classes.Count == 0) return;

            var handbooks = await _dbContext.HandbookDiseases
                .Include(h => h.Disease).ThenInclude(d => d.Plant)
                .Where(h => classes.Contains(h.ClassCode) && h.Status == "PUBLISHED")
                .ToListAsync();

            if (handbooks.Count == 0) return;

            var now = DateTime.UtcNow;
            foreach (var hb in handbooks)
            {
                hb.Status = "NEEDS_REVIEW";
                hb.ReviewReason = $"Đoạn trích nguồn '{sourceTitle}' bị {action} lúc {now.AddHours(7):HH:mm dd/MM/yyyy}. Vui lòng rà soát lại căn cứ khoa học của bài cẩm nang.";
                hb.UpdatedAt = now;
                // Căn cứ của bài không còn chắc: Lavi tạm thôi dùng bài, tới khi có người xác nhận lại
                await _handbookSync.ApplyAsync(hb, hb.Disease, null, CancellationToken.None);
            }

            await _dbContext.SaveChangesAsync();
            _logger.LogWarning("TASK-27 Staleness: Tự động gắn cờ NEEDS_REVIEW cho {Count} bài cẩm nang do nguồn tri thức bị {Action}.", handbooks.Count, action);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Lỗi khi tự động gắn cờ rà soát cẩm nang trong InvalidateHandbookArticlesAsync.");
        }
    }
}
