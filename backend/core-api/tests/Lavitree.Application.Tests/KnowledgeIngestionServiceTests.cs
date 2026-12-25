using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Tests;

/// <summary>Kiểm luồng nhập bài báo (dán bài → tick chọn đoạn → lưu) với repository và agent-service giả lập.</summary>
public class KnowledgeIngestionServiceTests
{
    private const string LateBlight = "Tomato___Late_blight";
    private const string Url = "https://www.khuyennong.vn/bai-viet?utm_source=fb";
    private const string NormalizedUrl = "https://khuyennong.vn/bai-viet";

    private const string Symptoms =
        "Lá cà chua xuất hiện vết bệnh màu nâu đen, mặt dưới có lớp mốc trắng khi trời ẩm, dùng Mancozeb để phun phòng.";
    private const string Prevention =
        "Vệ sinh đồng ruộng, tiêu hủy tàn dư cây bệnh và luân canh với cây khác họ để giảm nguồn bệnh trong đất.";

    private readonly FakeSources _sources = new();
    private readonly FakeProducts _products = new();
    private readonly FakeSuggestions _suggestions = new();
    private readonly FakeUnitOfWork _unitOfWork = new();
    private readonly FakeAgent _agent = new();
    private readonly FakeSessions _sessions = new();

    private KnowledgeIngestionService CreateService() => new(
        _sources, _products, _suggestions, _unitOfWork, _agent, _sessions, new FakeSettings());

    private static IngestArticleRequestDto Article(string text, string? modelClass = LateBlight) => new()
    {
        SourceUrl = Url,
        ModelClass = modelClass,
        ArticleText = text
    };

    [Fact]
    public async Task Ingest_UsesAgentSegments_AndKeepsSession()
    {
        _agent.Segments = new List<ParagraphDto>
        {
            new() { Id = "P1", Text = Symptoms, SuggestedUnitType = "SYMPTOMS" }
        };

        var result = await CreateService().IngestAsync(Article($"{Symptoms}\n\n{Prevention}"), CancellationToken.None);

        Assert.Equal(ServiceStatus.Ok, result.Status);
        Assert.True(result.Value!.AiSuggestionAvailable);
        Assert.Single(result.Value.Paragraphs);
        Assert.StartsWith("ing-", result.Value.IngestionId);
        Assert.Equal(12, result.Value.IngestionId.Length);
        var session = _sessions.Find(result.Value.IngestionId);
        Assert.NotNull(session);
        Assert.Equal("Cà chua", session!.PlantName);
        Assert.Equal(0, _agent.LabelCalls);
    }

    [Fact]
    public async Task Ingest_DropsSegmentsTheAiRewrote()
    {
        _agent.Segments = new List<ParagraphDto>
        {
            new() { Id = "P1", Text = Symptoms, SuggestedUnitType = "SYMPTOMS" },
            new() { Id = "P2", Text = "Phòng bệnh bằng cách phun thuốc 3 ngày một lần cho tới khi cây khỏi hẳn bệnh.", SuggestedUnitType = "PREVENTION" }
        };

        var result = await CreateService().IngestAsync(Article($"{Symptoms}\n\n{Prevention}"), CancellationToken.None);

        Assert.Equal("P1", Assert.Single(result.Value!.Paragraphs).Id);
        Assert.Equal(1, result.Value.RewrittenDroppedCount);
    }

    [Fact]
    public async Task Ingest_FallsBackToRules_WhenAiRewroteEverything()
    {
        _agent.Segments = new List<ParagraphDto> { new() { Id = "P1", Text = "Một đoạn AI tự viết, không có trong bài báo gốc nào cả.", SuggestedUnitType = "SUMMARY" } };

        var result = await CreateService().IngestAsync(Article($"{Symptoms}\n\n{Prevention}"), CancellationToken.None);

        Assert.StartsWith(Symptoms, result.Value!.Paragraphs[0].Text);
        Assert.Equal(1, _agent.LabelCalls);
    }

    private const string Bai = "## 2.1 Triệu chứng\nĐốm nâu (Hình 1) lan nhanh khi ẩm 85%; phun 2,5 lít [3] mỗi sào.\n- Không phun khi trời mưa.\n1. Tỉa lá bệnh.\nCây có sao không? Cây sẽ hồi phục.";

