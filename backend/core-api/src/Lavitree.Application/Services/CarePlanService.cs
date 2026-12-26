using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Services;

/// <summary>
/// TASK-38 & TASK-39: Toàn bộ thao tác đọc/ghi Kế hoạch chăm vườn đi qua service này
/// để dùng chung CarePlanValidator và ghi CarePlanRevisions cho mọi thay đổi.
/// </summary>
public partial class CarePlanService : ICarePlanService
{
    private readonly ICarePlanRepository _plans;
    private readonly ICarePlanRevisionRepository _revisions;
    private readonly ICarePlanProposalRepository _proposals;
    private readonly ICareScheduleRepository _schedules;
    private readonly IProductRepository _products;
    private readonly IDiseaseRepository _diseases;
    private readonly IPlantRepository _plants;
    private readonly IDiagnosisRepository _diagnoses;
    private readonly IUnitOfWork _unitOfWork;
    private readonly CarePlanValidator _validator;
    private readonly IWeatherService _weatherService;

    public CarePlanService(
        ICarePlanRepository plans,
        ICarePlanRevisionRepository revisions,
        ICarePlanProposalRepository proposals,
        ICareScheduleRepository schedules,
        IProductRepository products,
        IDiseaseRepository diseases,
        IPlantRepository plants,
        IDiagnosisRepository diagnoses,
        IUnitOfWork unitOfWork,
        CarePlanValidator validator,
        IWeatherService weatherService)
    {
        _plans = plans;
        _revisions = revisions;
        _proposals = proposals;
        _schedules = schedules;
        _products = products;
        _diseases = diseases;
        _plants = plants;
        _diagnoses = diagnoses;
        _unitOfWork = unitOfWork;
        _validator = validator;
        _weatherService = weatherService;
    }

    public Task<List<PlantOptionDto>> ListPlantsAsync(CancellationToken ct) => _plants.GetOptionsAsync(ct);

    public async Task<List<CarePlanResponse>> ListForUserAsync(
        Guid userId,
        string? statusFilter,
        CancellationToken ct)
    {
        string? status = null;
        if (!string.IsNullOrWhiteSpace(statusFilter)
            && !statusFilter.Equals("ALL", StringComparison.OrdinalIgnoreCase))
        {
            status = CarePlanValidator.NormalizePlanStatus(statusFilter);
        }

        var plans = await _plans.GetDetailsByUserAsync(userId, status, ct);

        return await MapManyAsync(plans, ct);
    }

    public async Task<CarePlanResponse?> GetByIdForUserAsync(
        Guid userId,
        Guid planId,
        CancellationToken ct)
    {
        var plan = await _plans.GetDetailAsync(userId, planId, ct);

        if (plan == null) return null;
        var mapped = await MapManyAsync(new List<CarePlan> { plan }, ct);
        return mapped[0];
    }

    public async Task<CarePlanResponse> CreateAsync(
        Guid userId,
        CreateCarePlanRequest req,
        CancellationToken ct)
    {
        var title = (req.Title ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(title) || title.Length > 120)
        {
            throw new CarePlanValidationException(
                "Tên kế hoạch không được để trống và tối đa 120 ký tự.",
                statusCode: 422,
                field: "title");
        }

        await _validator.ValidatePlanLimitAsync(userId, ct);

        var diseaseCode = string.IsNullOrWhiteSpace(req.DiseaseCode) ? null : req.DiseaseCode.Trim();
        var plantId = req.PlantId;

        // Tự suy PlantId từ Disease nếu người dùng chọn bệnh mà chưa chọn riêng loài cây
        if (!plantId.HasValue && diseaseCode != null)
        {
            var matchedDisease = await _diseases.GetActiveAsync(diseaseCode, ct);
            if (matchedDisease != null)
            {
                plantId = matchedDisease.PlantId;
            }
        }

        await _validator.ValidatePlantAndDiseaseAsync(plantId, diseaseCode, ct);

        var incomingSteps = req.Steps ?? new List<CreateCarePlanStepRequest>();
        CarePlanValidator.ValidateStepLimit(0, incomingSteps.Count);

        var plan = new CarePlan
        {
            UserId = userId,
            Title = title,
            PlantId = plantId,
            DiseaseCode = diseaseCode,
            Location = TrimToNull(req.Location, 120),
            HarvestDate = req.HarvestDate,
            Status = "ACTIVE",
            Notes = TrimToNull(req.Notes, 1000),
            LastConversationId = TrimToNull(req.LastConversationId, 100),
        };

        var orderCounter = 1;
        foreach (var stepReq in incomingSteps)
        {
            var step = await BuildValidatedStepAsync(plan, stepReq, orderCounter++, ct);
            plan.Steps.Add(step);
        }

        _plans.Add(plan);
        _revisions.Add(new CarePlanRevision
        {
            CarePlanId = plan.Id,
            UserId = userId,
            ActorType = "USER",
            ActorUserId = userId,
            Action = "CREATE_PLAN",
            BeforeJson = null,
            AfterJson = SerializePlanSnapshot(plan),
            Summary = $"Tạo kế hoạch \"{plan.Title}\""
        });
        await _unitOfWork.SaveChangesAsync(ct);

        return (await GetByIdForUserAsync(userId, plan.Id, ct))!;
    }

