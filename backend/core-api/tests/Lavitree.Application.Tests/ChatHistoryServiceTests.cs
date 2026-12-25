using System.Text.Json;
using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Tests;

/// <summary>Kiểm nghiệp vụ lịch sử chat Lavi và hồ sơ nông hộ với repository giả lập.</summary>
public class ChatHistoryServiceTests
{
    private static readonly Guid Farmer = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid Other = Guid.Parse("22222222-2222-2222-2222-222222222222");

    private readonly FakeSessions _sessions = new();
    private readonly FakeProfiles _profiles = new();
    private readonly FakeUsers _users = new();
    private readonly FakeDiagnoses _diagnoses = new();
    private readonly FakeUnitOfWork _unitOfWork = new();

    private ChatHistoryService CreateService() => new(_sessions, _profiles, _users, _diagnoses, _unitOfWork);

    private static InternalAppendTurnDto Turn(Guid userId, string? title = null, int? harvestDays = null) => new()
    {
        UserId = userId,
        UserMessage = "  Lá cà chua bị vàng mép thì phải làm sao để cứu cây trước vụ thu hoạch sắp tới?  ",
        AgentResponse = "Bạn kiểm tra mặt dưới lá trước nhé.",
        Title = title,
        HarvestDaysLeft = harvestDays,
        AssistantMetadata = JsonDocument.Parse("{\"disease\":\"Tomato___Late_blight\"}").RootElement
    };

    [Fact]
    public async Task AppendTurn_CreatesSession_WithTwoMessages()
    {
        var result = await CreateService().AppendTurnAsync("conv-1", Turn(Farmer), CancellationToken.None);

        Assert.Equal(ServiceStatus.Ok, result.Status);
        Assert.Equal(1, result.Value!.TurnCount);
        var session = Assert.Single(_sessions.Items);
        var asked = Turn(Farmer).UserMessage.Trim();
        Assert.Equal(asked[..60], session.Title);
        Assert.Equal(new[] { 1, 2 }, _sessions.Messages.Select(m => m.SequenceNumber));
        Assert.Equal("{\"disease\":\"Tomato___Late_blight\"}", _sessions.Messages[1].MetadataJson);
        Assert.True(_unitOfWork.Committed);
        Assert.Equal(1, _sessions.Locks);
    }

    [Fact]
    public async Task AppendTurn_ContinuesSequence_OnExistingSession()
    {
        var service = CreateService();
        await service.AppendTurnAsync("conv-1", Turn(Farmer), CancellationToken.None);

        var result = await service.AppendTurnAsync("conv-1", Turn(Farmer, harvestDays: 12), CancellationToken.None);

        Assert.Equal(2, result.Value!.TurnCount);
        Assert.Equal(new[] { 1, 2, 3, 4 }, _sessions.Messages.Select(m => m.SequenceNumber));
        Assert.Equal(12, _sessions.Items[0].HarvestDaysLeft);
    }

    [Fact]
    public async Task AppendTurn_RejectsOtherUser_DeletedConversation_AndUnknownUser()
    {
        var service = CreateService();
        await service.AppendTurnAsync("conv-1", Turn(Farmer), CancellationToken.None);

        var other = await service.AppendTurnAsync("conv-1", Turn(Other), CancellationToken.None);
        Assert.Equal(ServiceStatus.Forbidden, other.Status);
        Assert.Equal("Cannot write to another user's chat session.", other.Detail);

        _sessions.Items[0].IsDeleted = true;
        var gone = await service.AppendTurnAsync("conv-1", Turn(Farmer), CancellationToken.None);
        Assert.Equal(ServiceStatus.Gone, gone.Status);

        _users.Exists = false;
        var unknown = await service.AppendTurnAsync("conv-2", Turn(Farmer), CancellationToken.None);
        Assert.Equal(ServiceStatus.NotFound, unknown.Status);
        Assert.Equal("User not found.", unknown.Detail);
    }

    [Theory]
    [InlineData("", "Invalid conversationId.")]
    [InlineData("conv-1", "user_id is required.")]
    public async Task AppendTurn_ValidatesInput_BeforeOpeningTransaction(string conversationId, string detail)
    {
        var payload = Turn(conversationId.Length == 0 ? Farmer : Guid.Empty);

        var result = await CreateService().AppendTurnAsync(conversationId, payload, CancellationToken.None);

        Assert.Equal(ServiceStatus.Invalid, result.Status);
        Assert.Equal(detail, result.Detail);
        Assert.Equal(0, _sessions.Locks);
    }

    [Fact]
    public async Task GetSession_OnlyReturnsOwnersSession_WithExpertButtonOnAssistant()
    {
        var service = CreateService();
        await service.AppendTurnAsync("conv-1", Turn(Farmer), CancellationToken.None);

        var mine = await service.GetSessionAsync(Farmer, "conv-1", CancellationToken.None);
        var notMine = await service.GetSessionAsync(Other, "conv-1", CancellationToken.None);

        Assert.Equal(ServiceStatus.Ok, mine.Status);
        Assert.Null(mine.Value!.Messages[0].ExpertReview);
        Assert.NotNull(mine.Value.Messages[1].ExpertReview);
        Assert.IsType<JsonElement>(mine.Value.Messages[1].Metadata);
        Assert.Equal(ServiceStatus.NotFound, notMine.Status);
        Assert.Equal("Không tìm thấy phiên hội thoại.", notMine.Detail);
    }

