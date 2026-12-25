using System.Text.Json;
using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Common;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Services;

/// <summary>
/// TASK-14: lịch sử chat Lavi (STM), tóm tắt hội thoại và hồ sơ nông hộ (LTM). Chuyển từ ChatHistoryController;
/// controller chỉ còn xác thực (JWT hoặc X-Internal-Key) và đổi kết quả thành mã HTTP.
/// </summary>
public sealed class ChatHistoryService : IChatHistoryService
{
    private const string SessionNotFound = "Không tìm thấy phiên hội thoại.";
    private const string ConversationDeleted = "Conversation was deleted.";

    private readonly IChatSessionRepository _sessions;
    private readonly IFarmerProfileRepository _profiles;
    private readonly IUserRepository _users;
    private readonly IDiagnosisRepository _diagnoses;
    private readonly IUnitOfWork _unitOfWork;

    public ChatHistoryService(
        IChatSessionRepository sessions,
        IFarmerProfileRepository profiles,
        IUserRepository users,
        IDiagnosisRepository diagnoses,
        IUnitOfWork unitOfWork)
    {
        _sessions = sessions;
        _profiles = profiles;
        _users = users;
        _diagnoses = diagnoses;
        _unitOfWork = unitOfWork;
    }

    public async Task<ChatSessionListDto> ListSessionsAsync(Guid userId, int limit, CancellationToken cancellationToken)
    {
        var safeLimit = Math.Clamp(limit, 1, 100);
        var now = DateTime.UtcNow;
        var sessions = await _sessions.ListActiveForUserAsync(userId, safeLimit, cancellationToken);
        var items = sessions.Select(s => new ChatSessionSummaryDto
        {
            ConversationId = s.ConversationId,
            Title = s.Title,
            Summary = s.Summary,
            DiseaseCode = s.DiseaseCode,
            Location = s.Location,
            HarvestDaysLeft = HarvestCountdown.Remaining(s.HarvestDaysLeft, s.LastMessageAt, now),
            TurnCount = s.TurnCount,
            CreatedAt = s.CreatedAt,
            UpdatedAt = s.UpdatedAt ?? s.LastMessageAt,
            LastMessageAt = s.LastMessageAt
        }).ToList();

        return new ChatSessionListDto { Total = items.Count, Items = items };
    }

    public async Task<ServiceResult<ChatSessionDetailDto>> GetSessionAsync(
        Guid userId, string conversationId, CancellationToken cancellationToken)
    {
        var session = await _sessions.GetActiveWithMessagesAsync(conversationId, userId, cancellationToken);
        if (session == null)
        {
            return ServiceResult<ChatSessionDetailDto>.Fail(ServiceStatus.NotFound, SessionNotFound);
        }

        return ServiceResult<ChatSessionDetailDto>.Ok(new ChatSessionDetailDto
        {
            ConversationId = session.ConversationId,
            Title = session.Title,
            Summary = session.Summary,
            DiseaseCode = session.DiseaseCode,
            Location = session.Location,
            HarvestDaysLeft = HarvestCountdown.Remaining(session.HarvestDaysLeft, session.LastMessageAt, DateTime.UtcNow),
            TurnCount = session.TurnCount,
            CreatedAt = session.CreatedAt,
            UpdatedAt = session.UpdatedAt ?? session.LastMessageAt,
            LastMessageAt = session.LastMessageAt,
            Messages = session.Messages.OrderBy(m => m.SequenceNumber).Select(m => new ChatMessageDto
            {
                Id = m.Id,
                Role = m.Role,
                Content = m.Content,
                Metadata = ParseMetadataJson(m.MetadataJson),
                // TASK-71: Core quyết định câu nào có nút gửi chuyên gia (kể cả tin nhắn cũ), web chỉ hiện theo
                ExpertReview = m.Role == "assistant" ? ExpertReviewEligibility.Decide(m.MetadataJson, m.Content) : null,
                SequenceNumber = m.SequenceNumber,
                CreatedAt = m.CreatedAt
            }).ToList()
        });
    }