    public async Task<CarePlanResponse?> UpdateAsync(
        Guid userId,
        Guid planId,
        UpdateCarePlanRequest req,
        CancellationToken ct)
    {
        var plan = await _plans.FindWithStepsAsync(userId, planId, ct);

        if (plan == null) return null;

        // Xác thực concurrency token (xmin) từ client để phát hiện 2 tab cùng sửa -> 409 Conflict
        ApplyClientRowVersion(plan, req.RowVersion);
        var beforeJson = SerializePlanSnapshot(plan);

        if (req.Title != null)
        {
            var title = req.Title.Trim();
            if (string.IsNullOrWhiteSpace(title) || title.Length > 120)
            {
                throw new CarePlanValidationException(
                    "Tên kế hoạch không được để trống và tối đa 120 ký tự.",
                    statusCode: 422,
                    field: "title");
            }
            plan.Title = title;
        }

        if (req.ClearPlantId) plan.PlantId = null;
        else if (req.PlantId.HasValue) plan.PlantId = req.PlantId.Value;

        if (req.ClearDiseaseCode) plan.DiseaseCode = null;
        else if (req.DiseaseCode != null) plan.DiseaseCode = TrimToNull(req.DiseaseCode, 100);

        if (req.ClearLocation) plan.Location = null;
        else if (req.Location != null) plan.Location = TrimToNull(req.Location, 120);

        if (req.Notes != null) plan.Notes = TrimToNull(req.Notes, 1000);
        if (req.LastConversationId != null) plan.LastConversationId = TrimToNull(req.LastConversationId, 100);

        if (req.Status != null)
        {
            plan.Status = CarePlanValidator.NormalizePlanStatus(req.Status);
        }

        await _validator.ValidatePlantAndDiseaseAsync(plan.PlantId, plan.DiseaseCode, ct);

        DateOnly? nextHarvestDate = plan.HarvestDate;
        var harvestChanged = false;
        if (req.ClearHarvestDate)
        {
            nextHarvestDate = null;
            harvestChanged = true;
        }
        else if (req.HarvestDate.HasValue)
        {
            nextHarvestDate = req.HarvestDate.Value;
            harvestChanged = true;
        }

        if (harvestChanged)
        {
            await _validator.ValidateHarvestDateChangeAsync(plan, nextHarvestDate, ct);
            plan.HarvestDate = nextHarvestDate;
        }

        plan.UpdatedAt = DateTime.UtcNow;
        _revisions.Add(new CarePlanRevision
        {
            CarePlanId = plan.Id,
            UserId = userId,
            ActorType = "USER",
            ActorUserId = userId,
            Action = "UPDATE_PLAN",
            BeforeJson = beforeJson,
            AfterJson = SerializePlanSnapshot(plan),
            Summary = $"Cập nhật kế hoạch \"{plan.Title}\""
        });
        await _unitOfWork.SaveChangesAsync(ct);

        return (await GetByIdForUserAsync(userId, plan.Id, ct))!;
    }

    public async Task<bool> SoftDeleteAsync(Guid userId, Guid planId, CancellationToken ct)
    {
        var plan = await _plans.FindAsync(userId, planId, ct);

        if (plan == null) return false;

        var beforeJson = SerializePlanSnapshot(plan);
        plan.IsDeleted = true;
        plan.UpdatedAt = DateTime.UtcNow;
        _revisions.Add(new CarePlanRevision
        {
            CarePlanId = plan.Id,
            UserId = userId,
            ActorType = "USER",
            ActorUserId = userId,
            Action = "DELETE_PLAN",
            BeforeJson = beforeJson,
            AfterJson = SerializePlanSnapshot(plan),
            Summary = $"Xóa kế hoạch \"{plan.Title}\""
        });
        await _unitOfWork.SaveChangesAsync(ct);
        return true;
    }

