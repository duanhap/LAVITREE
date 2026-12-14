using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Scheduling;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;

namespace Lavitree.Infrastructure.Services;

/// <summary>
/// TASK-49: Bộ lập lịch Kế hoạch chăm vườn. Service nạp dữ liệu (phiếu liều đã duyệt, bước của mọi kế hoạch,
/// ngày bận, dự báo) rồi gọi hàm thuần <see cref="CareScheduler"/>. Không bao giờ ghi khi người dùng chưa bấm Áp dụng.
/// </summary>
public partial class CarePlanService
{
    public const int MaxScheduleProducts = 10;
    public const int MaxBusyDates = 60;
    public const int MaxExtraBusyDates = 14;

    // =========================================================================
    // CÀI ĐẶT LẬP LỊCH (NGÀY BẬN)
    // =========================================================================

    public async Task<CareSchedulePreferencesDto> GetSchedulePreferencesAsync(Guid userId, CancellationToken ct)
    {
        var (prefs, dates) = await LoadPreferencesAsync(userId, ct);
        return new CareSchedulePreferencesDto
        {
            BusyWeekdays = Enumerable.Range(1, 7).Where(i => (prefs.BusyWeekdays & (1 << (i - 1))) != 0).ToList(),
            BusyDates = dates.Select(d => new CareScheduleBusyDateDto { Date = d.Date, Note = d.Note }).ToList(),
            MaxSpraysPerDay = prefs.MaxSpraysPerDay,
            PreferredTimeOfDay = prefs.PreferredTimeOfDay,
        };
    }

    public async Task<CareSchedulePreferencesDto> SaveSchedulePreferencesAsync(
        Guid userId,
        CareSchedulePreferencesDto req,
        CancellationToken ct)
    {
        var weekdays = req.BusyWeekdays ?? new List<int>();
        if (weekdays.Any(d => d < 1 || d > 7))
            throw new CarePlanValidationException("Thứ bận phải từ 1 (Thứ 2) đến 7 (Chủ nhật).", 422, "busy_weekdays");
        if (weekdays.Distinct().Count() >= 7)
            throw new CarePlanValidationException("Không thể bận cả 7 ngày trong tuần.", 422, "busy_weekdays");
        if (req.MaxSpraysPerDay < 1 || req.MaxSpraysPerDay > 3)
            throw new CarePlanValidationException("Số lần phun tối đa mỗi ngày phải từ 1 đến 3.", 422, "max_sprays_per_day");
        var preferred = CarePlanValidator.NormalizeTimeOfDay(req.PreferredTimeOfDay);

        var today = CarePlanValidator.TodayVn();
        var dates = (req.BusyDates ?? new List<CareScheduleBusyDateDto>())
            .Where(d => d.Date >= today)
            .GroupBy(d => d.Date)
            .Select(g => g.First())
            .OrderBy(d => d.Date)
            .ToList();
        if (dates.Count > MaxBusyDates)
            throw new CarePlanValidationException($"Chỉ lưu tối đa {MaxBusyDates} ngày bận.", 422, "busy_dates");
        if (dates.Any(d => d.Date > today.AddDays(365)))
            throw new CarePlanValidationException("Ngày bận chỉ được trong vòng 1 năm tới.", 422, "busy_dates");

        var mask = weekdays.Distinct().Aggregate(0, (acc, d) => acc | (1 << (d - 1)));
        var pref = await _dbContext.CareSchedulePreferences.FirstOrDefaultAsync(p => p.UserId == userId, ct);
        if (pref == null)
        {
            pref = new CareSchedulePreference { UserId = userId };
            _dbContext.CareSchedulePreferences.Add(pref);
        }
        pref.BusyWeekdays = mask;
        pref.MaxSpraysPerDay = req.MaxSpraysPerDay;
        pref.PreferredTimeOfDay = preferred;
        pref.UpdatedAt = DateTime.UtcNow;

        // Thay toàn bộ ngày bận (kể cả ngày đã qua: dọn luôn)
        var old = await _dbContext.CareScheduleBusyDates.Where(d => d.UserId == userId).ToListAsync(ct);
        _dbContext.CareScheduleBusyDates.RemoveRange(old);
        foreach (var d in dates)
        {
            _dbContext.CareScheduleBusyDates.Add(new CareScheduleBusyDate
            {
                UserId = userId,
                Date = d.Date,
                Note = TrimToNull(d.Note, 100),
            });
        }
        await _dbContext.SaveChangesAsync(ct);
        return await GetSchedulePreferencesAsync(userId, ct);
    }

