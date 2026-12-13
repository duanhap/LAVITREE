using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Scheduling;
using Lavitree.Domain.Entities;

namespace Lavitree.Infrastructure.Services;

/// <summary>
/// TASK-69: mỗi sáng kiểm tra lại dự báo cho các bước phun sắp tới. Nay dự báo mưa đúng buổi phun thì tạo
/// thẻ đề xuất dời ngày (người dùng bấm Áp dụng mới đổi). Không bao giờ tự dời bước.
/// </summary>
public partial class CarePlanService
{
    /// <summary>TraceId của đề xuất kiểm tra lại mưa bắt đầu bằng chuỗi này (mỗi bước mỗi ngày một trace).</summary>
    public const string RainRecheckTracePrefix = "rain-recheck:";
    /// <summary>Xét các bước phun từ hôm nay tới hết 3 ngày tới.</summary>
    public const int RainRecheckLookaheadDays = 3;

    public static bool IsRainRecheckProposal(CarePlanProposal p) =>
        p.TraceId.StartsWith(RainRecheckTracePrefix, StringComparison.Ordinal);

    /// <summary>
    /// Chạy kiểm tra lại mưa. <paramref name="onlyUserId"/> null = mọi người dùng (dịch vụ nền buổi sáng).
    /// <paramref name="write"/> false = chỉ tính (để web hiện cảnh báo "không có ngày khô"), không tạo / đổi đề xuất.
    /// </summary>
    public async Task<RainRecheckRunResponse> RunRainRecheckAsync(Guid? onlyUserId, bool write, CancellationToken ct)
    {
        var today = CarePlanValidator.TodayVn();
        var nowHourVn = DateTime.UtcNow.AddHours(7).Hour;
        var until = today.AddDays(RainRecheckLookaheadDays);
        var response = new RainRecheckRunResponse();

        var plans = await _dbContext.CarePlans
            .AsNoTracking()
            .Include(p => p.Steps.Where(s => !s.IsDeleted))
            .Where(p => !p.IsDeleted && p.Status == "ACTIVE"
                && (onlyUserId == null || p.UserId == onlyUserId)
                && p.Steps.Any(s => !s.IsDeleted && s.StepType == "SPRAY" && s.Status == "TODO" && s.ProductId != null
                    && s.ScheduledDate >= today && s.ScheduledDate <= until))
            .ToListAsync(ct);

        // Đề xuất dời vì mưa còn chờ: theo dõi để giữ nguyên, thay mới hoặc đánh dấu hết hiệu lực
        var pending = await _dbContext.CarePlanProposals
            .Where(p => !p.IsDeleted && p.Status == "PENDING" && p.TraceId.StartsWith(RainRecheckTracePrefix)
                && (onlyUserId == null || p.UserId == onlyUserId))
            .ToListAsync(ct);
        var pendingByStep = pending
            .Select(p => (Proposal: p, Ok: RainRecheckDedupe.TryParse(p.IdempotencyKey, out var sid, out _, out _), StepId: sid))
            .Where(x => x.Ok)
            .GroupBy(x => x.StepId)
            .ToDictionary(g => g.Key, g => g.Select(x => x.Proposal).ToList());
        var handled = new HashSet<Guid>();

        void Obsolete(CarePlanProposal p, string reason)
        {
            handled.Add(p.Id);
            if (!write) return;
            // Hết hiệu lực: bỏ khóa để lần sau trời lại mưa vẫn đề xuất được
            p.Status = "EXPIRED";
            p.FailureReason = reason;
            p.ResolvedAt = DateTime.UtcNow;
            p.IdempotencyKey = null;
            response.Expired++;
        }

        foreach (var userPlans in plans.GroupBy(p => p.UserId))
        {
            var userId = userPlans.Key;
            var prefs = await BuildPreferencesInputAsync(userId, null, ct);
            var userSteps = await _dbContext.CarePlanSteps
                .AsNoTracking()
                .Where(s => !s.IsDeleted && s.ScheduledDate != null && s.Status != "SKIPPED"
                    && !s.CarePlan.IsDeleted && s.CarePlan.UserId == userId && s.CarePlan.Status == "ACTIVE")
                .Select(s => new { s.Id, s.CarePlanId, s.StepType, s.ScheduledDate, s.ProductId, s.Status })
                .ToListAsync(ct);

            foreach (var plan in userPlans)
            {
                var targets = plan.Steps
                    .Where(s => s.StepType == "SPRAY" && s.Status == "TODO" && s.ProductId.HasValue
                        && s.ScheduledDate >= today && s.ScheduledDate <= until)
                    .OrderBy(s => s.ScheduledDate)
                    .ToList();

                void KeepAll()
                {
                    foreach (var t in targets)
                        if (pendingByStep.TryGetValue(t.Id, out var list)) list.ForEach(p => handled.Add(p.Id));
                }

                if (string.IsNullOrWhiteSpace(plan.Location))
                {
                    KeepAll();
                    continue;
                }

                WeatherSlotsDto slots;
                try
                {
                    slots = await _weatherService.GetForecastSlotsAsync(plan.Location!, ct);
                }
                catch (Exception ex) when (ex is WeatherUnavailableException or HttpRequestException)
                {
                    // Không có dự báo: không đoán, giữ nguyên các đề xuất đang chờ
                    KeepAll();
                    continue;
                }
                var weather = new WeatherInput
                {
                    IsSimulated = slots.IsSimulated,
                    Slots = slots.Slots.Select(s => new WeatherSlot(s.LocalStart, s.RainProbabilityPercent, s.RainMm)).ToList(),
                };

                var productIds = targets.Select(s => s.ProductId!.Value).Distinct().ToList();
                var products = await _dbContext.Products.AsNoTracking()
                    .Where(p => productIds.Contains(p.Id))
                    .ToDictionaryAsync(p => p.Id, ct);
                var profiles = await ResolveProfilesAsync(products.Values.ToList(), plan.DiseaseCode, plan.PlantId, ct);

                foreach (var step in targets)
                {
                    if (!products.TryGetValue(step.ProductId!.Value, out var product)) continue;
                    response.CheckedSteps++;
                    var rp = profiles[product.Id];
                    var from = step.ScheduledDate!.Value;
                    var result = CareScheduler.RecheckRain(new RainRecheckRequest
                    {
                        Today = today,
                        NowHourVn = nowHourVn,
                        HarvestDate = plan.HarvestDate,
                        Product = new ScheduleProductInput(
                            product.Id, product.Name, product.MedicineType, product.PhiDays, product.RainResistant,
                            !CarePlanValidator.IsProductDisallowedOrBanned(product), rp.Profile, rp.ActionGroup, rp.DoseText),
                        StepDate = from,
                        TimeOfDay = step.TimeOfDay,
                        Preferences = prefs,
                        OtherSteps = userSteps
                            .Where(s => s.Id != step.Id)
                            .Select(s => new ExistingStepInput(s.CarePlanId == plan.Id, s.StepType, s.ScheduledDate!.Value, s.ProductId, s.Status))
                            .ToList(),
                        Weather = weather,
                    });

                    var item = new RainRecheckItemDto
                    {
                        PlanId = plan.Id,
                        PlanTitle = plan.Title,
                        StepId = step.Id,
                        StepTitle = step.Title,
                        ScheduledDate = from,
                        TimeOfDay = result.TimeOfDay,
                        Outcome = result.Outcome,
                        NewDate = result.NewDate,
                    };
                    response.Items.Add(item);
                    var mine = pendingByStep.TryGetValue(step.Id, out var l) ? l : new List<CarePlanProposal>();
                    var resolvedKeys = new List<string>();
                    if (write && result.Outcome == RainRecheckOutcome.Move)
                    {
                        var prefix = RainRecheckDedupe.StepPrefix(step.Id);
                        resolvedKeys = await _dbContext.CarePlanProposals.AsNoTracking()
                            .Where(p => p.UserId == userId && !p.IsDeleted && p.Status != "PENDING"
                                && p.IdempotencyKey != null && p.IdempotencyKey.StartsWith(prefix))
                            .Select(p => p.IdempotencyKey!)
                            .ToListAsync(ct);
                    }
                    var decision = RainRecheckDedupe.Decide(step.Id, from, result,
                        mine.Select(p => p.IdempotencyKey!).ToList(), resolvedKeys);

                    foreach (var p in mine)
                    {
                        if (decision.ObsoleteKeys.Contains(p.IdempotencyKey!)) Obsolete(p, decision.ObsoleteReason!);
                        else handled.Add(p.Id);
                    }
                    if (decision.KeepKey != null)
                    {
                        // Không có gì thay đổi so với lần trước: giữ thẻ cũ, không tạo thêm
                        item.ProposalId = mine.First(p => p.IdempotencyKey == decision.KeepKey).Id;
                        response.Kept++;
                    }
                    if (decision.CreateKey == null || !write) continue;

                    try
                    {
                        var created = await CreateProposalAsync(userId, new CreateCarePlanProposalRequest
                        {
                            CarePlanId = plan.Id,
                            Operations = new List<CarePlanOperationDto>
                            {
                                new() { Op = "update_step", StepId = step.Id, ScheduledDate = result.NewDate },
                            },
                            Summary = RainRecheckSummary(step.Title, from, result.NewDate!.Value),
                            TraceId = $"{RainRecheckTracePrefix}{today:yyyyMMdd}:{step.Id:N}",
                            ConversationId = string.Empty,
                            IdempotencyKey = decision.CreateKey,
                        }, ct);
                        if (created != null)
                        {
                            // Thẻ dời của bước khác trong cùng kế hoạch không được làm thẻ này hỏng (409 lệch xmin):
                            // lúc áp dụng kiểm tra chính bước đó còn đúng ngày cũ (EnsureRainRecheckStillValidAsync).
                            var entity = _dbContext.CarePlanProposals.Local.FirstOrDefault(p => p.Id == created.Id);
                            if (entity != null) entity.BasePlanXmin = null;
                            item.ProposalId = created.Id;
                            response.Created++;
                        }
                    }
                    catch (CarePlanValidationException)
                    {
                        // Ngày mới không qua bộ kiểm tra chung: không đề xuất
                        item.Outcome = "INVALID";
                    }
                }
            }
        }

        // Đề xuất còn chờ mà bước không còn trong diện xét (đã làm, đã dời tay, đã xóa, qua ngày): hết hiệu lực
        foreach (var p in pending.Where(p => !handled.Contains(p.Id)))
        {
            Obsolete(p, RainRecheckDedupe.ReasonStepChanged);
        }

        if (write) await _dbContext.SaveChangesAsync(ct);
        return response;
    }