    public async Task<CarePlanResponse?> AddStepAsync(
        Guid userId,
        Guid planId,
        CreateCarePlanStepRequest req,
        CancellationToken ct)
    {
        var plan = await _plans.FindWithStepsAsync(userId, planId, ct);

        if (plan == null) return null;
        ApplyClientRowVersion(plan, req.RowVersion);

        var activeSteps = plan.Steps.Where(s => !s.IsDeleted).ToList();
        CarePlanValidator.ValidateStepLimit(activeSteps.Count, 1);

        var nextOrder = activeSteps.Count > 0 ? activeSteps.Max(s => s.StepOrder) + 1 : 1;
        var step = await BuildValidatedStepAsync(plan, req, nextOrder, ct);

        _plans.AddStep(step);
        plan.UpdatedAt = DateTime.UtcNow;
        _revisions.Add(new CarePlanRevision
        {
            CarePlanId = plan.Id,
            StepId = step.Id,
            UserId = userId,
            ActorType = "USER",
            ActorUserId = userId,
            Action = "ADD_STEP",
            BeforeJson = null,
            AfterJson = SerializeStepSnapshot(step),
            Summary = $"Thêm bước \"{step.Title}\""
        });
        await _unitOfWork.SaveChangesAsync(ct);

        return (await GetByIdForUserAsync(userId, plan.Id, ct))!;
    }

    public async Task<CarePlanResponse?> UpdateStepAsync(
        Guid userId,
        Guid planId,
        Guid stepId,
        UpdateCarePlanStepRequest req,
        CancellationToken ct)
    {
        var plan = await _plans.FindWithStepsAsync(userId, planId, ct);

        if (plan == null) return null;

        var step = plan.Steps.FirstOrDefault(s => !s.IsDeleted && s.Id == stepId);
        if (step == null) return null;
        ApplyClientRowVersion(plan, req.RowVersion);
        var beforeStepJson = SerializeStepSnapshot(step);
        var previousDate = step.ScheduledDate;
        var previousStatus = step.Status;
        var previousTitle = step.Title;

        var nextTitle = req.Title != null ? req.Title.Trim() : step.Title;
        if (string.IsNullOrWhiteSpace(nextTitle) || nextTitle.Length > 200)
        {
            throw new CarePlanValidationException(
                "Tên bước thực hiện không được để trống và tối đa 200 ký tự.",
                statusCode: 422,
                field: "title");
        }

        var nextType = req.StepType != null
            ? CarePlanValidator.NormalizeStepType(req.StepType)
            : step.StepType;

        var nextStatus = req.Status != null
            ? CarePlanValidator.NormalizeStepStatus(req.Status)
            : step.Status;

        var nextDate = req.ClearScheduledDate
            ? null
            : (req.ScheduledDate ?? step.ScheduledDate);

        var previousProductId = step.ProductId;
        var nextProductId = req.ClearProductId
            ? null
            : (req.ProductId ?? step.ProductId);

        if (!IsProductStepType(nextType) && req.StepType != null && !req.ProductId.HasValue)
        {
            nextProductId = null;
        }

        await _validator.ValidateStepWriteAsync(
            nextType,
            nextStatus,
            plan.HarvestDate,
            nextDate,
            nextProductId,
            ct,
            nextTitle);

        step.Title = nextTitle;
        step.StepType = nextType;
        step.ScheduledDate = nextDate;
        step.ProductId = nextProductId;
        if (req.StepOrder.HasValue) step.StepOrder = Math.Max(1, req.StepOrder.Value);
        if (req.ClearTimeOfDay) step.TimeOfDay = null;
        else if (req.TimeOfDay != null) step.TimeOfDay = CarePlanValidator.NormalizeTimeOfDay(req.TimeOfDay);
        if (req.DosageText != null) step.DosageText = TrimToNull(req.DosageText, 300);
        // Đổi sang thuốc khác mà không gửi liều: liều đang ghi là của thuốc cũ, để trống còn hơn sai liều
        else if (nextProductId != previousProductId) step.DosageText = null;
        if (req.Notes != null) step.Notes = TrimToNull(req.Notes, 500);
        if (step.ScheduledDate != previousDate)
        {
            step.Title = StepDateText.Shift(step.Title, previousDate, step.ScheduledDate)!;
            step.Notes = StepDateText.Shift(step.Notes, previousDate, step.ScheduledDate);
        }

        if (!string.Equals(step.Status, nextStatus, StringComparison.OrdinalIgnoreCase))
        {
            step.Status = nextStatus;
            step.DoneAt = nextStatus == "DONE" ? DateTime.UtcNow : null;
        }

        plan.UpdatedAt = DateTime.UtcNow;
        _revisions.Add(new CarePlanRevision
        {
            CarePlanId = plan.Id,
            StepId = step.Id,
            UserId = userId,
            ActorType = "USER",
            ActorUserId = userId,
            Action = "UPDATE_STEP",
            BeforeJson = beforeStepJson,
            AfterJson = SerializeStepSnapshot(step),
            Summary = DescribeStepUpdate(step, previousDate, previousStatus, previousTitle)
        });
        await _unitOfWork.SaveChangesAsync(ct);

        return (await GetByIdForUserAsync(userId, plan.Id, ct))!;
    }