    // =========================================================================
    // XEM TRƯỚC / ÁP DỤNG / ĐỀ XUẤT QUA LAVI
    // =========================================================================

    public async Task<SchedulePreviewResponse?> PreviewScheduleAsync(
        Guid userId,
        Guid planId,
        SchedulePreviewRequest req,
        CancellationToken ct)
    {
        var ctx = await BuildScheduleContextAsync(userId, planId, req.ProductIds, req.StartDate, null, tracking: false, ct);
        return ctx == null ? null : MapPreview(ctx, CareScheduler.Plan(ctx.Request));
    }

    public async Task<ScheduleApplyResponse?> ApplyScheduleAsync(
        Guid userId,
        Guid planId,
        ScheduleApplyRequest req,
        CancellationToken ct)
    {
        var ctx = await BuildScheduleContextAsync(userId, planId, req.ProductIds, req.StartDate, null, tracking: true, ct);
        if (ctx == null) return null;

        // Không tin bản nháp client gửi lên: tính lại trên dữ liệu mới nhất, khác bản đã xem thì 409
        var result = CareScheduler.Plan(ctx.Request);
        var preview = MapPreview(ctx, result);
        if (!string.Equals(preview.Fingerprint, req.Fingerprint, StringComparison.Ordinal))
        {
            throw new ScheduleStaleException(preview);
        }
        if (result.Steps.Count == 0)
        {
            throw new CarePlanValidationException(
                "Lịch gợi ý không có bước nào để thêm.",
                statusCode: 422,
                field: "product_ids",
                errorCode: "SCHEDULE_EMPTY");
        }

        var plan = ctx.Plan;
        ApplyClientRowVersion(plan, req.RowVersion);

        await using var tx = await _dbContext.Database.BeginTransactionAsync(ct);
        var nextOrder = plan.Steps.Where(s => !s.IsDeleted).Select(s => s.StepOrder).DefaultIfEmpty(0).Max() + 1;
        foreach (var s in result.Steps)
        {
            // R2 / R5 kiểm tra lại qua CarePlanValidator dùng chung (không viết bộ kiểm tra thứ hai)
            var step = await BuildValidatedStepAsync(plan, ToStepRequest(s), nextOrder++, ct);
            plan.Steps.Add(step);
            _dbContext.CarePlanSteps.Add(step);
            _dbContext.CarePlanRevisions.Add(new CarePlanRevision
            {
                CarePlanId = plan.Id,
                StepId = step.Id,
                UserId = userId,
                ActorType = "USER",
                ActorUserId = userId,
                Action = "ADD_STEP",
                BeforeJson = null,
                AfterJson = SerializeStepSnapshot(step),
                Summary = $"Thêm theo lịch gợi ý: \"{step.Title}\""
            });
        }
        plan.UpdatedAt = DateTime.UtcNow;
        await _dbContext.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        return new ScheduleApplyResponse
        {
            AddedStepCount = result.Steps.Count,
            Plan = (await GetByIdForUserAsync(userId, plan.Id, ct))!,
        };
    }