    /// <summary>
    /// Thẻ dời vì mưa đang chờ trên mọi kế hoạch của người dùng (chỉ đọc DB, không gọi thời tiết).
    /// Bỏ thẻ mà bước đã bị xóa hoặc đã đổi ngày (lần chạy sau sẽ đánh dấu hết hiệu lực).
    /// </summary>
    public async Task<List<RainRecheckPendingDto>> ListPendingRainRechecksAsync(Guid userId, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var proposals = await _dbContext.CarePlanProposals.AsNoTracking()
            .Where(p => p.UserId == userId && !p.IsDeleted && p.Status == "PENDING" && p.ExpiresAt > now
                && p.TraceId.StartsWith(RainRecheckTracePrefix))
            .OrderBy(p => p.CreatedAt)
            .ToListAsync(ct);
        var parsed = proposals
            .Select(p => (P: p, Ok: RainRecheckDedupe.TryParse(p.IdempotencyKey, out var sid, out var from, out var to), StepId: sid, From: from, To: to))
            .Where(x => x.Ok)
            .ToList();
        var stepIds = parsed.Select(x => x.StepId).Distinct().ToList();
        var steps = await _dbContext.CarePlanSteps.AsNoTracking()
            .Where(s => stepIds.Contains(s.Id) && !s.IsDeleted && !s.CarePlan.IsDeleted && s.CarePlan.UserId == userId
                && s.CarePlan.Status == "ACTIVE")
            .Select(s => new { s.Id, s.Title, s.ScheduledDate, s.TimeOfDay, s.Status, s.CarePlanId, PlanTitle = s.CarePlan.Title })
            .ToDictionaryAsync(s => s.Id, ct);

        return parsed
            .Where(x => steps.TryGetValue(x.StepId, out var st) && st.Status == "TODO" && st.ScheduledDate == x.From)
            .Select(x =>
            {
                var st = steps[x.StepId];
                return new RainRecheckPendingDto
                {
                    ProposalId = x.P.Id,
                    PlanId = st.CarePlanId,
                    PlanTitle = st.PlanTitle,
                    StepId = st.Id,
                    StepTitle = st.Title,
                    TimeOfDay = st.TimeOfDay,
                    FromDate = x.From,
                    ToDate = x.To,
                    Summary = x.P.Summary,
                    ExpiresAt = x.P.ExpiresAt,
                };
            })
            .OrderBy(x => x.FromDate)
            .ToList();
    }