    public async Task<CarePlanResponse?> DeleteStepAsync(
        Guid userId,
        Guid planId,
        Guid stepId,
        CancellationToken ct)
    {
        var plan = await _plans.FindWithStepsAsync(userId, planId, ct);

        if (plan == null) return null;

        var step = plan.Steps.FirstOrDefault(s => !s.IsDeleted && s.Id == stepId);
        if (step == null) return null;

        var beforeStepJson = SerializeStepSnapshot(step);
        step.IsDeleted = true;
        step.UpdatedAt = DateTime.UtcNow;
        plan.UpdatedAt = DateTime.UtcNow;
        _revisions.Add(new CarePlanRevision
        {
            CarePlanId = plan.Id,
            StepId = step.Id,
            UserId = userId,
            ActorType = "USER",
            ActorUserId = userId,
            Action = "DELETE_STEP",
            BeforeJson = beforeStepJson,
            AfterJson = SerializeStepSnapshot(step),
            Summary = $"Xóa bước \"{step.Title}\""
        });
        await _unitOfWork.SaveChangesAsync(ct);

        return (await GetByIdForUserAsync(userId, plan.Id, ct))!;
    }

    /// <summary>
    /// Gắn phiên bản (xmin) client đã đọc làm giá trị gốc: nếu kế hoạch đã đổi ở tab khác,
    /// SaveChangesAsync ném ConcurrencyConflictException -> Controller trả 409.
    /// Mọi thao tác ghi bước đều cập nhật plan.UpdatedAt nên dòng kế hoạch luôn được kiểm tra xmin.
    /// </summary>
    private void ApplyClientRowVersion(CarePlan plan, uint? rowVersion)
    {
        if (rowVersion.HasValue)
        {
            _plans.SetExpectedVersion(plan, rowVersion.Value);
        }
    }

    private async Task<CarePlanStep> BuildValidatedStepAsync(
        CarePlan plan,
        CreateCarePlanStepRequest req,
        int defaultOrder,
        CancellationToken ct)
    {
        var title = (req.Title ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(title) || title.Length > 200)
        {
            throw new CarePlanValidationException(
                "Tên bước thực hiện không được để trống và tối đa 200 ký tự.",
                statusCode: 422,
                field: "title");
        }

        var stepType = CarePlanValidator.NormalizeStepType(req.StepType);
        var stepStatus = CarePlanValidator.NormalizeStepStatus(req.Status);

        await _validator.ValidateStepWriteAsync(
            stepType,
            stepStatus,
            plan.HarvestDate,
            req.ScheduledDate,
            req.ProductId,
            ct,
            title);

        return new CarePlanStep
        {
            CarePlanId = plan.Id,
            StepOrder = req.StepOrder.HasValue ? Math.Max(1, req.StepOrder.Value) : defaultOrder,
            StepType = stepType,
            Title = title,
            ScheduledDate = req.ScheduledDate,
            ProductId = req.ProductId,
            DosageText = TrimToNull(req.DosageText, 300),
            TimeOfDay = CarePlanValidator.NormalizeTimeOfDay(req.TimeOfDay),
            Status = stepStatus,
            DoneAt = stepStatus == "DONE" ? DateTime.UtcNow : null,
            Notes = TrimToNull(req.Notes, 500)
        };
    }

