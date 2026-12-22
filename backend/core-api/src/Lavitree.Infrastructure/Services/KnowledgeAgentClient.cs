using System.Net.Http.Json;
using System.Text.RegularExpressions;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace Lavitree.Infrastructure.Services;

/// <summary>Gọi các endpoint nội bộ của agent-service cho kho tri thức (chuyển từ KnowledgeController).</summary>
public sealed class KnowledgeAgentClient : IKnowledgeAgentClient
{
    private readonly HttpClient _httpClient;
    private readonly IConfiguration _configuration;
    private readonly ILogger<KnowledgeAgentClient> _logger;

    /// <param name="httpClient">Client "AgentServiceClient" đã đặt BaseAddress và Timeout ở Program.cs.</param>
    public KnowledgeAgentClient(HttpClient httpClient, IConfiguration configuration, ILogger<KnowledgeAgentClient> logger)
    {
        _httpClient = httpClient;
        _configuration = configuration;
        _logger = logger;
    }

    public async Task<string> TriggerReindexAsync(string? sourceId, string action)
    {
        try
        {
            var httpClient = _httpClient;
            var internalKey = GetInternalApiKey();

            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            using var request = new HttpRequestMessage(HttpMethod.Post, "/internal/reindex")
            {
                Content = JsonContent.Create(new AgentReindexRequest
                {
                    SourceId = sourceId,
                    Action = action
                })
            };
            request.Headers.Add("X-Internal-Key", internalKey);

            var response = await httpClient.SendAsync(request, cts.Token);
            if (response.IsSuccessStatusCode)
            {
                _logger.LogInformation("Webhook /internal/reindex sent successfully (Action: {Action}, SourceId: {SourceId})", action, sourceId);
                return "accepted";
            }

            _logger.LogWarning("Webhook /internal/reindex returned non-success code: {StatusCode}", response.StatusCode);
            return "failed";
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to call /internal/reindex on agent-service (best-effort)");
            return "failed";
        }
    }

    private static string BuildArticleMetaContext(string? rawArticleText)
    {
        if (string.IsNullOrWhiteSpace(rawArticleText)) return string.Empty;
        var lines = Regex.Split(rawArticleText, @"\r?\n")
            .Select(l => Regex.Replace(l.Trim(), @"[ \t]+", " "))
            .Where(l => !string.IsNullOrWhiteSpace(l))
            .ToList();
        if (lines.Count == 0) return string.Empty;

        var head = lines.Take(10).ToList();
        var tail = lines.Count > 10
            ? lines.Skip(Math.Max(10, lines.Count - 15)).ToList()
            : new List<string>();

        var contextText = tail.Count > 0
            ? $"[HEAD]\n{string.Join("\n", head)}\n[TAIL]\n{string.Join("\n", tail)}"
            : $"[HEAD]\n{string.Join("\n", head)}";

        return contextText.Length > 1800 ? contextText[..1800] : contextText;
    }