    [Fact]
    public async Task DeleteSession_SoftDeletesSessionAndMessages()
    {
        var service = CreateService();
        await service.AppendTurnAsync("conv-1", Turn(Farmer), CancellationToken.None);

        var result = await service.DeleteSessionAsync(Farmer, "conv-1", CancellationToken.None);
        var forAgent = await service.GetSessionForAgentAsync("conv-1", null, 20, CancellationToken.None);

        Assert.Equal(ServiceStatus.Ok, result.Status);
        Assert.True(result.Value!.Deleted);
        Assert.All(_sessions.Messages, m => Assert.True(m.IsDeleted));
        Assert.Equal(ServiceStatus.Gone, forAgent.Status);
        Assert.Equal("Conversation was deleted.", forAgent.Detail);
    }

    [Fact]
    public async Task GetSessionForAgent_ChecksOwner_AndClampsMessageCount()
    {
        var service = CreateService();
        for (var i = 0; i < 3; i++)
        {
            await service.AppendTurnAsync("conv-1", Turn(Farmer), CancellationToken.None);
        }

        var forbidden = await service.GetSessionForAgentAsync("conv-1", Other, 20, CancellationToken.None);
        var recent = await service.GetSessionForAgentAsync("conv-1", Farmer, 1, CancellationToken.None);
        var missing = await service.GetSessionForAgentAsync("conv-x", null, 20, CancellationToken.None);

        Assert.Equal(ServiceStatus.Forbidden, forbidden.Status);
        Assert.Equal(new[] { 5, 6 }, recent.Value!.Messages.Select(m => m.SequenceNumber));
        Assert.Equal(ServiceStatus.NotFound, missing.Status);
        Assert.Equal("Session not found.", missing.Detail);
    }

    [Fact]
    public async Task UpsertProfile_CleansInput_AndUpdatesExistingProfile()
    {
        var service = CreateService();
        var payload = new UpsertFarmerProfileDto
        {
            DefaultLocation = "  " + new string('A', 130) + "  ",
            PrimaryCrops = new List<string> { " Cà chua ", "cà chua", "", new string('x', 81), "Ớt" },
            IsVietGap = true
        };

        var created = await service.UpsertProfileAsync(Farmer, payload, CancellationToken.None);
        payload.FarmNotes = "Vườn 2 sào";
        await service.UpsertProfileAsync(Farmer, payload, CancellationToken.None);

        Assert.Equal(120, created.DefaultLocation!.Length);
        Assert.Equal(new[] { "Cà chua", "Ớt" }, created.PrimaryCrops);
        var stored = Assert.Single(_profiles.Items);
        Assert.Equal("Vườn 2 sào", stored.FarmNotes);
        Assert.Equal(new[] { "Cà chua", "Ớt" }, JsonSerializer.Deserialize<List<string>>(stored.PrimaryCropsJson));
        Assert.Equal(2, _unitOfWork.Saves);

        var forAgent = await service.GetProfileForAgentAsync(Farmer, CancellationToken.None);
        Assert.True(forAgent.Exists);
        Assert.Equal(new[] { "Cà chua", "Ớt" }, forAgent.PrimaryCrops);
        var none = await service.GetProfileAsync(Other, CancellationToken.None);
        Assert.Null(none.UpdatedAt);
        Assert.Empty(none.PrimaryCrops);
    }

    [Fact]
    public async Task DiagnosisHistory_ClampsLimit_AndNormalizesRecoveryStatus()
    {
        _diagnoses.Rows.Add(new FarmerDiagnosisRow(Guid.NewGuid(), DateTime.UtcNow, "Tomato___healthy", "Khỏe", "Cà chua", 0.9, false, false, "Bị lại", null, false, true, "Bệnh đốm vòng", "Cắt lá bệnh"));

        var result = await CreateService().GetDiagnosisHistoryAsync(Farmer, 99, CancellationToken.None);

        Assert.Equal(10, _diagnoses.LastTake);
        Assert.Equal(1, result.Total);
        Assert.Equal(
            DiagnosisRecoveryRules.NormalizeDisplayRecoveryStatus(true, false, "Bị lại"),
            result.Records[0].RecoveryStatus);
        Assert.Equal("Bệnh đốm vòng", result.Records[0].FirstGuess);
        Assert.Equal("Cắt lá bệnh", result.Records[0].ExpertNotes);
    }

    private sealed class FakeSessions : IChatSessionRepository
    {
        public List<ChatSession> Items { get; } = new();
        public List<ChatMessage> Messages { get; } = new();
        public int Locks { get; private set; }