    private async Task<List<CarePlanResponse>> MapManyAsync(List<CarePlan> plans, CancellationToken ct)
    {
        if (plans.Count == 0) return new List<CarePlanResponse>();

        var diseaseCodes = plans
            .Where(p => !string.IsNullOrWhiteSpace(p.DiseaseCode))
            .Select(p => p.DiseaseCode!)
            .Distinct()
            .ToList();

        var diseaseMap = diseaseCodes.Count > 0
            ? await _diseases.GetNamesByClassCodesAsync(diseaseCodes, ct)
            : new Dictionary<string, string>();

        var productIds = plans
            .SelectMany(p => p.Steps)
            .Where(s => !s.IsDeleted && s.ProductId.HasValue)
            .Select(s => s.ProductId!.Value)
            .Distinct()
            .ToList();

        var productsById = productIds.Count > 0
            ? (await _products.GetByIdsIncludingDeletedAsync(productIds, ct)).ToDictionary(p => p.Id)
            : new Dictionary<int, Product>();

        var todayVn = CarePlanValidator.TodayVn();
        var results = new List<CarePlanResponse>(plans.Count);

        foreach (var plan in plans)
        {
            var (daysToHarvest, maxPhiDays, lastSafeSprayDate, missingFields, phiWarnings) =
                CarePlanValidator.ComputeDerivedMetrics(plan, productsById, todayVn);

            var activeSteps = plan.Steps
                .Where(s => !s.IsDeleted)
                .OrderBy(s => s.StepOrder)
                .ThenBy(s => s.CreatedAt)
                .Select(s =>
                {
                    Product? prod = null;
                    if (s.ProductId.HasValue)
                    {
                        productsById.TryGetValue(s.ProductId.Value, out prod);
                    }
                    return new CarePlanStepResponse
                    {
                        Id = s.Id,
                        StepOrder = s.StepOrder,
                        StepType = s.StepType,
                        Title = s.Title,
                        ScheduledDate = s.ScheduledDate,
                        ProductId = s.ProductId,
                        ProductName = prod?.Name,
                        ProductPhiDays = prod?.PhiDays,
                        ProductIsAllowed = prod != null ? !CarePlanValidator.IsProductDisallowedOrBanned(prod) : null,
                        DosageText = s.DosageText,
                        TimeOfDay = s.TimeOfDay,
                        Status = s.Status,
                        DoneAt = s.DoneAt,
                        Notes = s.Notes
                    };
                })
                .ToList();

            results.Add(new CarePlanResponse
            {
                Id = plan.Id,
                Title = plan.Title,
                PlantId = plan.PlantId,
                PlantName = plan.Plant?.Name,
                DiseaseCode = plan.DiseaseCode,
                DiseaseNameVi = plan.DiseaseCode != null && diseaseMap.TryGetValue(plan.DiseaseCode, out var vi) ? vi : null,
                Location = plan.Location,
                HarvestDate = plan.HarvestDate,
                Status = plan.Status,
                Notes = plan.Notes,
                LastConversationId = plan.LastConversationId,
                RowVersion = plan.RowVersion,
                DaysToHarvest = daysToHarvest,
                MaxPhiDays = maxPhiDays,
                LastSafeSprayDate = lastSafeSprayDate,
                MissingFields = missingFields,
                PhiWarnings = phiWarnings,
                Steps = activeSteps,
                CreatedAt = plan.CreatedAt,
                UpdatedAt = plan.UpdatedAt ?? plan.CreatedAt
            });
        }

        // TASK-49: cảnh báo quy tắc lịch (mọi kế hoạch trong danh sách thuộc cùng một user)
        await FillScheduleWarningsAsync(plans[0].UserId, plans, results, ct);
        return results;
    }

    /// <summary>Bước được gắn sản phẩm: phun thuốc (SPRAY) hoặc bón vật tư (FERTILIZE, TASK-49).</summary>
    private static bool IsProductStepType(string stepType) =>
        string.Equals(stepType, "SPRAY", StringComparison.OrdinalIgnoreCase)
        || string.Equals(stepType, "FERTILIZE", StringComparison.OrdinalIgnoreCase);

    private static string? TrimToNull(string? value, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        return trimmed.Length <= maxLength ? trimmed : trimmed[..maxLength];
    }
}
