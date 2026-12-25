using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Lavitree.Infrastructure.Services;

/// <summary>
/// TASK-71 phần 2: tạo cuộc trao đổi cho ca khám ảnh / phiếu chat (kể cả ca có trước tính năng này) và thêm tin nhắn.
/// Ca cũ được tạo khi cần tới, migration không đụng dữ liệu cũ.
/// </summary>
public class ExpertThreadService : IExpertThreadService
{
    private readonly LavitreeDbContext _db;

    public ExpertThreadService(LavitreeDbContext db) => _db = db;

    /// <summary>Tạo cuộc trao đổi còn thiếu của một nông dân, hoặc của mọi người khi userId = null (màn quản trị).</summary>
    public async Task EnsureMissingAsync(Guid? userId, CancellationToken ct)
    {
        var diagnoses = await _db.DiagnosisRecords
            .Include(r => r.ExpertDisease)
            .Where(r => !r.IsDeleted && r.UserId != null && (userId == null || r.UserId == userId))
            .Where(r => r.RequiresExpert || r.ExpertReviewedAt != null)
            .Where(r => !_db.ExpertThreads.Any(t => t.DiagnosisRecordId == r.Id))
            .AsNoTracking()
            .ToListAsync(ct);
        var approvals = await _db.ChatPlanApprovals
            .Where(a => !a.IsDeleted && (userId == null || a.UserId == userId))
            .Where(a => !_db.ExpertThreads.Any(t => t.PlanApprovalId == a.Id))
            .AsNoTracking()
            .ToListAsync(ct);

        foreach (var r in diagnoses) await TryCreateAsync(NewFor(r), ct);
        foreach (var a in approvals) await TryCreateAsync(NewFor(a), ct);
    }

    public async Task<ExpertThread?> ForDiagnosisAsync(Guid diagnosisId, CancellationToken ct)
    {
        var found = await _db.ExpertThreads.FirstOrDefaultAsync(t => t.DiagnosisRecordId == diagnosisId, ct);
        if (found != null) return found;
        var record = await _db.DiagnosisRecords
            .AsNoTracking()
            .Include(r => r.ExpertDisease)
            .FirstOrDefaultAsync(r => r.Id == diagnosisId && !r.IsDeleted && r.UserId != null, ct);
        // Ca chưa gửi chuyên gia thì chưa có cuộc trao đổi
        if (record == null || (!record.RequiresExpert && record.ExpertReviewedAt == null)) return null;
        await TryCreateAsync(NewFor(record), ct);
        return await _db.ExpertThreads.FirstOrDefaultAsync(t => t.DiagnosisRecordId == diagnosisId, ct);
    }

    public async Task<ExpertThread?> ForApprovalAsync(Guid approvalId, CancellationToken ct)
    {
        var found = await _db.ExpertThreads.FirstOrDefaultAsync(t => t.PlanApprovalId == approvalId, ct);
        if (found != null) return found;
        var approval = await _db.ChatPlanApprovals.AsNoTracking().FirstOrDefaultAsync(a => a.Id == approvalId && !a.IsDeleted, ct);
        if (approval == null) return null;
        await TryCreateAsync(NewFor(approval), ct);
        return await _db.ExpertThreads.FirstOrDefaultAsync(t => t.PlanApprovalId == approvalId, ct);
    }