    [Theory]
    [InlineData("Triệu chứng\nĐốm nâu (Hình 1) lan nhanh khi ẩm 85%; phun 2,5 lít [3] mỗi sào.")]
    [InlineData("**Đốm nâu lan nhanh khi ẩm 85%; phun 2,5 lít mỗi sào.**")]
    [InlineData("• Không phun khi trời mưa. Tỉa lá bệnh.", false)]
    [InlineData("• Không phun khi trời mưa.\n2. Tỉa lá bệnh.")]
    [InlineData("[Hỏi] Cây có sao không?\n[Trả lời] Cây sẽ hồi phục.")]
    [InlineData("Phun khi trời nắng.", false)]
    [InlineData("phun 25 lít mỗi sào", false)]
    [InlineData("phun 2,5 lít mỗi cây", false)]
    [InlineData("Đốm nâu lan khi ẩm 85%", false)]
    [InlineData("Đom nâu", false)]
    public void IsVerbatimOf_ComparesWordsAndNumbers(string segment, bool expected = true) =>
        Assert.Equal(expected, KnowledgeTextRules.IsVerbatimOf(Bai, segment));

    [Fact]
    public async Task Ingest_FallsBackToRules_WhenAgentDown()
    {
        var text = $"{Symptoms}\n\n{Prevention}";

        var result = await CreateService().IngestAsync(Article(text), CancellationToken.None);

        Assert.True(result.Status == ServiceStatus.Ok, result.Detail);
        Assert.False(result.Value!.AiSuggestionAvailable);
        var first = result.Value.Paragraphs[0];
        Assert.Equal("P1", first.Id);
        Assert.StartsWith(Symptoms, first.Text);
        Assert.Null(first.SuggestedUnitType);
        Assert.Equal(1, _agent.LabelCalls);
    }

    [Fact]
    public async Task Ingest_AppliesAgentLabels_ToRuleParagraphs()
    {
        _agent.Labels["P1"] = new AgentParagraphLabel { Id = "P1", UnitType = "TREATMENT" };

        var result = await CreateService().IngestAsync(Article(Symptoms), CancellationToken.None);

        Assert.True(result.Value!.AiSuggestionAvailable);
        Assert.Equal("TREATMENT", result.Value.Paragraphs[0].SuggestedUnitType);
    }

    [Fact]
    public async Task Ingest_RejectsNonHttpUrl_AndShortArticle()
    {
        var badUrl = Article(Symptoms);
        badUrl.SourceUrl = "ftp://example.com/a";
        var urlResult = await CreateService().IngestAsync(badUrl, CancellationToken.None);
        Assert.Equal(ServiceStatus.Invalid, urlResult.Status);
        Assert.Equal("Đường dẫn bài viết phải là URL hợp lệ (http:// hoặc https://).", urlResult.Detail);

        var shortResult = await CreateService().IngestAsync(Article("Quá ngắn."), CancellationToken.None);
        Assert.Equal(ServiceStatus.Invalid, shortResult.Status);
        Assert.Equal("Văn bản bài báo không có đoạn nào đạt độ dài tối thiểu (>= 40 ký tự).", shortResult.Detail);
    }

    [Fact]
    public async Task Commit_ReturnsGone_WhenSessionExpired()
    {
        var result = await CreateService().CommitAsync("ing-missing", Selections(("P1", "SYMPTOMS", null)), CancellationToken.None);

        Assert.Equal(ServiceStatus.Gone, result.Status);
        Assert.Equal("Phiên nhập bài đã hết hạn hoặc không tồn tại. Vui lòng dán lại bài báo.", result.Detail);
    }

    [Fact]
    public async Task Commit_RejectsEditedText()
    {
        var id = SeedSession();

        var result = await CreateService().CommitAsync(id, Selections(("P1", "SYMPTOMS", "Lá cà chua có vết bệnh màu xanh lá rất đẹp và không cần phun thuốc.")), CancellationToken.None);

        Assert.Equal(ServiceStatus.Invalid, result.Status);
        Assert.Contains("không khớp nguyên văn với đoạn P1", result.Detail);
        Assert.Equal(0, _unitOfWork.Saves);
    }