    public async Task<ServiceResult<DeletedChatSessionDto>> DeleteSessionAsync(
        Guid userId, string conversationId, CancellationToken cancellationToken)
    {
        await using var transaction = await _unitOfWork.BeginTransactionAsync(cancellationToken);
        await _sessions.LockConversationAsync(conversationId, cancellationToken);

        var session = await _sessions.FindActiveTrackedAsync(conversationId, userId, cancellationToken);
        if (session == null)
        {
            return ServiceResult<DeletedChatSessionDto>.Fail(ServiceStatus.NotFound, SessionNotFound);
        }

        session.IsDeleted = true;
        await _unitOfWork.SaveChangesAsync(cancellationToken);
        await _sessions.SoftDeleteMessagesAsync(session.Id, DateTime.UtcNow, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return ServiceResult<DeletedChatSessionDto>.Ok(new DeletedChatSessionDto { ConversationId = conversationId });
    }

    public async Task<FarmerProfileDto> GetProfileAsync(Guid userId, CancellationToken cancellationToken)
    {
        var profile = await _profiles.FindActiveAsync(userId, tracked: false, cancellationToken);
        if (profile == null)
        {
            return new FarmerProfileDto();
        }

        return new FarmerProfileDto
        {
            DefaultLocation = profile.DefaultLocation,
            PrimaryCrops = ParsePrimaryCrops(profile.PrimaryCropsJson),
            IsVietGap = profile.IsVietGap,
            IsOrganic = profile.IsOrganic,
            FarmNotes = profile.FarmNotes,
            UpdatedAt = profile.UpdatedAt ?? profile.CreatedAt
        };
    }

    public async Task<FarmerProfileDto> UpsertProfileAsync(
        Guid userId, UpsertFarmerProfileDto payload, CancellationToken cancellationToken)
    {
        var cleanedCrops = (payload.PrimaryCrops ?? new List<string>())
            .Select(c => (c ?? string.Empty).Trim())
            .Where(c => c.Length > 0 && c.Length <= 80)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(20)
            .ToList();

        var location = string.IsNullOrWhiteSpace(payload.DefaultLocation)
            ? null
            : payload.DefaultLocation.Trim()[..Math.Min(payload.DefaultLocation.Trim().Length, 120)];
        var notes = string.IsNullOrWhiteSpace(payload.FarmNotes)
            ? null
            : payload.FarmNotes.Trim()[..Math.Min(payload.FarmNotes.Trim().Length, 500)];

        var profile = await _profiles.FindActiveAsync(userId, tracked: true, cancellationToken);
        if (profile == null)
        {
            profile = new FarmerProfile
            {
                UserId = userId,
                DefaultLocation = location,
                PrimaryCropsJson = JsonSerializer.Serialize(cleanedCrops),
                IsVietGap = payload.IsVietGap,
                IsOrganic = payload.IsOrganic,
                FarmNotes = notes
            };
            _profiles.Add(profile);
        }
        else
        {
            profile.DefaultLocation = location;
            profile.PrimaryCropsJson = JsonSerializer.Serialize(cleanedCrops);
            profile.IsVietGap = payload.IsVietGap;
            profile.IsOrganic = payload.IsOrganic;
            profile.FarmNotes = notes;
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return new FarmerProfileDto
        {
            DefaultLocation = profile.DefaultLocation,
            PrimaryCrops = cleanedCrops,
            IsVietGap = profile.IsVietGap,
            IsOrganic = profile.IsOrganic,
            FarmNotes = profile.FarmNotes,
            UpdatedAt = profile.UpdatedAt ?? profile.CreatedAt
        };
    }

    public async Task<ServiceResult<InternalChatSessionDto>> GetSessionForAgentAsync(
        string conversationId, Guid? userId, int recentMessages, CancellationToken cancellationToken)
    {
        var session = await _sessions.FindActiveAsync(conversationId, cancellationToken);
        if (session == null)
        {
            return await _sessions.IsDeletedConversationAsync(conversationId, cancellationToken)
                ? ServiceResult<InternalChatSessionDto>.Fail(ServiceStatus.Gone, ConversationDeleted)
                : ServiceResult<InternalChatSessionDto>.Fail(ServiceStatus.NotFound, "Session not found.");
        }

        if (userId.HasValue && session.UserId != userId.Value)
        {
            return ServiceResult<InternalChatSessionDto>.Fail(ServiceStatus.Forbidden, "Conversation belongs to another user.");
        }

        var safeLimit = Math.Clamp(recentMessages, 2, 60);
        var messages = await _sessions.GetRecentMessagesAsync(session.Id, safeLimit, cancellationToken);

        return ServiceResult<InternalChatSessionDto>.Ok(new InternalChatSessionDto
        {
            ConversationId = session.ConversationId,
            UserId = session.UserId,
            Title = session.Title,
            Summary = session.Summary,
            DiseaseCode = session.DiseaseCode,
            Location = session.Location,
            HarvestDaysLeft = HarvestCountdown.Remaining(session.HarvestDaysLeft, session.LastMessageAt, DateTime.UtcNow),
            TurnCount = session.TurnCount,
            Messages = messages.Select(m => new InternalChatMessageDto
            {
                Role = m.Role,
                Content = m.Content,
                SequenceNumber = m.SequenceNumber,
                CreatedAt = m.CreatedAt
            }).ToList()
        });
    }

    public async Task<ServiceResult<AppendTurnResultDto>> AppendTurnAsync(
        string conversationId, InternalAppendTurnDto payload, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(conversationId) || conversationId.Length > 100)
        {
            return Invalid("Invalid conversationId.");
        }
        if (payload.UserId == Guid.Empty)
        {
            return Invalid("user_id is required.");
        }
        if (string.IsNullOrWhiteSpace(payload.UserMessage) || string.IsNullOrWhiteSpace(payload.AgentResponse))
        {
            return Invalid("user_message and agent_response are required.");
        }

        await using var transaction = await _unitOfWork.BeginTransactionAsync(cancellationToken);
        await _sessions.LockConversationAsync(conversationId, cancellationToken);

        var session = await _sessions.FindActiveTrackedAsync(conversationId, null, cancellationToken);

        if (session == null && await _sessions.IsDeletedConversationAsync(conversationId, cancellationToken))
        {
            return ServiceResult<AppendTurnResultDto>.Fail(ServiceStatus.Gone, ConversationDeleted);
        }

        if (session != null && session.UserId != payload.UserId)
        {
            return ServiceResult<AppendTurnResultDto>.Fail(ServiceStatus.Forbidden, "Cannot write to another user's chat session.");
        }

        var now = DateTime.UtcNow;
        if (session == null)
        {
            if (!await _users.ExistsActiveAsync(payload.UserId, cancellationToken))
            {
                return ServiceResult<AppendTurnResultDto>.Fail(ServiceStatus.NotFound, "User not found.");
            }

            var defaultTitle = string.IsNullOrWhiteSpace(payload.Title)
                ? payload.UserMessage.Trim()[..Math.Min(payload.UserMessage.Trim().Length, 60)]
                : payload.Title.Trim()[..Math.Min(payload.Title.Trim().Length, 200)];

            session = new ChatSession
            {
                ConversationId = conversationId,
                UserId = payload.UserId,
                Title = defaultTitle,
                Summary = payload.Summary,
                DiseaseCode = payload.DiseaseCode,
                Location = payload.Location,
                HarvestDaysLeft = payload.HarvestDaysLeft,
                TurnCount = 0,
                LastMessageAt = now
            };
            _sessions.Add(session);
        }
        else
        {
            if (payload.Summary != null) session.Summary = payload.Summary;
            if (!string.IsNullOrWhiteSpace(payload.DiseaseCode)) session.DiseaseCode = payload.DiseaseCode;
            if (!string.IsNullOrWhiteSpace(payload.Location)) session.Location = payload.Location;
            // LastMessageAt là mốc của số ngày: lượt không gửi lại số ngày thì phải trừ dần trước khi dời mốc
            session.HarvestDaysLeft = payload.HarvestDaysLeft
                ?? HarvestCountdown.Remaining(session.HarvestDaysLeft, session.LastMessageAt, now);
            session.LastMessageAt = now;
        }

        var maxSeq = await _sessions.GetMaxSequenceAsync(session.Id, cancellationToken);

        string? serializedMeta = null;
        if (payload.AssistantMetadata.HasValue && payload.AssistantMetadata.Value.ValueKind != JsonValueKind.Null)
        {
            serializedMeta = payload.AssistantMetadata.Value.GetRawText();
        }

        _sessions.AddMessage(new ChatMessage
        {
            ChatSessionId = session.Id,
            Role = "user",
            Content = payload.UserMessage,
            SequenceNumber = maxSeq + 1
        });
        _sessions.AddMessage(new ChatMessage
        {
            ChatSessionId = session.Id,
            Role = "assistant",
            Content = payload.AgentResponse,
            MetadataJson = serializedMeta,
            SequenceNumber = maxSeq + 2
        });

        session.TurnCount += 1;
        await _unitOfWork.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);

        return ServiceResult<AppendTurnResultDto>.Ok(new AppendTurnResultDto
        {
            ConversationId = session.ConversationId,
            TurnCount = session.TurnCount,
            HasSummary = !string.IsNullOrWhiteSpace(session.Summary)
        });
    }