    public async Task<AgentSegmentationResult> SegmentArticleAsync(string? modelClass, string rawArticleText, string? sourceUrl)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(rawArticleText) || rawArticleText.Length < 30)
            {
                return new AgentSegmentationResult(null, null);
            }

            var httpClient = _httpClient;
            var internalKey = GetInternalApiKey();

            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(35));
            var reqPayload = new AgentSegmentArticleRequest
            {
                ModelClass = modelClass,
                ArticleText = rawArticleText,
                SourceUrl = sourceUrl
            };

            using var request = new HttpRequestMessage(HttpMethod.Post, "/internal/knowledge/segment-article")
            {
                Content = JsonContent.Create(reqPayload)
            };
            request.Headers.Add("X-Internal-Key", internalKey);

            var response = await httpClient.SendAsync(request, cts.Token);
            if (response.IsSuccessStatusCode)
            {
                var resDto = await response.Content.ReadFromJsonAsync<AgentSegmentArticleResponse>(cancellationToken: cts.Token);
                if (resDto?.Segments != null && resDto.Segments.Count > 0)
                {
                    var segments = new List<ParagraphDto>();
                    int idx = 1;
                    foreach (var s in resDto.Segments)
                    {
                        var text = s.Text.Trim();
                        if (string.IsNullOrEmpty(text)) continue;
                        segments.Add(new ParagraphDto
                        {
                            Id = !string.IsNullOrWhiteSpace(s.Id) ? s.Id : $"P{idx++}",
                            Text = text,
                            SuggestedUnitType = !string.IsNullOrWhiteSpace(s.UnitType) ? s.UnitType.ToUpperInvariant() : "SUMMARY",
                            SuggestedModelClass = string.IsNullOrWhiteSpace(s.ModelClass) ? null : s.ModelClass.Trim(),
                            Mentions = s.Mentions ?? new List<MentionDto>()
                        });
                    }
                    if (segments.Count > 0)
                    {
                        _logger.LogInformation("Agent service successfully segmented article into {Count} semantic chunks", segments.Count);
                        return new AgentSegmentationResult(segments, resDto.Metadata);
                    }
                }
            }
            else
            {
                _logger.LogWarning("Agent service segment-article returned status code {StatusCode}. Falling back to rule-based segmentation.", response.StatusCode);
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Timeout or error calling agent-service /internal/knowledge/segment-article. Falling back to rule-based segmentation.");
        }

        return new AgentSegmentationResult(null, null);
    }

    public async Task<AgentLabelingResult> LabelParagraphsAsync(string? modelClass, List<ParagraphDto> paragraphs, string? rawArticleText)
    {
        var labelMap = new Dictionary<string, AgentParagraphLabel>(StringComparer.OrdinalIgnoreCase);
        AgentSuggestedMetadata? metadata = null;

        try
        {
            // Gửi các đoạn <= 5000 ký tự (khớp schema Agent) để các đoạn dài hoặc cần tách vẫn được AI gán nhãn và trích xuất mentions
            var eligibleParagraphs = paragraphs.Where(p => p.Text.Length <= 5000).ToList();
            if (eligibleParagraphs.Count == 0)
            {
                return new AgentLabelingResult(labelMap, metadata);
            }

            var metaContext = BuildArticleMetaContext(rawArticleText);
            var payloadParagraphs = (!string.IsNullOrWhiteSpace(metaContext)
                    ? eligibleParagraphs.Take(199)
                    : eligibleParagraphs.Take(200))
                .Select(p => new AgentParagraphItem { Id = p.Id, Text = p.Text })
                .ToList();

            if (!string.IsNullOrWhiteSpace(metaContext))
            {
                payloadParagraphs.Add(new AgentParagraphItem { Id = "META_CONTEXT", Text = metaContext });
            }

            var httpClient = _httpClient;
            var internalKey = GetInternalApiKey();

            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(35));
            var reqPayload = new AgentLabelParagraphsRequest
            {
                ModelClass = modelClass,
                Paragraphs = payloadParagraphs
            };

            using var request = new HttpRequestMessage(HttpMethod.Post, "/internal/knowledge/label-paragraphs")
            {
                Content = JsonContent.Create(reqPayload)
            };
            request.Headers.Add("X-Internal-Key", internalKey);

            var response = await httpClient.SendAsync(request, cts.Token);
            if (response.IsSuccessStatusCode)
            {
                var resDto = await response.Content.ReadFromJsonAsync<AgentLabelParagraphsResponse>(cancellationToken: cts.Token);
                if (resDto?.Labels != null)
                {
                    foreach (var item in resDto.Labels)
                    {
                        if (!string.IsNullOrWhiteSpace(item.Id) && !string.IsNullOrWhiteSpace(item.UnitType))
                        {
                            labelMap[item.Id] = item;
                        }
                    }
                }
                metadata = resDto?.Metadata;
            }
            else
            {
                _logger.LogWarning("Agent service label-paragraphs returned status code {StatusCode}", response.StatusCode);
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Timeout or error calling agent-service /internal/knowledge/label-paragraphs. Fallback to manual.");
        }

        return new AgentLabelingResult(labelMap, metadata);
    }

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
}