    /// <summary>Lavi gọi qua API nội bộ: tạo bản nháp rồi lưu thành thẻ đề xuất nhóm B (người dùng bấm Áp dụng).</summary>
    public async Task<InternalScheduleProposalResponse?> CreateScheduleProposalAsync(
        Guid userId,
        Guid planId,
        InternalScheduleProposalRequest req,
        CancellationToken ct)
    {
        var extra = (req.ExtraBusyDates ?? new List<DateOnly>()).Distinct().ToList();
        if (extra.Count > MaxExtraBusyDates)
            throw new CarePlanValidationException($"Tối đa {MaxExtraBusyDates} ngày bận bổ sung cho một lần gợi ý.", 422, "extra_busy_dates");

        var ctx = await BuildScheduleContextAsync(userId, planId, req.ProductIds, req.StartDate, extra, tracking: false, ct);
        if (ctx == null) return null;

        var result = CareScheduler.Plan(ctx.Request);
        var preview = MapPreview(ctx, result);
        if (result.Steps.Count == 0)
        {
            return new InternalScheduleProposalResponse { Proposal = null, Preview = preview };
        }

        var ops = result.Steps.Select(s =>
        {
            var r = ToStepRequest(s);
            return new CarePlanOperationDto
            {
                Op = "add_step",
                StepType = r.StepType,
                Title = r.Title,
                ScheduledDate = r.ScheduledDate,
                TimeOfDay = r.TimeOfDay,
                ProductId = r.ProductId,
                DosageText = r.DosageText,
                Notes = r.Notes,
            };
        }).ToList();

        var sprayCount = result.Steps.Count(s => s.StepType == "SPRAY");
        var fertCount = result.Steps.Count(s => s.StepType == "FERTILIZE");
        // Khoảng ngày chỉ tính các lần phun / bón (không tính bước ghi chú, thu hoạch)
        var work = result.Steps.Where(s => s.StepType == "SPRAY" || s.StepType == "FERTILIZE").ToList();
        var range = work.Count == 0 ? result.Steps : work;
        var first = range.Min(s => s.Date);
        var last = range.Max(s => s.Date);
        var parts = new List<string>();
        if (sprayCount > 0) parts.Add($"{sprayCount} lần phun");
        if (fertCount > 0) parts.Add($"{fertCount} lần bón");
        if (parts.Count == 0) parts.Add($"{result.Steps.Count} bước");
        var when = first == last ? $"ngày {first:dd/MM}" : $"từ {first:dd/MM} đến {last:dd/MM}";
        var summary = $"Lịch gợi ý cho \"{ctx.Plan.Title}\": {string.Join(", ", parts)}, {when}.";

        var proposal = await CreateProposalAsync(userId, new CreateCarePlanProposalRequest
        {
            CarePlanId = planId,
            Operations = ops,
            Summary = summary,
            TraceId = req.TraceId,
            ConversationId = req.ConversationId,
            IdempotencyKey = req.IdempotencyKey,
        }, ct);

        return new InternalScheduleProposalResponse { Proposal = proposal, Preview = preview };
    }

    // =========================================================================
    // NẠP DỮ LIỆU CHO BỘ LẬP LỊCH
    // =========================================================================

    private sealed class ScheduleContext
    {
        public required CarePlan Plan { get; init; }
        public required ScheduleRequest Request { get; init; }
        public required Dictionary<int, Product> Products { get; init; }
        public required ScheduleWeatherInfoDto Weather { get; init; }
    }

    private sealed record ResolvedProfile(UsageProfile? Profile, string? ActionGroup, string? DoseText);