    public static string RainRecheckSummary(string stepTitle, DateOnly from, DateOnly to) =>
        $"Dời \"{stepTitle}\" vì dự báo mưa ({from.ToString("dd/MM", CultureInfo.InvariantCulture)} → {to.ToString("dd/MM", CultureInfo.InvariantCulture)}).";

    /// <summary>
    /// Áp dụng thẻ dời vì mưa: bước phải còn TODO và còn đúng ngày cũ. Sai thì đánh dấu hết hiệu lực và báo 409.
    /// </summary>
    private async Task EnsureRainRecheckStillValidAsync(CarePlanProposal proposal, CarePlan? plan, CancellationToken ct)
    {
        if (!IsRainRecheckProposal(proposal) || !RainRecheckDedupe.TryParse(proposal.IdempotencyKey, out var stepId, out var from, out _)) return;
        var step = plan?.Steps.FirstOrDefault(s => s.Id == stepId && !s.IsDeleted);
        if (step != null && step.Status == "TODO" && step.ScheduledDate == from) return;

        proposal.Status = "EXPIRED";
        proposal.FailureReason = "Bước đã đổi ngày hoặc đã làm, đề xuất dời vì mưa không còn đúng.";
        proposal.ResolvedAt = DateTime.UtcNow;
        proposal.IdempotencyKey = null;
        await _dbContext.SaveChangesAsync(ct);
        throw new CarePlanValidationException(
            "Bước này đã đổi ngày hoặc đã làm xong, đề xuất dời vì mưa không còn đúng.",
            statusCode: 409,
            field: "step_id",
            errorCode: "PROPOSAL_STALE");
    }
}