    [Fact]
    public async Task Commit_SavesSources_AndSuggestions_InOneTransaction()
    {
        var id = SeedSession(new MentionDto { Text = "Mancozeb", Kind = "CHEMICAL" }, new MentionDto { Text = "Không có trong đoạn", Kind = "CHEMICAL" });
        _products.Items.Add(new Product { Id = 1, Name = "Dithane", ActiveIngredient = "Mancozeb" });

        var result = await CreateService().CommitAsync(id, Selections(("P1", "SYMPTOMS", null), ("P2", "PREVENTION", null)), CancellationToken.None);

        Assert.Equal(ServiceStatus.Ok, result.Status);
        Assert.Equal(2, result.Value!.CreatedSourceIds.Count);
        Assert.Equal(2, result.Value.VerbatimCountForUrl);
        Assert.Equal("accepted", result.Value.ReindexStatus);
        Assert.All(_sources.Added, s =>
        {
            Assert.Equal(NormalizedUrl, s.SourceUrl);
            Assert.True(s.IsVerbatim && s.IsManualApproved);
            Assert.Equal("Việt Nam", s.SourceScope);
        });
        Assert.Equal("Triệu chứng", _sources.Added[0].ContentType);
        var suggestion = Assert.Single(_suggestions.Added);
        Assert.Equal("Mancozeb", suggestion.MentionText);
        Assert.Equal(1, suggestion.ProductId);
        Assert.Equal("PENDING", suggestion.Status);
        Assert.Equal(2, _unitOfWork.Saves);
        Assert.True(_unitOfWork.Committed);
        Assert.Equal(1, _agent.ReindexCalls);
    }

    [Fact]
    public async Task Commit_SkipsBannedProducts_AndDismissedMentions()
    {
        var id = SeedSession(new MentionDto { Text = "Mancozeb", Kind = "CHEMICAL" });
        _products.Items.Add(new Product { Id = 9, Name = "Thuốc cấm", ActiveIngredient = "Mancozeb lindane" });

        var service = CreateService();
        var result = await service.CommitAsync(id, Selections(("P1", "SYMPTOMS", null)), CancellationToken.None);
        Assert.Null(Assert.Single(_suggestions.Added).ProductId);

        _suggestions.Added.Clear();
        _sources.Existing.Clear();
        _suggestions.Dismissed.Add((LateBlight, "mancozeb"));
        var again = await CreateService().CommitAsync(SeedSession(new MentionDto { Text = "Mancozeb", Kind = "CHEMICAL" }), Selections(("P1", "SYMPTOMS", null)), CancellationToken.None);
        Assert.Equal(ServiceStatus.Ok, result.Status);
        Assert.Equal(ServiceStatus.Ok, again.Status);
        Assert.Empty(_suggestions.Added);
    }

    [Fact]
    public async Task Commit_RollsBack_WhenAllParagraphsAlreadySaved()
    {
        _sources.Existing.Add(new KnowledgeSource { SourceUrl = "http://khuyennong.vn/bai-viet/", EvidenceText = Symptoms, IsVerbatim = true });
        var id = SeedSession();

        var result = await CreateService().CommitAsync(id, Selections(("P1", "SYMPTOMS", null)), CancellationToken.None);

        Assert.Equal(ServiceStatus.Invalid, result.Status);
        Assert.Equal("Tất cả các đoạn bạn chọn đều đã tồn tại trong CSDL cho bài viết này.", result.Detail);
        Assert.True(_unitOfWork.RolledBack);
        Assert.Equal(0, _unitOfWork.Saves);
        Assert.Equal(0, _agent.ReindexCalls);
    }

    [Fact]
    public async Task Commit_RejectsUnknownClass()
    {
        var id = SeedSession();
        var dto = Selections(("P1", "SYMPTOMS", null));
        dto.ModelClass = "Unknown___class";

        var result = await CreateService().CommitAsync(id, dto, CancellationToken.None);

        Assert.Equal("Mã lớp 'Unknown___class' không thuộc 38 lớp được hỗ trợ.", result.Detail);
        Assert.True(_unitOfWork.RolledBack);
    }

    private string SeedSession(params MentionDto[] symptomMentions)
    {
        var id = $"ing-{Guid.NewGuid():N}"[..12];
        _sessions.Save(new CachedIngestionSession
        {
            IngestionId = id,
            ModelClass = LateBlight,
            SourceUrl = Url,
            ArticleLength = 5000,
            Paragraphs = new List<ParagraphDto>
            {
                new() { Id = "P1", Text = Symptoms, Mentions = symptomMentions.ToList() },
                new() { Id = "P2", Text = Prevention }
            }
        });
        return id;
    }

    private static CommitIngestionRequestDto Selections(params (string Id, string UnitType, string? CustomText)[] items) => new()
    {
        Selections = items.Select(i => new CommitSelectionDto { ParagraphId = i.Id, UnitType = i.UnitType, CustomText = i.CustomText }).ToList()
    };