    private async Task<ScheduleContext?> BuildScheduleContextAsync(
        Guid userId,
        Guid planId,
        List<int>? productIds,
        DateOnly? startDate,
        List<DateOnly>? extraBusyDates,
        bool tracking,
        CancellationToken ct)
    {
        var ids = (productIds ?? new List<int>()).Distinct().ToList();
        if (ids.Count == 0)
            throw new CarePlanValidationException("Hãy chọn ít nhất một sản phẩm để lập lịch.", 422, "product_ids");
        if (ids.Count > MaxScheduleProducts)
            throw new CarePlanValidationException($"Chỉ lập lịch tối đa {MaxScheduleProducts} sản phẩm một lần.", 422, "product_ids");

        var planQuery = _dbContext.CarePlans
            .Include(p => p.Steps.Where(s => !s.IsDeleted))
            .Where(p => !p.IsDeleted && p.Id == planId && p.UserId == userId);
        var plan = tracking ? await planQuery.FirstOrDefaultAsync(ct) : await planQuery.AsNoTracking().FirstOrDefaultAsync(ct);
        if (plan == null) return null;
        if (!string.Equals(plan.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
            throw new CarePlanValidationException("Chỉ lập lịch cho kế hoạch đang hoạt động (ACTIVE).", 422, "status");

        var today = CarePlanValidator.TodayVn();
        var start = startDate ?? today;
        if (start < today)
            throw new CarePlanValidationException("Ngày bắt đầu không được trước hôm nay.", 422, "start_date");
        if (start > today.AddDays(365))
            throw new CarePlanValidationException("Ngày bắt đầu chỉ được trong vòng 1 năm tới.", 422, "start_date");

        var products = await _dbContext.Products
            .AsNoTracking()
            .Where(p => ids.Contains(p.Id) && !p.IsDeleted)
            .ToDictionaryAsync(p => p.Id, ct);
        var missing = ids.Where(id => !products.ContainsKey(id)).ToList();
        if (missing.Count > 0)
            throw new CarePlanValidationException("Có sản phẩm không tồn tại trong kho.", 422, "product_ids");

        var profiles = await ResolveProfilesAsync(products.Values.ToList(), plan.DiseaseCode, plan.PlantId, ct);

        var inputs = ids.Select(id =>
        {
            var p = products[id];
            var rp = profiles[id];
            return new ScheduleProductInput(
                p.Id,
                p.Name,
                p.MedicineType,
                p.PhiDays,
                p.RainResistant,
                !CarePlanValidator.IsProductDisallowedOrBanned(p),
                rp.Profile,
                rp.ActionGroup,
                rp.DoseText);
        }).ToList();

        // Bước của mọi kế hoạch ACTIVE của user (R4, R8); bước SKIPPED bỏ qua
        var otherSteps = await _dbContext.CarePlanSteps
            .AsNoTracking()
            .Where(s => !s.IsDeleted && s.ScheduledDate != null && s.Status != "SKIPPED"
                && s.CarePlanId != plan.Id
                && !s.CarePlan.IsDeleted && s.CarePlan.UserId == userId && s.CarePlan.Status == "ACTIVE")
            .Select(s => new { s.StepType, s.ScheduledDate, s.ProductId, s.Status })
            .ToListAsync(ct);
        var existing = plan.Steps
            .Where(s => !s.IsDeleted && s.ScheduledDate.HasValue && s.Status != "SKIPPED")
            .Select(s => new ExistingStepInput(true, s.StepType, s.ScheduledDate!.Value, s.ProductId, s.Status))
            .Concat(otherSteps.Select(s => new ExistingStepInput(false, s.StepType, s.ScheduledDate!.Value, s.ProductId, s.Status)))
            .ToList();

        var prefs = await BuildPreferencesInputAsync(userId, extraBusyDates, ct);

        // Thời tiết: chỉ cần khi có thuốc phun không chống rửa trôi
        var weatherInfo = new ScheduleWeatherInfoDto { MissingLocation = string.IsNullOrWhiteSpace(plan.Location) };
        WeatherInput? weather = null;
        var needsWeather = inputs.Any(i => !i.IsSupply && !i.RainResistant);
        if (needsWeather && !weatherInfo.MissingLocation)
        {
            try
            {
                var slots = await _weatherService.GetForecastSlotsAsync(plan.Location!, ct);
                weather = new WeatherInput
                {
                    IsSimulated = slots.IsSimulated,
                    Slots = slots.Slots.Select(s => new WeatherSlot(s.LocalStart, s.RainProbabilityPercent, s.RainMm)).ToList(),
                };
                weatherInfo.Available = weather.Slots.Count > 0;
                weatherInfo.IsSimulated = slots.IsSimulated;
                weatherInfo.Provider = slots.Provider;
                weatherInfo.ForecastUntil = weather.Slots.Count > 0 ? weather.Slots.Max(s => s.LocalStart).AddHours(3) : null;
            }
            catch (WeatherUnavailableException)
            {
                weather = null;
            }
            catch (HttpRequestException)
            {
                weather = null;
            }
        }

        var activeCount = plan.Steps.Count(s => !s.IsDeleted);
        var request = new ScheduleRequest
        {
            Today = today,
            StartDate = start,
            NowHourVn = DateTime.UtcNow.AddHours(7).Hour,
            HarvestDate = plan.HarvestDate,
            Products = inputs,
            Preferences = prefs,
            ExistingSteps = existing,
            Weather = weather,
            MaxNewSteps = Math.Max(0, CarePlanValidator.MaxStepsPerPlan - activeCount),
            AddHarvestStep = !plan.Steps.Any(s => !s.IsDeleted && s.StepType == "HARVEST"),
        };

        return new ScheduleContext { Plan = plan, Request = request, Products = products, Weather = weatherInfo };
    }

    /// <summary>
    /// Chọn phiếu liều cho từng sản phẩm theo thiết kế §3.1, chỉ dùng phiếu đã duyệt (IsVerified):
    /// (sản phẩm + bệnh) → (sản phẩm + cây) → phiếu bao bì của sản phẩm.
    /// </summary>
    private async Task<Dictionary<int, ResolvedProfile>> ResolveProfilesAsync(
        List<Product> products,
        string? diseaseCode,
        int? planPlantId,
        CancellationToken ct)
    {
        Disease? disease = null;
        if (!string.IsNullOrWhiteSpace(diseaseCode))
        {
            disease = await _dbContext.Diseases.AsNoTracking()
                .FirstOrDefaultAsync(d => d.ClassCode == diseaseCode && !d.IsDeleted, ct);
        }
        var plantId = planPlantId ?? disease?.PlantId;
        var productIds = products.Select(p => p.Id).ToList();
        var rules = await _dbContext.ProductUsageRules.AsNoTracking()
            .Where(r => productIds.Contains(r.ProductId) && !r.IsDeleted && r.IsVerified)
            .ToListAsync(ct);

        var result = new Dictionary<int, ResolvedProfile>();
        foreach (var p in products)
        {
            var own = rules.Where(r => r.ProductId == p.Id).ToList();
            var rule = (disease != null ? own.FirstOrDefault(r => r.DiseaseId == disease.Id) : null)
                ?? (plantId.HasValue ? own.FirstOrDefault(r => r.DiseaseId == null && r.PlantId == plantId.Value) : null);
            if (rule != null && rule.Profile != null && !rule.Profile.IsEmpty)
            {
                var dose = UsageRuleResolver.FormatDoseText(rule.Profile) ?? TrimToNull(rule.DosageInstruction, 300);
                result[p.Id] = new ResolvedProfile(rule.Profile, rule.ActionGroup, TrimToNull(dose, 300));
                continue;
            }
            var pkg = p.UsageProfile != null && !p.UsageProfile.IsEmpty ? p.UsageProfile : null;
            var pkgDose = UsageRuleResolver.FormatDoseText(pkg) ?? TrimToNull(p.DosageInstruction, 300);
            result[p.Id] = new ResolvedProfile(pkg, rule?.ActionGroup, TrimToNull(pkgDose, 300));
        }
        return result;
    }

    private async Task<(CareSchedulePreference Prefs, List<CareScheduleBusyDate> Dates)> LoadPreferencesAsync(Guid userId, CancellationToken ct)
    {
        var today = CarePlanValidator.TodayVn();
        var prefs = await _dbContext.CareSchedulePreferences.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == userId, ct)
            ?? new CareSchedulePreference { UserId = userId, BusyWeekdays = 0, MaxSpraysPerDay = 1 };
        var dates = await _dbContext.CareScheduleBusyDates.AsNoTracking()
            .Where(d => d.UserId == userId && d.Date >= today)
            .OrderBy(d => d.Date)
            .ToListAsync(ct);
        return (prefs, dates);
    }

    private async Task<SchedulePreferencesInput> BuildPreferencesInputAsync(Guid userId, List<DateOnly>? extraBusyDates, CancellationToken ct)
    {
        var (prefs, dates) = await LoadPreferencesAsync(userId, ct);
        var busy = dates.Select(d => d.Date).Concat(extraBusyDates ?? new List<DateOnly>()).Distinct().ToList();
        return new SchedulePreferencesInput
        {
            BusyWeekdays = prefs.BusyWeekdays,
            BusyDates = busy,
            MaxSpraysPerDay = prefs.MaxSpraysPerDay,
            PreferredTimeOfDay = prefs.PreferredTimeOfDay,
        };
    }

    // =========================================================================
    // KIỂM TRA QUY TẮC LỊCH (R3, R4, R7, R8) — LAVI: CHẶN; NGƯỜI DÙNG: CẢNH BÁO
    // =========================================================================

    /// <summary>
    /// Kiểm tra các bước được chỉ định của <paramref name="plan"/> (đã áp thay đổi trong bộ nhớ) so với
    /// phiếu liều, ngày bận và bước phun ở các kế hoạch khác của user.
    /// </summary>
    private async Task<List<RuleViolation>> CheckScheduleRulesAsync(
        Guid userId,
        CarePlan plan,
        IReadOnlyCollection<Guid> targetStepIds,
        CancellationToken ct)
    {
        if (targetStepIds.Count == 0) return new List<RuleViolation>();

        var productIds = plan.Steps
            .Where(s => !s.IsDeleted && s.ProductId.HasValue)
            .Select(s => s.ProductId!.Value)
            .Distinct()
            .ToList();
        var products = productIds.Count == 0
            ? new List<Product>()
            : await _dbContext.Products.AsNoTracking().Where(p => productIds.Contains(p.Id)).ToListAsync(ct);
        var profiles = await ResolveProfilesAsync(products, plan.DiseaseCode, plan.PlantId, ct);
        var ruleProducts = products.ToDictionary(p => p.Id, p => ToRuleProduct(p, profiles[p.Id].Profile));

        var otherSteps = await _dbContext.CarePlanSteps
            .AsNoTracking()
            .Where(s => !s.IsDeleted && s.ScheduledDate != null && s.Status != "SKIPPED"
                && s.CarePlanId != plan.Id
                && !s.CarePlan.IsDeleted && s.CarePlan.UserId == userId && s.CarePlan.Status == "ACTIVE")
            .Select(s => new RuleCheckStep(s.Id, false, s.StepType, s.ScheduledDate, s.ProductId, s.Status))
            .ToListAsync(ct);
        var steps = plan.Steps
            .Where(s => !s.IsDeleted)
            .Select(s => new RuleCheckStep(s.Id, true, s.StepType, s.ScheduledDate, s.ProductId, s.Status))
            .Concat(otherSteps)
            .ToList();

        var prefs = await BuildPreferencesInputAsync(userId, null, ct);
        return ScheduleRuleChecker.Check(targetStepIds, steps, ruleProducts, prefs, CarePlanValidator.TodayVn());
    }

    /// <summary>Lavi đề xuất vi phạm quy tắc lịch → 422 để Lavi sửa lại (TASK-49 mục 2.5).</summary>
    private async Task EnsureAgentScheduleRulesAsync(Guid userId, CarePlan plan, IReadOnlyCollection<Guid> targetStepIds, CancellationToken ct)
    {
        var violations = await CheckScheduleRulesAsync(userId, plan, targetStepIds, ct);
        if (violations.Count == 0) return;

        var titles = plan.Steps.ToDictionary(s => s.Id, s => s.Title);
        var text = string.Join("; ", violations.Select(v =>
            $"\"{(titles.TryGetValue(v.StepId, out var t) ? t : v.StepId.ToString())}\": {DescribeViolation(v)}"));
        throw new CarePlanValidationException(
            $"Đề xuất vi phạm quy tắc lịch: {text}.",
            statusCode: 422,
            field: "scheduled_date",
            errorCode: "SCHEDULE_RULE_VIOLATION");
    }

    /// <summary>Cảnh báo cho mọi bước TODO có sản phẩm của các kế hoạch (người dùng tự sửa vẫn lưu được).</summary>
    private async Task FillScheduleWarningsAsync(Guid userId, List<CarePlan> plans, List<CarePlanResponse> responses, CancellationToken ct)
    {
        var activePlans = plans.Where(p => p.Status == "ACTIVE").ToList();
        if (activePlans.Count == 0) return;

        var productIds = activePlans.SelectMany(p => p.Steps)
            .Where(s => !s.IsDeleted && s.ProductId.HasValue)
            .Select(s => s.ProductId!.Value)
            .Distinct()
            .ToList();
        var allUserSteps = await _dbContext.CarePlanSteps
            .AsNoTracking()
            .Where(s => !s.IsDeleted && s.ScheduledDate != null && s.Status != "SKIPPED"
                && !s.CarePlan.IsDeleted && s.CarePlan.UserId == userId && s.CarePlan.Status == "ACTIVE")
            .Select(s => new { s.Id, s.CarePlanId, s.StepType, s.ScheduledDate, s.ProductId, s.Status })
            .ToListAsync(ct);
        var products = productIds.Count == 0
            ? new List<Product>()
            : await _dbContext.Products.AsNoTracking().Where(p => productIds.Contains(p.Id)).ToListAsync(ct);
        var prefs = await BuildPreferencesInputAsync(userId, null, ct);
        var today = CarePlanValidator.TodayVn();

        foreach (var plan in activePlans)
        {
            var targets = plan.Steps
                .Where(s => !s.IsDeleted && s.Status == "TODO" && s.ScheduledDate.HasValue && s.ScheduledDate.Value >= today
                    && (s.StepType == "SPRAY" || s.StepType == "FERTILIZE"))
                .Select(s => s.Id)
                .ToList();
            if (targets.Count == 0) continue;

            var planProducts = products.Where(p => plan.Steps.Any(s => s.ProductId == p.Id)).ToList();
            var profiles = await ResolveProfilesAsync(planProducts, plan.DiseaseCode, plan.PlantId, ct);
            var ruleProducts = planProducts.ToDictionary(p => p.Id, p => ToRuleProduct(p, profiles[p.Id].Profile));
            var steps = allUserSteps
                .Select(s => new RuleCheckStep(s.Id, s.CarePlanId == plan.Id, s.StepType, s.ScheduledDate, s.ProductId, s.Status))
                .ToList();

            var violations = ScheduleRuleChecker.Check(targets, steps, ruleProducts, prefs, today);
            var response = responses.FirstOrDefault(r => r.Id == plan.Id);
            if (response == null) continue;
            var titles = plan.Steps.ToDictionary(s => s.Id, s => s.Title);
            response.ScheduleWarnings = violations.Select(v => new CarePlanScheduleWarningDto
            {
                Code = v.Code,
                StepId = v.StepId,
                StepTitle = titles.TryGetValue(v.StepId, out var t) ? t : null,
                Detail = v.Detail,
                Message = $"\"{(titles.TryGetValue(v.StepId, out var t2) ? t2 : "Bước")}\" {DescribeViolation(v)}.",
            }).ToList();
        }
    }

    private static RuleProduct ToRuleProduct(Product p, UsageProfile? profile)
    {
        var iv = profile?.IntervalDays;
        var min = iv?.Min ?? iv?.Max;
        var isSupply = CarePlanValidator.IsSupply(p);
        var noLimit = isSupply && profile?.NoSeasonLimit == true;
        return new RuleProduct(
            p.Id,
            min.HasValue && min.Value >= 1 ? (int)Math.Ceiling(min.Value) : null,
            noLimit ? null : profile?.MaxApplicationsPerSeason);
    }

    private static string DescribeViolation(RuleViolation v)
    {
        switch (v.Code)
        {
            case ScheduleRuleChecker.IntervalTooShort:
            {
                var parts = (v.Detail ?? string.Empty).Split(':');
                return $"sớm hơn khoảng cách tối thiểu {parts[0]} ngày theo nhãn (gần lần ngày {parts.ElementAtOrDefault(1)})";
            }
            case ScheduleRuleChecker.OverMax:
                return $"vượt số lần tối đa {v.Detail} lần / vụ";
            case ScheduleRuleChecker.BusyDay:
                return $"rơi vào ngày bận {v.Detail}";
            case ScheduleRuleChecker.SprayConflict:
                return $"quá số lần phun trong ngày ({v.Detail})";
            default:
                return v.Code;
        }
    }

    // =========================================================================
    // CHUYỂN ĐỔI
    // =========================================================================

    private static CreateCarePlanStepRequest ToStepRequest(ProposedStep s) => new()
    {
        StepType = s.StepType,
        Title = s.Title.Length > 200 ? s.Title[..200] : s.Title,
        ScheduledDate = s.Date,
        TimeOfDay = s.TimeOfDay,
        ProductId = s.ProductId,
        DosageText = s.DosageText,
        Status = "TODO",
        Notes = TrimToNull(DescribeReasons(s.Reasons), 500),
    };

    /// <summary>Ghi chú tiếng Việt lưu cùng bước sau khi áp dụng (giao diện bản nháp dùng mã lý do).</summary>
    private static string? DescribeReasons(IEnumerable<string> reasons)
    {
        var texts = new List<string>();
        foreach (var r in reasons)
        {
            var code = r.Split(':')[0];
            var from = r.Contains(':') ? r[(r.IndexOf(':') + 1)..].Split('→')[0] : null;
            var fromVi = DateOnly.TryParse(from, out var d) ? CarePlanValidator.FormatDateVi(d) : from;
            switch (code)
            {
                case ScheduleCodes.MovedRain: texts.Add($"Dời từ {fromVi} vì dự báo mưa"); break;
                case ScheduleCodes.MovedBusy: texts.Add($"Dời từ {fromVi} vì ngày bận"); break;
                case ScheduleCodes.MovedConflict: texts.Add($"Dời từ {fromVi} vì trùng lịch phun khác"); break;
                case ScheduleCodes.LateInterval: texts.Add("Trễ hơn khoảng cách khuyến cáo"); break;
                case ScheduleCodes.NoRotation: texts.Add("Cùng nhóm tác động với lần trước (chưa luân phiên được)"); break;
                case ScheduleCodes.SameDaySpray: texts.Add("Cùng ngày với một lần phun thuốc"); break;
                case ScheduleCodes.SimulatedWeather: texts.Add("Thời tiết là dữ liệu mô phỏng, chưa xét mưa"); break;
            }
        }
        return texts.Count == 0 ? null : string.Join(". ", texts) + ".";
    }

    private static SchedulePreviewResponse MapPreview(ScheduleContext ctx, ScheduleResult result)
    {
        var steps = result.Steps.Select(s => new ScheduleStepDto
        {
            StepType = s.StepType,
            ScheduledDate = s.Date,
            TimeOfDay = s.TimeOfDay,
            ProductId = s.ProductId,
            ProductName = s.ProductName,
            DosageText = s.DosageText,
            Title = s.Title,
            Reasons = s.Reasons.ToList(),
            ForecastAvailable = s.ForecastAvailable,
        }).ToList();

        return new SchedulePreviewResponse
        {
            PlanId = ctx.Plan.Id,
            StartDate = ctx.Request.StartDate < ctx.Request.Today ? ctx.Request.Today : ctx.Request.StartDate,
            HarvestDate = ctx.Plan.HarvestDate,
            Steps = steps,
            Warnings = result.Warnings.Select(w => new ScheduleWarningDto
            {
                Code = w.Code,
                ProductId = w.ProductId,
                ProductName = w.ProductId.HasValue && ctx.Products.TryGetValue(w.ProductId.Value, out var p) ? p.Name : null,
                Detail = w.Detail,
            }).ToList(),
            LastSafeSprayDate = result.LastSafeSprayDate,
            Weather = ctx.Weather,
            Fingerprint = ComputeFingerprint(steps),
            RowVersion = ctx.Plan.RowVersion,
        };
    }

    private static string ComputeFingerprint(List<ScheduleStepDto> steps)
    {
        var canonical = JsonSerializer.Serialize(steps.Select(s => new object?[]
        {
            s.StepType, s.ScheduledDate.ToString("yyyy-MM-dd"), s.TimeOfDay, s.ProductId, s.Title, s.DosageText,
        }));
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(canonical));
        return Convert.ToHexString(hash)[..32].ToLowerInvariant();
    }

