using System.Text.RegularExpressions;
using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using static Lavitree.Application.Services.KnowledgeTextRules;

namespace Lavitree.Application.Services;

/// <summary>
/// Nhập bài báo vào kho tri thức (TASK-15). Chuyển từ KnowledgeController, giữ nguyên thông báo lỗi và thứ tự kiểm tra.
/// </summary>
public sealed class KnowledgeIngestionService : IKnowledgeIngestionService
{
    private static readonly HashSet<string> AllowedUnitTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "SYMPTOMS", "CAUSE_CONDITIONS", "PREVENTION", "TREATMENT", "SUMMARY"
    };

    private readonly IKnowledgeSourceRepository _knowledgeSources;
    private readonly IProductRepository _products;
    private readonly IProductSuggestionRepository _productSuggestions;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IKnowledgeAgentClient _agent;
    private readonly IIngestionSessionStore _sessions;
    private readonly IKnowledgeIngestionSettings _settings;

    public KnowledgeIngestionService(
        IKnowledgeSourceRepository knowledgeSources,
        IProductRepository products,
        IProductSuggestionRepository productSuggestions,
        IUnitOfWork unitOfWork,
        IKnowledgeAgentClient agent,
        IIngestionSessionStore sessions,
        IKnowledgeIngestionSettings settings)
    {
        _knowledgeSources = knowledgeSources;
        _products = products;
        _productSuggestions = productSuggestions;
        _unitOfWork = unitOfWork;
        _agent = agent;
        _sessions = sessions;
        _settings = settings;
    }

    public async Task<ServiceResult<IngestArticleResponseDto>> IngestAsync(
        IngestArticleRequestDto dto, CancellationToken cancellationToken)
    {
        if (!dto.SourceUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
            !dto.SourceUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            return Invalid<IngestArticleResponseDto>("Đường dẫn bài viết phải là URL hợp lệ (http:// hoặc https://).");
        }

        if (HandbookPassages.IsHandbookUrl(dto.SourceUrl))
        {
            return Invalid<IngestArticleResponseDto>(HandbookPassages.EditElsewhere);
        }

        if (dto.ArticleText.Length > 50000)
        {
            return Invalid<IngestArticleResponseDto>("Văn bản bài báo không được vượt quá 50.000 ký tự.");
        }

        // 1. Ưu tiên AI Semantic Segmentation: Gọi Gemini trong Agent Service để đọc toàn bài
        // và tự động cắt thành các khối tri thức hoàn chỉnh (giữ tiêu đề, danh sách, FAQ, gán unit_type & mentions)
        var segmentation = await _agent.SegmentArticleAsync(dto.ModelClass, dto.ArticleText, dto.SourceUrl);

        List<ParagraphDto> validParagraphs;
        bool aiAvailable;
        AgentSuggestedMetadata? agentMetadata;

        // AI chỉ được chỉ chỗ cắt, không được viết lại: đoạn nào khác chữ trong bài thì bỏ, không để lưu thành "nguyên văn"
        var segments = segmentation.Segments ?? new List<ParagraphDto>();
        var verbatimSegments = segments.Where(s => IsVerbatimOf(dto.ArticleText, s.Text)).ToList();

        if (verbatimSegments.Count > 0)
        {
            validParagraphs = verbatimSegments;
            agentMetadata = segmentation.Metadata;
            aiAvailable = true;
        }
        else
        {
            // Fallback khi AI bận/lỗi/timeout: Dùng bộ quy tắc cắt cục bộ an toàn
            validParagraphs = SplitByRules(dto.ArticleText);
            if (validParagraphs.Count == 0)
            {
                return Invalid<IngestArticleResponseDto>("Văn bản bài báo không có đoạn nào đạt độ dài tối thiểu (>= 40 ký tự).");
            }

            // Gọi Agent Service để gán nhãn cho các đoạn quy tắc
            var labeling = await _agent.LabelParagraphsAsync(dto.ModelClass, validParagraphs, dto.ArticleText);
            aiAvailable = labeling.LabelMap.Count > 0 || labeling.Metadata != null;
            agentMetadata = labeling.Metadata;
            ApplyLabels(validParagraphs, labeling.LabelMap);
        }

        // Ưu tiên: Nếu Admin đã điền ở Bước 1 thì dùng của Admin, ngược lại lấy gợi ý từ Agent
        var chosenModelClass = !string.IsNullOrWhiteSpace(dto.ModelClass)
            ? dto.ModelClass.Trim()
            : (agentMetadata?.ModelClass?.Trim() ?? string.Empty);

        var chosenSourceTitle = !string.IsNullOrWhiteSpace(dto.SourceTitle)
            ? dto.SourceTitle.Trim()
            : (agentMetadata?.SourceTitle?.Trim() ?? string.Empty);

        var chosenOrg = !string.IsNullOrWhiteSpace(dto.Organization)
            ? dto.Organization.Trim()
            : (agentMetadata?.Organization?.Trim() ?? string.Empty);

        var chosenDate = !string.IsNullOrWhiteSpace(dto.PublishedDate)
            ? dto.PublishedDate.Trim()
            : agentMetadata?.PublishedDate?.Trim();

        var classMeta = KnowledgeClassCatalog.All38Classes.FirstOrDefault(c => c.ModelClass == chosenModelClass);
        var plantName = classMeta?.PlantName ?? "Cây trồng";
        var diseaseName = classMeta?.DiseaseName ?? chosenModelClass;

        var ingestionId = $"ing-{Guid.NewGuid():N}"[..12];
        var expiresAt = DateTime.UtcNow.AddHours(1);

        var suggestedMetadataDto = new SuggestedMetadataDto
        {
            ModelClass = string.IsNullOrWhiteSpace(chosenModelClass) ? null : chosenModelClass,
            SourceTitle = string.IsNullOrWhiteSpace(chosenSourceTitle) ? null : chosenSourceTitle,
            Organization = string.IsNullOrWhiteSpace(chosenOrg) ? null : chosenOrg,
            PublishedDate = chosenDate
        };

        _sessions.Save(new CachedIngestionSession
        {
            IngestionId = ingestionId,
            ModelClass = chosenModelClass,
            PlantName = plantName,
            DiseaseName = diseaseName,
            SourceUrl = dto.SourceUrl.Trim(),
            SourceTitle = chosenSourceTitle,
            Organization = chosenOrg,
            PublishedDate = chosenDate,
            ArticleLength = dto.ArticleText.Length,
            ArticleText = dto.ArticleText,
            Paragraphs = validParagraphs,
            SuggestedMetadata = suggestedMetadataDto,
            CreatedAt = DateTime.UtcNow
        });

        return ServiceResult<IngestArticleResponseDto>.Ok(new IngestArticleResponseDto
        {
            IngestionId = ingestionId,
            ExpiresAt = expiresAt,
            ArticleLength = dto.ArticleText.Length,
            Paragraphs = validParagraphs,
            SuggestedMetadata = suggestedMetadataDto,
            AiSuggestionAvailable = aiAvailable,
            RewrittenDroppedCount = verbatimSegments.Count > 0 ? segments.Count - verbatimSegments.Count : 0
        });
    }

    /// <summary>Cắt bài theo dòng trống khi Agent không trả lời: bỏ quảng cáo, ghép tiêu đề mục vào đoạn sau, tối đa 200 đoạn.</summary>
    internal static List<ParagraphDto> SplitByRules(string articleText)
    {
        var coalescedText = CoalesceArticleParagraphs(articleText);
        var rawParagraphs = Regex.Split(coalescedText, @"\r?\n\s*\r?\n");
        var validParagraphs = new List<ParagraphDto>();
        int pIndex = 1;
        string? pendingHeading = null;
        foreach (var raw in rawParagraphs)
        {
            var cleaned = Regex.Replace(raw.Trim(), @"[ \t]+", " ");
            if (cleaned.Length == 0 || IsContactOrAdNoise(cleaned) || IsPureNumberMarker(cleaned)) continue;
            if (Regex.IsMatch(cleaned, @"^#\s+\S") && !cleaned.Contains('\n') && !Regex.IsMatch(cleaned, @"[.!?]$") && cleaned.Length < 180)
            {
                continue;
            }

            if (cleaned.Length < 40)
            {
                if (IsSectionHeading(cleaned))
                {
                    pendingHeading = cleaned;
                }
                continue;
            }
            if (IsStandaloneMetadataBlock(cleaned))
            {
                continue;
            }
            if (pendingHeading != null)
            {
                if (Regex.IsMatch(pendingHeading, @"^#{2,6}\s+"))
                {
                    cleaned = $"{pendingHeading}\n{cleaned}";
                }
                else
                {
                    cleaned = pendingHeading.EndsWith(':') || pendingHeading.EndsWith('.') || pendingHeading.EndsWith('!') || pendingHeading.EndsWith('?')
                        ? $"{pendingHeading} {cleaned}"
                        : $"{pendingHeading}: {cleaned}";
                }
                pendingHeading = null;
            }

            validParagraphs.Add(new ParagraphDto
            {
                Id = $"P{pIndex++}",
                Text = cleaned,
                SuggestedUnitType = null
            });

            if (validParagraphs.Count >= 200)
            {
                break;
            }
        }

        return validParagraphs;
    }

    private static void ApplyLabels(List<ParagraphDto> paragraphs, Dictionary<string, AgentParagraphLabel> labelMap)
    {
        foreach (var p in paragraphs)
        {
            if (labelMap.TryGetValue(p.Id, out var labelItem))
            {
                p.SuggestedUnitType = labelItem.UnitType;
                p.Mentions = labelItem.Mentions ?? new List<MentionDto>();
            }
            else
            {
                // Heuristic nhận diện FAQ / Tóm tắt câu hỏi thường gặp khi AI không trả về nhãn riêng
                if (Regex.IsMatch(p.Text, @"(câu\s*hỏi\s*thường\s*gặp|thắc\s*mắc|faq|hỏi\s*đáp|\?[\s\S]*\?.*-->|\?\s*$)", RegexOptions.IgnoreCase))
                {
                    p.SuggestedUnitType = "SUMMARY";
                }
            }
        }
    }

    private sealed record ChosenParagraph(string Id, string Text, string UnitType, List<MentionDto> Mentions, string? ModelClass);

    public async Task<ServiceResult<CommitIngestionResponseDto>> CommitAsync(
        string ingestionId, CommitIngestionRequestDto dto, CancellationToken cancellationToken)
    {
        var session = _sessions.Find(ingestionId);
        if (session == null)
        {
            return ServiceResult<CommitIngestionResponseDto>.Fail(
                ServiceStatus.Gone, "Phiên nhập bài đã hết hạn hoặc không tồn tại. Vui lòng dán lại bài báo.");
        }

        if (dto.Selections == null || dto.Selections.Count == 0)
        {
            return Invalid<CommitIngestionResponseDto>("Cần chọn ít nhất 1 đoạn trích dẫn để lưu.");
        }

        var limits = _settings.GetLimits();
        var maxChunks = limits.MaxChunks;
        var maxRatioPercent = limits.MaxRatioPercent;
        var minQuotaFloor = limits.MinQuotaFloor;

        if (dto.Selections.Count > maxChunks)
        {
            return Invalid<CommitIngestionResponseDto>($"Mỗi bài chỉ được trích dẫn tối đa {maxChunks} đoạn nguyên văn.");
        }

        var selectedIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var sel in dto.Selections)
        {
            if (!AllowedUnitTypes.Contains(sel.UnitType))
            {
                return Invalid<CommitIngestionResponseDto>($"Loại nội dung '{sel.UnitType}' không hợp lệ. Chỉ chấp nhận: SYMPTOMS, CAUSE_CONDITIONS, PREVENTION, TREATMENT, SUMMARY.");
            }

            if (!selectedIds.Add(sel.ParagraphId))
            {
                return Invalid<CommitIngestionResponseDto>($"Đoạn '{sel.ParagraphId}' bị chọn trùng lặp.");
            }
        }

        var (chosenParagraphs, selectionError) = MatchSelections(session, dto.Selections, limits.MaxChunkChars);
        if (selectionError != null)
        {
            return Invalid<CommitIngestionResponseDto>(selectionError);
        }

        // Quy tắc trích dẫn: Tổng số ký tự các đoạn trích dẫn <= max(minQuotaFloor, maxRatioPercent% độ dài bài viết)
        var totalSelectedChars = chosenParagraphs.Sum(p => p.Text.Length);
        var allowedCharsQuota = Math.Max(minQuotaFloor, (int)Math.Floor(session.ArticleLength * (maxRatioPercent / 100.0)));
        if (session.ArticleLength > 0 && totalSelectedChars > allowedCharsQuota)
        {
            return Invalid<CommitIngestionResponseDto>($"Tổng độ dài các đoạn đã chọn ({totalSelectedChars:N0} ký tự) vượt quá giới hạn trích dẫn ({allowedCharsQuota:N0} ký tự, tối đa {maxRatioPercent}% độ dài bài báo).");
        }

        // Kiểm tra số lượng đoạn nguyên văn đã lưu trong CSDL của URL này (chuẩn hoá)
        var normalizedUrl = NormalizeUrl(session.SourceUrl);
        if (string.IsNullOrEmpty(normalizedUrl))
        {
            return Invalid<CommitIngestionResponseDto>("URL bài viết không hợp lệ (chỉ hỗ trợ http:// hoặc https://).");
        }

        var urlLock = UrlLocks.GetOrAdd(normalizedUrl, _ => new SemaphoreSlim(1, 1));
        await urlLock.WaitAsync(cancellationToken);
        try
        {
            await using var transaction = await _unitOfWork.BeginTransactionAsync(cancellationToken);

            var allVerbatim = await _knowledgeSources.GetActiveVerbatimAsync(cancellationToken);
            var existingVerbatim = allVerbatim
                .Where(s => NormalizeUrl(s.SourceUrl) == normalizedUrl)
                .ToList();

            if (existingVerbatim.Count + chosenParagraphs.Count > maxChunks)
            {
                await transaction.RollbackAsync(cancellationToken);
                return Invalid<CommitIngestionResponseDto>($"Bài báo này đã có {existingVerbatim.Count} đoạn nguyên văn. Thêm {chosenParagraphs.Count} đoạn sẽ vượt quá giới hạn tối đa {maxChunks} đoạn nguyên văn cho mỗi URL.");
            }

            // Hạn mức ký tự tính CỘNG DỒN với các đoạn đã lưu trước đó của cùng URL
            var existingChars = existingVerbatim.Sum(s => (s.EvidenceText ?? string.Empty).Length);
            if (session.ArticleLength > 0 && existingChars + totalSelectedChars > allowedCharsQuota)
            {
                await transaction.RollbackAsync(cancellationToken);
                return Invalid<CommitIngestionResponseDto>($"Bài báo này đã lưu {existingChars:N0} ký tự nguyên văn. Thêm {totalSelectedChars:N0} ký tự sẽ vượt giới hạn trích dẫn {allowedCharsQuota:N0} ký tự ({maxRatioPercent}% bài, tối thiểu {minQuotaFloor:N0}).");
            }

            // Xác định metadata cuối cùng do Admin duyệt / sửa ở Bước 2
            var finalModelClass = !string.IsNullOrWhiteSpace(dto.ModelClass)
                ? dto.ModelClass.Trim()
                : session.ModelClass;

            if (string.IsNullOrWhiteSpace(finalModelClass))
            {
                await transaction.RollbackAsync(cancellationToken);
                return Invalid<CommitIngestionResponseDto>("Vui lòng chọn Cây trồng - Bệnh hại mục tiêu trước khi phê duyệt lưu.");
            }

            var classMeta = KnowledgeClassCatalog.All38Classes.FirstOrDefault(c => c.ModelClass == finalModelClass);
            if (classMeta == null)
            {
                await transaction.RollbackAsync(cancellationToken);
                return Invalid<CommitIngestionResponseDto>($"Mã lớp '{finalModelClass}' không thuộc 38 lớp được hỗ trợ.");
            }

            var now = DateTime.UtcNow;
            var createdSources = BuildSources(dto, session, chosenParagraphs, existingVerbatim, normalizedUrl, classMeta, now);

            if (createdSources.Count == 0)
            {
                await transaction.RollbackAsync(cancellationToken);
                return Invalid<CommitIngestionResponseDto>("Tất cả các đoạn bạn chọn đều đã tồn tại trong CSDL cho bài viết này.");
            }

            _knowledgeSources.AddRange(createdSources);
            await _unitOfWork.SaveChangesAsync(cancellationToken);

            await AddProductSuggestionsAsync(createdSources, chosenParagraphs, now, cancellationToken);

            await _unitOfWork.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);

            // Tự động gọi webhook reindex Agent Service
            var reindexStatus = await _agent.TriggerReindexAsync(null, "approve");

            return ServiceResult<CommitIngestionResponseDto>.Ok(new CommitIngestionResponseDto
            {
                CreatedSourceIds = createdSources.Select(s => s.Id.ToString()).ToList(),
                VerbatimCountForUrl = existingVerbatim.Count + createdSources.Count,
                ReindexStatus = reindexStatus
            });
        }
        finally
        {
            urlLock.Release();
        }
    }

    /// <summary>Đối chiếu từng đoạn được tick với đoạn trong phiên: tồn tại, khớp nguyên văn, đủ và không quá dài.</summary>
    private static (List<ChosenParagraph> Paragraphs, string? Error) MatchSelections(
        CachedIngestionSession session, List<CommitSelectionDto> selections, int maxChunkChars)
    {
        var sessionDict = session.Paragraphs.ToDictionary(p => p.Id, StringComparer.OrdinalIgnoreCase);
        var chosenParagraphs = new List<ChosenParagraph>();

        foreach (var sel in selections)
        {
            string chosenText;

            // Đoạn gốc (P3) hoặc đoạn tách từ đoạn gốc (P3_1, P3_2). So với đoạn đã tách trong phiên,
            // không so với toàn văn: Core đã ghép tiêu đề mục vào đầu đoạn và gộp khoảng trắng nên
            // đoạn hợp lệ không còn nằm nguyên chuỗi trong toàn văn. So khớp phân biệt hoa thường.
            var baseId = sel.ParagraphId;
            if (!sessionDict.ContainsKey(baseId))
            {
                var cut = baseId.IndexOf('_');
                if (cut > 0) baseId = baseId[..cut];
            }

            if (!sessionDict.TryGetValue(baseId, out var para))
            {
                return (chosenParagraphs, $"Không tìm thấy đoạn '{sel.ParagraphId}' trong phiên nhập bài.");
            }

            var isSplitPart = !string.Equals(baseId, sel.ParagraphId, StringComparison.OrdinalIgnoreCase);
            if (isSplitPart && string.IsNullOrWhiteSpace(sel.CustomText))
            {
                return (chosenParagraphs, $"Thiếu nội dung đoạn tách '{sel.ParagraphId}'.");
            }

            if (!string.IsNullOrWhiteSpace(sel.CustomText))
            {
                chosenText = NormalizeMultilineText(sel.CustomText);
                if (!CollapseWhitespace(para.Text).Contains(CollapseWhitespace(chosenText), StringComparison.Ordinal))
                {
                    return (chosenParagraphs, $"Nội dung đoạn '{sel.ParagraphId}' không khớp nguyên văn với đoạn {baseId} của bài báo (không được sửa chữ, quy định Điều 25 Luật SHTT).");
                }
            }
            else
            {
                chosenText = NormalizeMultilineText(para.Text);
            }
            var chosenMentions = sel.Mentions ?? (isSplitPart ? null : para.Mentions) ?? new List<MentionDto>();

            // Dòng ngắn đầu bài (tiêu đề, ngày đăng) chỉ để AI đọc thông tin bài, không lưu thành tri thức
            if (!isSplitPart && chosenText.Length < 40)
            {
                return (chosenParagraphs, $"Đoạn '{sel.ParagraphId}' quá ngắn ({chosenText.Length} ký tự). Dòng tiêu đề, ngày đăng chỉ để AI đọc thông tin bài, không lưu thành đoạn tri thức.");
            }

            if (chosenText.Length < 30)
            {
                return (chosenParagraphs, $"Đoạn '{sel.ParagraphId}' quá ngắn ({chosenText.Length} ký tự, tối thiểu 30 ký tự).");
            }

            if (chosenText.Length > maxChunkChars)
            {
                return (chosenParagraphs, $"Đoạn '{sel.ParagraphId}' dài {chosenText.Length} ký tự, vượt quá giới hạn {maxChunkChars} ký tự cho phép.");
            }

            chosenParagraphs.Add(new ChosenParagraph(sel.ParagraphId, chosenText, sel.UnitType.ToUpperInvariant(), chosenMentions, sel.ModelClass));
        }

        return (chosenParagraphs, null);
    }

    private static List<KnowledgeSource> BuildSources(
        CommitIngestionRequestDto dto,
        CachedIngestionSession session,
        List<ChosenParagraph> chosenParagraphs,
        List<KnowledgeSource> existingVerbatim,
        string normalizedUrl,
        KnowledgeClassCatalog.ClassMetadata classMeta,
        DateTime now)
    {
        var finalSourceTitle = !string.IsNullOrWhiteSpace(dto.SourceTitle)
            ? dto.SourceTitle.Trim()
            : (!string.IsNullOrWhiteSpace(session.SourceTitle) ? session.SourceTitle : "Bài báo khuyến nông");

        var finalOrg = !string.IsNullOrWhiteSpace(dto.Organization)
            ? dto.Organization.Trim()
            : (!string.IsNullOrWhiteSpace(session.Organization) ? session.Organization : "Trung tâm Khuyến nông");

        var finalDate = !string.IsNullOrWhiteSpace(dto.PublishedDate)
            ? dto.PublishedDate.Trim()
            : (session.PublishedDate ?? "Không ghi ngày");

        var createdSources = new List<KnowledgeSource>();

        foreach (var chosen in chosenParagraphs)
        {
            var text = chosen.Text;
            var cleanText = text.Trim();
            // Bỏ qua nếu đoạn trùng chữ 100% với một đoạn đã lưu của cùng URL
            if (existingVerbatim.Any(e => e.EvidenceText.Trim().Equals(cleanText, StringComparison.OrdinalIgnoreCase)) ||
                createdSources.Any(c => c.EvidenceText.Trim().Equals(cleanText, StringComparison.OrdinalIgnoreCase)))
            {
                continue;
            }

            // Hỗ trợ chuyên mục / bệnh hại riêng cho từng đoạn
            var segMeta = classMeta;
            if (!string.IsNullOrWhiteSpace(chosen.ModelClass))
            {
                segMeta = KnowledgeClassCatalog.All38Classes.FirstOrDefault(c => c.ModelClass == chosen.ModelClass.Trim()) ?? classMeta;
            }

            createdSources.Add(new KnowledgeSource
            {
                Id = Guid.NewGuid(),
                ModelClass = segMeta.ModelClass,
                PlantName = segMeta.PlantName,
                DiseaseName = segMeta.DiseaseName,
                SourceUrl = normalizedUrl, // Lưu URL đã chuẩn hóa
                SourceTitle = finalSourceTitle,
                Organization = finalOrg,
                PublishedDate = finalDate,
                MatchLevel = "Khớp trực tiếp",
                SourceScope = ResolveSourceScope(dto.SourceScope, normalizedUrl, finalOrg),
                EvidenceText = text, // 100% nguyên văn từ bản lưu tạm
                ContentType = ContentTypeForUnit(chosen.UnitType),
                UnitType = chosen.UnitType,
                IsVerbatim = true,
                IsManualApproved = true, // Tick = Duyệt
                SourceQuality = "Duyệt nguyên văn (HITL)",
                ReviewerNotes = dto.ReviewerNotes ?? "Duyệt trích dẫn nguyên văn từ bài báo",
                HasCultivationTechnique = false,
                CreatedAt = now,
                UpdatedAt = now
            });
        }

        return createdSources;
    }

    /// <summary>
    /// Pha 3 (TASK-15 mục 5.1): CHỈ LƯU GỢI Ý, không tự gắn thuốc với bệnh (quyết định số 1).
    /// Khớp hoạt chất thì ghi sẵn ProductId để Admin bấm "Gắn SP" xác nhận; endpoint link mới tạo DiseaseProducts.
    /// </summary>
    private async Task AddProductSuggestionsAsync(
        List<KnowledgeSource> createdSources, List<ChosenParagraph> chosenParagraphs, DateTime now, CancellationToken cancellationToken)
    {
        var allProducts = await _products.ListActiveAsync(cancellationToken);

        // Gợi ý Admin đã bỏ qua không hiện lại với cùng cụm từ và cùng bệnh (theo từng mã bệnh của đoạn)
        var targetClasses = createdSources.Select(s => s.ModelClass).Distinct().ToList();
        var dismissedRows = await _productSuggestions.GetDismissedMentionsAsync(targetClasses, cancellationToken);

        var dismissedMentions = new HashSet<(string ModelClass, string MentionText)>(
            dismissedRows.Select(s => (s.ModelClass.Trim().ToLowerInvariant(), s.MentionText.Trim().ToLowerInvariant())));

        foreach (var createdSource in createdSources)
        {
            var matchedPara = chosenParagraphs.FirstOrDefault(cp => cp.Text == createdSource.EvidenceText);
            if (matchedPara == null || matchedPara.Mentions.Count == 0) continue;

            var segClassKey = createdSource.ModelClass.Trim().ToLowerInvariant();
            var seenInSource = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var mention in matchedPara.Mentions)
            {
                var mentionText = mention.Text?.Trim() ?? string.Empty;
                var mentionKind = (mention.Kind ?? string.Empty).Trim().ToUpperInvariant();
                if (mentionText.Length < 2 || mentionText.Length > 200 || !ValidMentionKinds.Contains(mentionKind)) continue;

                // Chống bịa lớp 2 ở Core: cụm từ phải có nguyên văn trong đoạn đã lưu
                if (!createdSource.EvidenceText.Contains(mentionText, StringComparison.OrdinalIgnoreCase)) continue;
                if (!seenInSource.Add(mentionText) || dismissedMentions.Contains((segClassKey, mentionText.ToLowerInvariant()))) continue;

                _productSuggestions.Add(new ProductSuggestion
                {
                    KnowledgeSourceId = createdSource.Id,
                    ModelClass = createdSource.ModelClass,
                    MentionText = mentionText,
                    Kind = mentionKind,
                    Status = "PENDING",
                    ProductId = MatchProduct(allProducts, mentionText, mentionKind)?.Id,
                    CreatedAt = now
                });
            }
        }
    }

    /// <summary>So khớp theo HOẠT CHẤT (không theo tên thương mại); biện pháp canh tác không có sản phẩm. Bỏ qua thuốc cấm.</summary>
    internal static Product? MatchProduct(List<Product> allProducts, string mentionText, string mentionKind)
    {
        Product? matchedProduct = null;
        if (mentionKind is "CHEMICAL" or "BIOLOGICAL" or "SUPPLY")
        {
            // Ưu tiên trùng tên sản phẩm đã có trong kho (tên thương mại), sau đó mới khớp hoạt chất
            matchedProduct = allProducts.FirstOrDefault(p =>
                !BannedSubstanceRegistry.IsBanned(p.Name) &&
                !BannedSubstanceRegistry.IsBanned(p.ActiveIngredient) &&
                mentionText.Length >= 5 && p.Name.Trim().Length >= 5 &&
                (p.Name.Contains(mentionText, StringComparison.OrdinalIgnoreCase) ||
                 mentionText.Contains(p.Name.Trim(), StringComparison.OrdinalIgnoreCase)));
        }
        if (matchedProduct == null && mentionKind is "CHEMICAL" or "BIOLOGICAL")
        {
            matchedProduct = allProducts.FirstOrDefault(p =>
                !BannedSubstanceRegistry.IsBanned(p.Name) &&
                !BannedSubstanceRegistry.IsBanned(p.ActiveIngredient) &&
                !string.IsNullOrWhiteSpace(p.ActiveIngredient) &&
                p.ActiveIngredient.Trim().Length >= 4 &&
                mentionText.Length >= 4 &&
                (p.ActiveIngredient.Contains(mentionText, StringComparison.OrdinalIgnoreCase) ||
                 mentionText.Contains(p.ActiveIngredient.Trim(), StringComparison.OrdinalIgnoreCase)));
        }
        return matchedProduct;
    }

    private static ServiceResult<T> Invalid<T>(string detail) where T : class =>
        ServiceResult<T>.Fail(ServiceStatus.Invalid, detail);
}