    public async Task<FarmerDiagnosisHistoryDto> GetDiagnosisHistoryAsync(Guid userId, int limit, CancellationToken cancellationToken)
    {
        var safeLimit = Math.Clamp(limit, 1, 10);
        var rows = await _diagnoses.GetFarmerHistoryAsync(userId, safeLimit, cancellationToken);
        var records = rows.Select(r => new FarmerDiagnosisRecordDto
        {
            DiagnosisId = r.DiagnosisId,
            DiagnosedAt = r.DiagnosedAt,
            ClassCode = r.ClassCode,
            DiseaseName = r.DiseaseName,
            PlantName = r.PlantName,
            Confidence = r.Confidence,
            IsUncertain = r.IsUncertain,
            RecoveryStatus = DiagnosisRecoveryRules.NormalizeDisplayRecoveryStatus(
                !string.IsNullOrWhiteSpace(r.ClassCode) && r.ClassCode.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase),
                r.HasActivePlan,
                r.RawRecoveryStatus),
            Notes = r.Notes,
            RequiresExpert = r.RequiresExpert,
            ExpertConfirmed = r.ExpertConfirmed,
            FirstGuess = r.FirstGuess,
            ExpertNotes = r.ExpertNotes
        }).ToList();

        return new FarmerDiagnosisHistoryDto { UserId = userId, Total = records.Count, Records = records };
    }

    public async Task<InternalFarmerProfileDto> GetProfileForAgentAsync(Guid userId, CancellationToken cancellationToken)
    {
        var profile = await _profiles.FindActiveAsync(userId, tracked: false, cancellationToken);
        if (profile == null)
        {
            return new InternalFarmerProfileDto { UserId = userId, Exists = false };
        }

        return new InternalFarmerProfileDto
        {
            UserId = userId,
            Exists = true,
            DefaultLocation = profile.DefaultLocation,
            PrimaryCrops = ParsePrimaryCrops(profile.PrimaryCropsJson),
            IsVietGap = profile.IsVietGap,
            IsOrganic = profile.IsOrganic,
            FarmNotes = profile.FarmNotes
        };
    }

    internal static List<string> ParsePrimaryCrops(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new List<string>();
        try
        {
            return JsonSerializer.Deserialize<List<string>>(json) ?? new List<string>();
        }
        catch
        {
            return new List<string>();
        }
    }

    private static object? ParseMetadataJson(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            return JsonSerializer.Deserialize<JsonElement>(json);
        }
        catch
        {
            return null;
        }
    }

    private static ServiceResult<AppendTurnResultDto> Invalid(string detail) =>
        ServiceResult<AppendTurnResultDto>.Fail(ServiceStatus.Invalid, detail);
}