    private sealed class FakeSources : IKnowledgeSourceRepository
    {
        public List<KnowledgeSource> Existing { get; } = new();
        public List<KnowledgeSource> Added { get; } = new();

        public Task<List<VerifiedSourceDto>> GetApprovedSourcesAsync(string classCode, int take, CancellationToken cancellationToken) =>
            Task.FromResult(new List<VerifiedSourceDto>());

        public Task<List<KnowledgeSource>> GetActiveVerbatimAsync(CancellationToken cancellationToken) =>
            Task.FromResult(Existing.Where(s => !s.IsDeleted && s.IsVerbatim).ToList());

        public void AddRange(IEnumerable<KnowledgeSource> sources)
        {
            var list = sources.ToList();
            Added.AddRange(list);
            Existing.AddRange(list);
        }
    }

    private sealed class FakeProducts : IProductRepository
    {
        public List<Product> Items { get; } = new();

        public Task<List<Product>> ListActiveAsync(CancellationToken cancellationToken) => Task.FromResult(Items.Where(p => !p.IsDeleted).ToList());
        public Task<Product?> GetActiveAsync(int id, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<Product>> GetActiveByIdsAsync(IReadOnlyCollection<int> ids, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<Product>> GetByIdsIncludingDeletedAsync(IReadOnlyCollection<int> ids, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<ProductUsageRule>> GetVerifiedUsageRulesAsync(IReadOnlyCollection<int> productIds, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<bool> TryDecreaseStockAsync(int id, int quantity, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task IncreaseStockAsync(int id, int quantity, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    private sealed class FakeSuggestions : IProductSuggestionRepository
    {
        public List<(string ModelClass, string MentionText)> Dismissed { get; } = new();
        public List<ProductSuggestion> Added { get; } = new();

        public Task<List<(string ModelClass, string MentionText)>> GetDismissedMentionsAsync(
            IReadOnlyCollection<string> modelClasses, CancellationToken cancellationToken) =>
            Task.FromResult(Dismissed.Where(d => modelClasses.Contains(d.ModelClass)).ToList());

        public void Add(ProductSuggestion suggestion) => Added.Add(suggestion);
    }

    private sealed class FakeUnitOfWork : IUnitOfWork, IUnitOfWorkTransaction
    {
        public int Saves { get; private set; }
        public bool Committed { get; private set; }
        public bool RolledBack { get; private set; }

        public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
        {
            Saves++;
            return Task.FromResult(1);
        }

        public Task<IUnitOfWorkTransaction> BeginTransactionAsync(CancellationToken cancellationToken = default) =>
            Task.FromResult<IUnitOfWorkTransaction>(this);

        public void DiscardChanges() { }

        public Task CommitAsync(CancellationToken cancellationToken = default)
        {
            Committed = true;
            return Task.CompletedTask;
        }

        public Task RollbackAsync(CancellationToken cancellationToken = default)
        {
            RolledBack = true;
            return Task.CompletedTask;
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class FakeAgent : IKnowledgeAgentClient
    {
        public List<ParagraphDto>? Segments { get; set; }
        public Dictionary<string, AgentParagraphLabel> Labels { get; } = new(StringComparer.OrdinalIgnoreCase);
        public int LabelCalls { get; private set; }
        public int ReindexCalls { get; private set; }

        public Task<AgentSegmentationResult> SegmentArticleAsync(string? modelClass, string rawArticleText, string? sourceUrl) =>
            Task.FromResult(new AgentSegmentationResult(Segments, null));

        public Task<AgentLabelingResult> LabelParagraphsAsync(string? modelClass, List<ParagraphDto> paragraphs, string? rawArticleText)
        {
            LabelCalls++;
            return Task.FromResult(new AgentLabelingResult(Labels, null));
        }

        public Task<string> TriggerReindexAsync(string? sourceId, string action)
        {
            ReindexCalls++;
            return Task.FromResult("accepted");
        }
    }

    private sealed class FakeSessions : IIngestionSessionStore
    {
        private readonly Dictionary<string, CachedIngestionSession> _items = new();

        public void Save(CachedIngestionSession session) => _items[session.IngestionId] = session;

        public CachedIngestionSession? Find(string ingestionId) => _items.GetValueOrDefault(ingestionId);
    }

    private sealed class FakeSettings : IKnowledgeIngestionSettings
    {
        public KnowledgeIngestionLimits GetLimits() => new(30, 5000, 90, 20000);
    }
}