        private IEnumerable<ChatSession> Active(string id) => Items.Where(s => !s.IsDeleted && s.ConversationId == id);

        public Task<List<ChatSession>> ListActiveForUserAsync(Guid userId, int take, CancellationToken cancellationToken) =>
            Task.FromResult(Items.Where(s => !s.IsDeleted && s.UserId == userId).OrderByDescending(s => s.LastMessageAt).Take(take).ToList());

        public Task<ChatSession?> GetActiveWithMessagesAsync(string conversationId, Guid userId, CancellationToken cancellationToken)
        {
            var session = Active(conversationId).FirstOrDefault(s => s.UserId == userId);
            if (session != null)
            {
                session.Messages = Messages.Where(m => m.ChatSessionId == session.Id && !m.IsDeleted).ToList();
            }
            return Task.FromResult(session);
        }

        public Task<ChatSession?> FindActiveTrackedAsync(string conversationId, Guid? userId, CancellationToken cancellationToken) =>
            Task.FromResult(Active(conversationId).FirstOrDefault(s => userId == null || s.UserId == userId));

        public Task<ChatSession?> FindActiveAsync(string conversationId, CancellationToken cancellationToken) =>
            Task.FromResult(Active(conversationId).FirstOrDefault());

        public Task<bool> IsDeletedConversationAsync(string conversationId, CancellationToken cancellationToken) =>
            Task.FromResult(Items.Any(s => s.IsDeleted && s.ConversationId == conversationId));

        public Task LockConversationAsync(string conversationId, CancellationToken cancellationToken)
        {
            Locks++;
            return Task.CompletedTask;
        }

        public Task SoftDeleteMessagesAsync(Guid chatSessionId, DateTime nowUtc, CancellationToken cancellationToken)
        {
            foreach (var m in Messages.Where(m => m.ChatSessionId == chatSessionId)) m.IsDeleted = true;
            return Task.CompletedTask;
        }

        public Task<List<ChatMessage>> GetRecentMessagesAsync(Guid chatSessionId, int take, CancellationToken cancellationToken) =>
            Task.FromResult(Messages.Where(m => !m.IsDeleted && m.ChatSessionId == chatSessionId)
                .OrderByDescending(m => m.SequenceNumber).Take(take).OrderBy(m => m.SequenceNumber).ToList());

        public Task<int> GetMaxSequenceAsync(Guid chatSessionId, CancellationToken cancellationToken) =>
            Task.FromResult(Messages.Where(m => m.ChatSessionId == chatSessionId).Select(m => (int?)m.SequenceNumber).Max() ?? 0);

        public void Add(ChatSession session) => Items.Add(session);

        public void AddMessage(ChatMessage message) => Messages.Add(message);
    }

    private sealed class FakeProfiles : IFarmerProfileRepository
    {
        public List<FarmerProfile> Items { get; } = new();

        public Task<FarmerProfile?> FindActiveAsync(Guid userId, bool tracked, CancellationToken cancellationToken) =>
            Task.FromResult(Items.FirstOrDefault(p => !p.IsDeleted && p.UserId == userId));

        public void Add(FarmerProfile profile) => Items.Add(profile);
    }

    private sealed class FakeUsers : IUserRepository
    {
        public bool Exists { get; set; } = true;

        public Task<string?> GetFullNameAsync(Guid userId, CancellationToken cancellationToken) => Task.FromResult<string?>(null);

        public Task<bool> ExistsActiveAsync(Guid userId, CancellationToken cancellationToken) => Task.FromResult(Exists);
    }

    private sealed class FakeDiagnoses : IDiagnosisRepository
    {
        public List<FarmerDiagnosisRow> Rows { get; } = new();
        public int LastTake { get; private set; }

        public Task<List<FarmerDiagnosisRow>> GetFarmerHistoryAsync(Guid userId, int take, CancellationToken cancellationToken)
        {
            LastTake = take;
            return Task.FromResult(Rows.Take(take).ToList());
        }

        public void Add(DiagnosisRecord record) => throw new NotSupportedException();
        public Task<DiagnosisRecord?> FindByIdAsync(Guid id, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<DiagnosisRecord?> FindWithDiseaseAndPlanAsync(Guid id, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<DiagnosisRecord?> GetDetailAsync(Guid id, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<DiagnosisRecord>> GetByCarePlanAsync(Guid userId, Guid carePlanId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<Dictionary<Guid, ExpertThread>> GetThreadsWithConclusionsAsync(IReadOnlyCollection<Guid> diagnosisIds, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<int> CountByUserAsync(Guid userId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<DiagnosisRecord>> GetPageByUserAsync(Guid userId, int page, int pageSize, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<EscalationItemDto>> GetEscalationsAsync(string? predictedClass, int? expertDiseaseId, string? verdict, Guid? id, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    private sealed class FakeUnitOfWork : IUnitOfWork, IUnitOfWorkTransaction
    {
        public int Saves { get; private set; }
        public bool Committed { get; private set; }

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

        public Task RollbackAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }
}