    /// <summary>Thêm một dòng và đổi trạng thái; người gọi tự SaveChanges để lưu cùng lúc với phần khác.</summary>
    public ExpertThreadMessage Append(
        ExpertThread thread, Guid senderId, string senderName, string senderRole, string kind, string body,
        string? imageUrl = null, string? clientId = null, long? replyToId = null)
    {
        var now = DateTime.UtcNow;
        // Ca "Hỏi chung" là chat thường: chuyên gia trả lời là xong, nông dân nhắn tiếp là mở lại, không cần nút chốt
        // hay dòng "ca được mở lại" (UAT 21/12)
        var general = thread.DiagnosisRecordId == null && thread.PlanApprovalId == null;
        if (!general && ExpertThreadRules.Reopens(thread.Status, senderRole, kind))
        {
            _db.ExpertThreadMessages.Add(new ExpertThreadMessage
            {
                ThreadId = thread.Id, SenderUserId = senderId, SenderName = senderName, SenderRole = senderRole,
                Kind = ExpertThreadRules.Reopened, Body = "Nông dân hỏi lại, ca được mở lại.", CreatedAt = now
            });
        }
        var message = new ExpertThreadMessage
        {
            ThreadId = thread.Id, SenderUserId = senderId, SenderName = senderName, SenderRole = senderRole,
            Kind = kind, Body = body, ImageUrl = imageUrl, ClientId = clientId, ReplyToId = replyToId, CreatedAt = now.AddMilliseconds(1)
        };
        _db.ExpertThreadMessages.Add(message);
        thread.Status = general && senderRole == ExpertThreadRules.Expert && kind == ExpertThreadRules.Text
            ? ExpertThreadRules.Closed
            : ExpertThreadRules.NextStatus(thread.Status, senderRole, kind);
        thread.LastActivityAt = message.CreatedAt;
        // Người vừa trả lời là đã đọc mọi tin trước đó trong ca (UAT 21/12: chấm đỏ không tắt dù đã trả lời)
        if (senderRole == ExpertThreadRules.Expert) thread.ExpertLastReadAt = message.CreatedAt;
        else thread.FarmerLastReadAt = message.CreatedAt;
        if (ExpertThreadRules.AutoClaimsOnReply(senderRole, thread.AssignedExpertId))
        {
            // Trả lời đầu tiên (kể cả kết luận ca khám, duyệt phiếu chat) = nhận ca
            thread.AssignedExpertId = senderId;
            thread.AssignedAt = now;
        }
        // Không đụng mốc đã đọc: gửi tin không có nghĩa là đã đọc tin vừa tới
        return message;
    }

    private static ExpertThread NewFor(DiagnosisRecord r)
    {
        // Ca cũ được tạo cuộc trao đổi muộn: lấy giờ của ca, không lấy giờ tạo dòng, để thẻ ca nằm đúng chỗ trong chat
        var openedAt = r.UpdatedAt ?? r.CreatedAt;
        var thread = new ExpertThread { UserId = r.UserId!.Value, DiagnosisRecordId = r.Id, CreatedAt = openedAt, LastActivityAt = openedAt };
        if (r.ExpertReviewedAt is { } at && !string.IsNullOrWhiteSpace(r.ExpertNotes))
        {
            AddPastConclusion(thread, at, null, "Chuyên gia Lavitree",
                ExpertThreadRules.DiagnosisConclusionText(r.ExpertVerdict, r.ExpertDisease?.CommonNameVi ?? r.ExpertOtherDisease, r.ExpertNotes));
        }
        return thread;
    }

    private static ExpertThread NewFor(ChatPlanApproval a)
    {
        var thread = new ExpertThread { UserId = a.UserId, PlanApprovalId = a.Id, CreatedAt = a.CreatedAt, LastActivityAt = a.CreatedAt };
        if (a.ReviewedAt is { } at && a.Status != "PENDING")
        {
            AddPastConclusion(thread, at, a.ReviewedByUserId, a.ReviewedByName ?? "Chuyên gia Lavitree",
                ExpertThreadRules.PlanConclusionText(a.Status, a.RevisedAnswer, a.ReviewerNotes));
        }
        return thread;
    }

    private static void AddPastConclusion(ExpertThread thread, DateTime at, Guid? senderId, string name, string body)
    {
        thread.Status = ExpertThreadRules.Closed;
        thread.LastActivityAt = at;
        thread.ExpertLastReadAt = at;
        if (DateTime.UtcNow - at > ExpertThreadRules.BackfillUnreadWindow) thread.FarmerLastReadAt = at;
        thread.Messages.Add(new ExpertThreadMessage
        {
            SenderUserId = senderId, SenderName = name, SenderRole = ExpertThreadRules.Expert,
            Kind = ExpertThreadRules.Conclusion, Body = body, CreatedAt = at
        });
    }

    private async Task TryCreateAsync(ExpertThread thread, CancellationToken ct)
    {
        var messages = thread.Messages.ToList();
        _db.ExpertThreads.Add(thread);
        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            // Hai lượt gọi cùng lúc: lượt kia đã tạo xong
            foreach (var m in messages) _db.Entry(m).State = EntityState.Detached;
            _db.Entry(thread).State = EntityState.Detached;
        }
    }
}