    /// <summary>
    /// Thời tiết buổi sáng / buổi chiều từng ngày cho lịch tuần (chỉ đọc, dùng lại cache 1 giờ của WeatherService).
    /// Kế hoạch không thuộc người dùng thì null (controller trả 404).
    /// </summary>
    public async Task<PlanWeatherSlotsResponse?> GetPlanWeatherAsync(Guid userId, Guid planId, CancellationToken ct)
    {
        var plan = await _dbContext.CarePlans
            .AsNoTracking()
            .Where(p => !p.IsDeleted && p.Id == planId && p.UserId == userId)
            .Select(p => new { p.Id, p.Location })
            .FirstOrDefaultAsync(ct);
        if (plan == null) return null;

        var result = new PlanWeatherSlotsResponse
        {
            PlanId = plan.Id,
            Location = plan.Location,
            MissingLocation = string.IsNullOrWhiteSpace(plan.Location),
        };
        if (result.MissingLocation) return result;

        var w = await GetLocationWeatherAsync(plan.Location!, ct);
        result.IsSimulated = w.IsSimulated;
        result.Provider = w.Provider;
        result.Available = w.Available;
        result.ForecastUntil = w.ForecastUntil;
        result.Days = w.Days;
        return result;
    }

    /// <summary>Dự báo theo buổi của một địa điểm (dùng lại cache 1 giờ). Không lấy được thì Available = false.</summary>
    private async Task<LocationWeatherDto> GetLocationWeatherAsync(string location, CancellationToken ct)
    {
        var result = new LocationWeatherDto { Location = location.Trim() };
        try
        {
            var slots = await _weatherService.GetForecastSlotsAsync(location, ct);
            var mapped = slots.Slots.Select(s => new WeatherSlot(s.LocalStart, s.RainProbabilityPercent, s.RainMm)).ToList();
            result.IsSimulated = slots.IsSimulated;
            result.Provider = slots.Provider;
            result.Available = mapped.Count > 0;
            result.ForecastUntil = mapped.Count > 0 ? mapped.Max(s => s.LocalStart).AddHours(3) : null;
            result.Days = PartOfDayWeather.Summarize(mapped);
        }
        catch (WeatherUnavailableException)
        {
            result.Available = false;
        }
        catch (HttpRequestException)
        {
            result.Available = false;
        }
        return result;
    }
}
