using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Services;

/// <summary>
/// TASK-38 (và tái sử dụng cho TASK-39): Service kiểm tra quy tắc an toàn dùng chung cho Kế hoạch chăm vườn.
/// Toàn bộ logic kiểm tra PHI, thuốc cấm / IsAllowed, giới hạn số lượng, và phép tính ngày theo giờ Việt Nam (UTC+7)
/// tập trung duy nhất tại đây (không viết rải rác trong Controller).
/// </summary>
public class CarePlanValidator
{
    public const int MaxPlansPerUser = 30;
    public const int MaxStepsPerPlan = 40;

    public static readonly HashSet<string> ValidPlanStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "ACTIVE", "DONE", "ARCHIVED"
    };

    public static readonly HashSet<string> ValidStepTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "SPRAY", "FERTILIZE", "CULTURAL", "RECHECK", "HARVEST", "NOTE"
    };

    /// <summary>TASK-49: buổi làm của bước.</summary>
    public static readonly HashSet<string> ValidTimeOfDay = new(StringComparer.Ordinal)
    {
        "SANG_SOM", "CHIEU_MAT"
    };

    public static readonly HashSet<string> ValidStepStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "TODO", "DONE", "SKIPPED"
    };

    private readonly ICarePlanRepository _plans;
    private readonly IProductRepository _products;
    private readonly IDiseaseRepository _diseases;
    private readonly IPlantRepository _plants;

    public CarePlanValidator(
        ICarePlanRepository plans,
        IProductRepository products,
        IDiseaseRepository diseases,
        IPlantRepository plants)
    {
        _plans = plans;
        _products = products;
        _diseases = diseases;
        _plants = plants;
    }

    /// <summary>Ngày hôm nay theo múi giờ Việt Nam (UTC+7).</summary>
    public static DateOnly TodayVn(DateTime? utcNow = null) =>
        DateOnly.FromDateTime((utcNow ?? DateTime.UtcNow).AddHours(7));

    public static int? ComputeDaysToHarvest(DateOnly? harvestDate, DateOnly todayVn) =>
        harvestDate.HasValue ? harvestDate.Value.DayNumber - todayVn.DayNumber : null;

    public static string NormalizePlanStatus(string? status)
    {
        var normalized = (status ?? "ACTIVE").Trim().ToUpperInvariant();
        if (!ValidPlanStatuses.Contains(normalized))
        {
            throw new CarePlanValidationException(
                "Trạng thái kế hoạch phải là ACTIVE, DONE hoặc ARCHIVED.",
                statusCode: 422,
                field: "status");
        }
        return normalized;
    }

    public static string NormalizeStepType(string? stepType)
    {
        var normalized = (stepType ?? "CULTURAL").Trim().ToUpperInvariant();
        if (!ValidStepTypes.Contains(normalized))
        {
            throw new CarePlanValidationException(
                "Loại bước phải là SPRAY, FERTILIZE, CULTURAL, RECHECK, HARVEST hoặc NOTE.",
                statusCode: 422,
                field: "step_type");
        }
        return normalized;
    }

    public static string NormalizeStepStatus(string? status)
    {
        var normalized = (status ?? "TODO").Trim().ToUpperInvariant();
        if (!ValidStepStatuses.Contains(normalized))
        {
            throw new CarePlanValidationException(
                "Trạng thái bước phải là TODO, DONE hoặc SKIPPED.",
                statusCode: 422,
                field: "status");
        }
        return normalized;
    }

    /// <summary>TASK-49: chuẩn hóa buổi làm. Rỗng → null; giá trị lạ → 422.</summary>
    public static string? NormalizeTimeOfDay(string? timeOfDay)
    {
        if (string.IsNullOrWhiteSpace(timeOfDay)) return null;
        var normalized = timeOfDay.Trim().ToUpperInvariant();
        if (!ValidTimeOfDay.Contains(normalized))
        {
            throw new CarePlanValidationException(
                "Buổi làm phải là SANG_SOM hoặc CHIEU_MAT.",
                statusCode: 422,
                field: "time_of_day");
        }
        return normalized;
    }

    public static bool IsSupply(Product product) =>
        string.Equals(product.MedicineType?.Trim(), "Vật tư canh tác", StringComparison.OrdinalIgnoreCase);

    public static bool IsProductDisallowedOrBanned(Product product) =>
        !product.IsAllowed
        || BannedSubstanceRegistry.IsBanned(product.Name)
        || BannedSubstanceRegistry.IsBanned(product.ActiveIngredient);

    /// <summary>
    /// Thuốc BVTV (Hóa học / Sinh học...) bắt buộc có PHI. Chỉ "Vật tư canh tác" được phép để PhiDays = null.
    /// Thiếu PHI KHÔNG được hiểu là 0 ngày (sẽ cho phun sát ngày thu hoạch).
    /// </summary>
    public static bool IsPhiUnknown(Product product) =>
        !product.PhiDays.HasValue
        && !string.Equals(product.MedicineType?.Trim(), "Vật tư canh tác", StringComparison.OrdinalIgnoreCase);

    public async Task ValidatePlanLimitAsync(Guid userId, CancellationToken ct)
    {
        var count = await _plans.CountByUserAsync(userId, ct);
        if (count >= MaxPlansPerUser)
        {
            throw new CarePlanValidationException(
                $"Bạn đã đạt giới hạn tối đa {MaxPlansPerUser} kế hoạch chăm vườn. Vui lòng xóa bớt kế hoạch cũ trước khi tạo mới.",
                statusCode: 422,
                field: "plans");
        }
    }

    public static void ValidateStepLimit(int existingCount, int addingCount)
    {
        if (existingCount + addingCount > MaxStepsPerPlan)
        {
            throw new CarePlanValidationException(
                $"Mỗi kế hoạch chăm vườn chỉ được có tối đa {MaxStepsPerPlan} bước.",
                statusCode: 422,
                field: "steps");
        }
    }

    public async Task ValidatePlantAndDiseaseAsync(int? plantId, string? diseaseCode, CancellationToken ct)
    {
        if (plantId.HasValue)
        {
            var exists = await _plants.ExistsAsync(plantId.Value, ct);
            if (!exists)
            {
                throw new CarePlanValidationException(
                    "Loài cây trồng không tồn tại trong hệ thống.",
                    statusCode: 422,
                    field: "plant_id");
            }
        }

        if (!string.IsNullOrWhiteSpace(diseaseCode))
        {
            if (await _diseases.GetActiveAsync(diseaseCode.Trim(), ct) == null)
            {
                throw new CarePlanValidationException(
                    "Mã bệnh không tồn tại trong danh mục bệnh học.",
                    statusCode: 422,
                    field: "disease_code");
            }
        }
    }

    /// <summary>
    /// Chặn thao tác do Lavi soạn có ngày đã qua (model từng đặt nhầm sang năm trước).
    /// Bước DONE / SKIPPED được phép có ngày cũ vì là việc đã làm.
    /// </summary>
    public static void ValidateAgentDatesNotPast(
        IEnumerable<CarePlanOperationDto> operations,
        CarePlan? plan,
        DateOnly todayVn)
    {
        foreach (var op in operations)
        {
            if (op.HarvestDate < todayVn)
            {
                throw PastDate("Ngày thu hoạch", op.HarvestDate.Value, todayVn, "harvest_date");
            }

            var status = op.Status ?? plan?.Steps.FirstOrDefault(s => s.Id == op.StepId)?.Status;
            if (op.ScheduledDate < todayVn && !IsFinished(status))
            {
                throw PastDate("Ngày thực hiện bước", op.ScheduledDate.Value, todayVn, "scheduled_date");
            }

            foreach (var step in op.Steps ?? new List<CreateCarePlanStepRequest>())
            {
                if (step.ScheduledDate < todayVn && !IsFinished(step.Status))
                {
                    throw PastDate($"Ngày của bước \"{step.Title}\"", step.ScheduledDate.Value, todayVn, "scheduled_date");
                }
            }
        }

        static bool IsFinished(string? status) =>
            string.Equals(status?.Trim(), "DONE", StringComparison.OrdinalIgnoreCase)
            || string.Equals(status?.Trim(), "SKIPPED", StringComparison.OrdinalIgnoreCase);

        static CarePlanValidationException PastDate(string label, DateOnly date, DateOnly today, string field) =>
            new($"{label} {FormatDateVi(date)} đã qua. Hôm nay là {FormatDateVi(today)}; hãy chọn từ hôm nay trở đi.",
                statusCode: 422,
                field: field,
                errorCode: "DATE_IN_PAST");
    }

    /// <summary>
    /// Kiểm tra an toàn thuốc cấm / IsAllowed và thời gian cách ly PHI cho bước phun (SPRAY).
    /// </summary>
    public async Task ValidateStepWriteAsync(
        string stepType,
        string stepStatus,
        DateOnly? harvestDate,
        DateOnly? scheduledDate,
        int? productId,
        CancellationToken ct,
        string? title = null)
    {
        var isSpray = string.Equals(stepType, "SPRAY", StringComparison.OrdinalIgnoreCase);
        var isFertilize = string.Equals(stepType, "FERTILIZE", StringComparison.OrdinalIgnoreCase);
        if (productId.HasValue && !isSpray && !isFertilize)
        {
            throw new CarePlanValidationException(
                "Chỉ bước phun thuốc (SPRAY) hoặc bón phân (FERTILIZE) mới được gắn sản phẩm.",
                statusCode: 422,
                field: "product_id");
        }

        if (!productId.HasValue)
        {
            await ValidateSprayWithoutProductAsync(isSpray, stepStatus, harvestDate, scheduledDate, title, ct);
            return;
        }

        if (isFertilize)
        {
            // TASK-49: bước bón chỉ gắn vật tư canh tác (không có PHI); thuốc BVTV phải dùng bước SPRAY
            var supply = await _products.GetActiveAsync(productId.Value, ct);
            if (supply == null)
            {
                throw new CarePlanValidationException(
                    "Sản phẩm không tồn tại trong kho.",
                    statusCode: 422,
                    field: "product_id");
            }
            if (!IsSupply(supply))
            {
                throw new CarePlanValidationException(
                    $"'{supply.Name}' là thuốc BVTV, phải dùng bước phun thuốc (SPRAY) để kiểm tra thời gian cách ly.",
                    statusCode: 422,
                    field: "step_type");
            }
            if (IsProductDisallowedOrBanned(supply))
            {
                throw new CarePlanValidationException(
                    $"'{supply.Name}' hiện không được phép sử dụng.",
                    statusCode: 422,
                    field: "product_id");
            }
            return;
        }

        var product = await _products.GetActiveAsync(productId.Value, ct);

        if (product == null)
        {
            throw new CarePlanValidationException(
                "Sản phẩm thuốc BVTV không tồn tại trong kho.",
                statusCode: 422,
                field: "product_id");
        }

        if (!product.IsAllowed)
        {
            throw new CarePlanValidationException(
                $"Thuốc '{product.Name}' hiện không được phép lưu hành, không thể thêm vào kế hoạch phun.",
                statusCode: 422,
                field: "product_id");
        }

        var bannedHits = BannedSubstanceRegistry.FindBanned(product.Name);
        bannedHits.AddRange(BannedSubstanceRegistry.FindBanned(product.ActiveIngredient));
        var distinctBanned = bannedHits.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (distinctBanned.Count > 0)
        {
            throw new CarePlanValidationException(
                $"Thuốc '{product.Name}' chứa hoạt chất cấm ({string.Join(", ", distinctBanned)}), bị chặn tuyệt đối.",
                statusCode: 422,
                field: "product_id");
        }

        // Bước SKIPPED không áp dụng phun nên không chặn PHI
        if (string.Equals(stepStatus, "SKIPPED", StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        // Thuốc (không phải vật tư canh tác) thiếu dữ liệu PHI: không được coi là PHI 0 ngày
        if (IsPhiUnknown(product))
        {
            throw new CarePlanValidationException(
                $"Thuốc '{product.Name}' chưa có dữ liệu thời gian cách ly (số ngày phải chờ sau khi phun mới được hái) nên không thể lên lịch phun an toàn. " +
                "Vui lòng chọn thuốc khác hoặc liên hệ Kỹ sư nông nghiệp.",
                statusCode: 422,
                field: "product_id");
        }

        if (harvestDate.HasValue && scheduledDate.HasValue)
        {
            var phiDays = Math.Max(0, product.PhiDays ?? 0);
            var lastSafeDate = HarvestPhiRule.LastSafeSprayDate(harvestDate.Value, product.MedicineType, product.PhiDays);
            if (scheduledDate.Value > harvestDate.Value)
            {
                // Phun sau cả ngày hái: thường là ngày hái của vụ cũ, đừng bảo người dùng quay về trước đó mà phun
                throw new CarePlanValidationException(
                    $"Ngày hái của kế hoạch là {FormatDateVi(harvestDate.Value)}, trước ngày phun {FormatDateVi(scheduledDate.Value)}. " +
                    "Nếu vụ này đã hái xong, hãy bấm \"Kết thúc vụ\". Nếu đang chăm vụ mới, hãy sửa ngày hái trước rồi thêm việc phun.",
                    statusCode: 422,
                    field: "scheduled_date",
                    lastSafeSprayDate: lastSafeDate);
            }
            if (scheduledDate.Value > lastSafeDate)
            {
                throw new CarePlanValidationException(
                    $"Vi phạm thời gian cách ly: thuốc '{product.Name}' phải chờ {phiDays} ngày sau khi phun mới được hái. " +
                    $"Với ngày thu hoạch {FormatDateVi(harvestDate.Value)}, ngày cuối được phun an toàn là {FormatDateVi(lastSafeDate)} " +
                    $"(không thể lên lịch ngày {FormatDateVi(scheduledDate.Value)}).",
                    statusCode: 422,
                    field: "scheduled_date",
                    lastSafeSprayDate: lastSafeDate);
            }
        }
    }

    /// <summary>
    /// Việc phun chưa gắn thuốc: nhận ra tên thuốc trong tên bước thì tính theo thuốc đó; không nhận ra thì lấy
    /// thời gian cách ly dài nhất của các thuốc đang bán, vì không biết người dùng sẽ phun loại nào.
    /// </summary>
    private async Task ValidateSprayWithoutProductAsync(
        bool isSpray,
        string stepStatus,
        DateOnly? harvestDate,
        DateOnly? scheduledDate,
        string? title,
        CancellationToken ct)
    {
        if (!harvestDate.HasValue || !scheduledDate.HasValue
            || !string.Equals(stepStatus, "TODO", StringComparison.OrdinalIgnoreCase)
            || !(isSpray || SprayStepText.LooksLikeSpray(title)))
        {
            return;
        }

        var limit = FindUnlinkedSprayLimit(isSpray, title, harvestDate.Value, await _products.ListActiveAsync(ct));
        if (limit == null || scheduledDate.Value <= limit.Value.LastSafe) return;

        var (product, phiDays, lastSafe) = limit.Value;
        var reason = product != null
            ? $"Thuốc '{product.Name}' phải chờ {phiDays} ngày sau khi phun mới được hái."
            : $"Bước \"{title?.Trim()}\" chưa chọn thuốc nên chưa biết phải chờ bao nhiêu ngày mới được hái (có loại phải chờ tới {phiDays} ngày).";
        throw new CarePlanValidationException(
            $"Ngày phun quá gần ngày hái. {reason} Với ngày thu hoạch {FormatDateVi(harvestDate.Value)}, " +
            $"ngày cuối được phun là {FormatDateVi(lastSafe)}. Vui lòng chọn ngày sớm hơn hoặc chọn đúng thuốc trong danh sách.",
            statusCode: 422,
            field: product != null ? "scheduled_date" : "product_id",
            lastSafeSprayDate: lastSafe);
    }

    private static (Product? Product, int PhiDays, DateOnly LastSafe)? FindUnlinkedSprayLimit(
        bool isSpray, string? title, DateOnly harvestDate, List<Product> products)
    {
        var mentioned = SprayStepText.FindMentioned(title, products).Where(p => p.PhiDays.HasValue).ToList();
        if (mentioned.Count == 0 && !isSpray && !SprayStepText.IsMedicineSpray(title)) return null;

        var candidates = mentioned.Count > 0
            ? mentioned
            : products.Where(p => !IsSupply(p) && p.PhiDays.HasValue && !IsProductDisallowedOrBanned(p)).ToList();
        var strictest = candidates.OrderByDescending(p => p.PhiDays).FirstOrDefault();
        if (strictest == null) return null;
        return (
            mentioned.Count > 0 ? strictest : null,
            Math.Max(0, strictest.PhiDays!.Value),
            HarvestPhiRule.LastSafeSprayDate(harvestDate, strictest.MedicineType, strictest.PhiDays));
    }

    /// <summary>
    /// Khi người dùng dời ngày thu hoạch (HarvestDate), kiểm tra lại toàn bộ bước SPRAY chưa SKIPPED.
    /// Không tự xóa hoặc tự dời ngày các bước; nếu vi phạm thì ném 422 kèm danh sách bước vi phạm.
    /// </summary>
    public async Task ValidateHarvestDateChangeAsync(
        CarePlan plan,
        DateOnly? newHarvestDate,
        CancellationToken ct)
    {
        if (!newHarvestDate.HasValue)
        {
            return;
        }

        var spraySteps = plan.Steps
            .Where(s => !s.IsDeleted
                && string.Equals(s.StepType, "SPRAY", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(s.Status, "SKIPPED", StringComparison.OrdinalIgnoreCase)
                && s.ScheduledDate.HasValue
                && s.ProductId.HasValue)
            .OrderBy(s => s.StepOrder)
            .ToList();

        var unlinked = plan.Steps
            .Where(s => !s.IsDeleted
                && !s.ProductId.HasValue
                && s.ScheduledDate.HasValue
                && string.Equals(s.Status, "TODO", StringComparison.OrdinalIgnoreCase)
                && (string.Equals(s.StepType, "SPRAY", StringComparison.OrdinalIgnoreCase)
                    || SprayStepText.LooksLikeSpray(s.Title)))
            .OrderBy(s => s.StepOrder)
            .ToList();

        if (spraySteps.Count == 0 && unlinked.Count == 0)
        {
            return;
        }

        var productIds = spraySteps.Select(s => s.ProductId!.Value).Distinct().ToList();
        var products = (await _products.GetByIdsIncludingDeletedAsync(productIds, ct)).ToDictionary(p => p.Id);

        var conflicts = new List<CarePlanConflictingStepDto>();
        foreach (var step in spraySteps)
        {
            if (!products.TryGetValue(step.ProductId!.Value, out var product))
                continue;
            // Thuốc thiếu PHI không kiểm tra được ở đây; ComputeDerivedMetrics báo PHI_UNKNOWN trên kế hoạch
            if (IsPhiUnknown(product))
                continue;

            var phiDays = Math.Max(0, product.PhiDays ?? 0);
            var lastSafe = HarvestPhiRule.LastSafeSprayDate(newHarvestDate.Value, product.MedicineType, product.PhiDays);
            if (step.ScheduledDate!.Value > lastSafe)
            {
                conflicts.Add(new CarePlanConflictingStepDto
                {
                    StepId = step.Id,
                    Title = step.Title,
                    ScheduledDate = step.ScheduledDate,
                    ProductName = product.Name,
                    PhiDays = phiDays,
                    LastSafeSprayDate = lastSafe
                });
            }
        }

        if (unlinked.Count > 0)
        {
            var catalog = await _products.ListActiveAsync(ct);
            foreach (var step in unlinked)
            {
                var isSpray = string.Equals(step.StepType, "SPRAY", StringComparison.OrdinalIgnoreCase);
                var limit = FindUnlinkedSprayLimit(isSpray, step.Title, newHarvestDate.Value, catalog);
                if (limit == null || step.ScheduledDate!.Value <= limit.Value.LastSafe) continue;
                conflicts.Add(new CarePlanConflictingStepDto
                {
                    StepId = step.Id,
                    Title = step.Title,
                    ScheduledDate = step.ScheduledDate,
                    ProductName = limit.Value.Product?.Name ?? "chưa chọn",
                    PhiDays = limit.Value.PhiDays,
                    LastSafeSprayDate = limit.Value.LastSafe
                });
            }
        }

        if (conflicts.Count > 0)
        {
            var summary = string.Join("; ", conflicts.Select(c =>
                $"\"{c.Title}\" (phun {FormatDateVi(c.ScheduledDate!.Value)}, thuốc {c.ProductName}, phải chờ {c.PhiDays} ngày, hạn cuối {FormatDateVi(c.LastSafeSprayDate)})"));
            throw new CarePlanValidationException(
                $"Không thể dời ngày thu hoạch sang {FormatDateVi(newHarvestDate.Value)} vì có {conflicts.Count} bước phun quá gần ngày hái mới (vi phạm thời gian cách ly): {summary}. Vui lòng sửa hoặc bỏ qua các bước này trước.",
                statusCode: 422,
                field: "harvest_date",
                conflictingSteps: conflicts);
        }
    }

    /// <summary>
    /// Tính toán toàn bộ chỉ số phái sinh phía server: days_to_harvest, max_phi_days,
    /// last_safe_spray_date, missing_fields và phi_warnings (bao gồm thuốc bị gỡ phép sau khi đã tạo bước).
    /// </summary>
    public static (
        int? DaysToHarvest,
        int? MaxPhiDays,
        DateOnly? LastSafeSprayDate,
        List<string> MissingFields,
        List<CarePlanPhiWarningDto> PhiWarnings
    ) ComputeDerivedMetrics(
        CarePlan plan,
        IReadOnlyDictionary<int, Product> productsById,
        DateOnly todayVn)
    {
        var daysToHarvest = ComputeDaysToHarvest(plan.HarvestDate, todayVn);
        var activeSpraySteps = plan.Steps
            .Where(s => !s.IsDeleted
                && string.Equals(s.StepType, "SPRAY", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(s.Status, "SKIPPED", StringComparison.OrdinalIgnoreCase))
            .OrderBy(s => s.StepOrder)
            .ToList();

        int? maxPhiDays = null;
        DateOnly? minLastSafe = null;
        var hasUnknownPhi = false;
        var warnings = new List<CarePlanPhiWarningDto>();

        if (!plan.HarvestDate.HasValue && activeSpraySteps.Count > 0)
        {
            warnings.Add(new CarePlanPhiWarningDto
            {
                Code = "MISSING_HARVEST_DATE",
                Message = "Chưa có ngày thu hoạch nên chưa tính được ngày cuối được phun thuốc."
            });
        }

        foreach (var step in plan.Steps
            .Where(s => !s.IsDeleted && !s.ProductId.HasValue
                && string.Equals(s.Status, "TODO", StringComparison.OrdinalIgnoreCase)
                && (string.Equals(s.StepType, "SPRAY", StringComparison.OrdinalIgnoreCase) || SprayStepText.IsMedicineSpray(s.Title)))
            .OrderBy(s => s.StepOrder))
        {
            warnings.Add(new CarePlanPhiWarningDto
            {
                Code = "SPRAY_WITHOUT_PRODUCT",
                StepId = step.Id,
                StepTitle = step.Title,
                ScheduledDate = step.ScheduledDate,
                Message = $"Bước \"{step.Title}\" chưa chọn thuốc nên chưa tính được phải chờ mấy ngày mới được hái. Bấm sửa bước để chọn thuốc."
            });
        }

        foreach (var step in activeSpraySteps)
        {
            if (!step.ProductId.HasValue) continue;
            if (!productsById.TryGetValue(step.ProductId.Value, out var product) || product.IsDeleted)
            {
                warnings.Add(new CarePlanPhiWarningDto
                {
                    Code = "PRODUCT_NOT_ALLOWED",
                    StepId = step.Id,
                    StepTitle = step.Title,
                    Message = $"Thuốc không còn được phép hoặc đã bị xóa khỏi danh mục ở bước \"{step.Title}\"."
                });
                continue;
            }

            if (IsProductDisallowedOrBanned(product))
            {
                warnings.Add(new CarePlanPhiWarningDto
                {
                    Code = "PRODUCT_NOT_ALLOWED",
                    StepId = step.Id,
                    StepTitle = step.Title,
                    ProductName = product.Name,
                    Message = $"Thuốc không còn được phép: \"{product.Name}\" ở bước \"{step.Title}\". Vui lòng đổi sang chế phẩm an toàn khác."
                });
            }

            if (IsPhiUnknown(product))
            {
                hasUnknownPhi = true;
                warnings.Add(new CarePlanPhiWarningDto
                {
                    Code = "PHI_UNKNOWN",
                    StepId = step.Id,
                    StepTitle = step.Title,
                    ProductName = product.Name,
                    Message = $"Thuốc \"{product.Name}\" ở bước \"{step.Title}\" chưa có dữ liệu thời gian cách ly (số ngày phải chờ sau khi phun mới được hái) — không tính được ngày cuối được phun. Vui lòng đổi thuốc hoặc hỏi Kỹ sư."
                });
                continue;
            }

            if (product.PhiDays.HasValue)
            {
                var phi = Math.Max(0, product.PhiDays.Value);
                if (!maxPhiDays.HasValue || phi > maxPhiDays.Value)
                {
                    maxPhiDays = phi;
                }

                if (plan.HarvestDate.HasValue)
                {
                    var stepLastSafe = HarvestPhiRule.LastSafeSprayDate(plan.HarvestDate.Value, product.MedicineType, product.PhiDays);
                    if (!minLastSafe.HasValue || stepLastSafe < minLastSafe.Value)
                    {
                        minLastSafe = stepLastSafe;
                    }
                }

                if (plan.HarvestDate.HasValue && step.ScheduledDate.HasValue)
                {
                    var lastSafe = HarvestPhiRule.LastSafeSprayDate(plan.HarvestDate.Value, product.MedicineType, product.PhiDays);
                    if (step.ScheduledDate.Value > lastSafe)
                    {
                        warnings.Add(new CarePlanPhiWarningDto
                        {
                            Code = "PHI_VIOLATION",
                            StepId = step.Id,
                            StepTitle = step.Title,
                            ProductName = product.Name,
                            ScheduledDate = step.ScheduledDate,
                            PhiDays = phi,
                            LastSafeSprayDate = lastSafe,
                            Message = $"Bước \"{step.Title}\" ({product.Name}, phải chờ {phi} ngày) phun ngày {FormatDateVi(step.ScheduledDate.Value)} vượt ngày cuối được phun {FormatDateVi(lastSafe)}."
                        });
                    }
                }
            }
        }

        DateOnly? lastSafeSprayDate = (plan.HarvestDate.HasValue && maxPhiDays.HasValue && !hasUnknownPhi)
            ? minLastSafe
            : null;

        var missingFields = new List<string>();
        if (!plan.HarvestDate.HasValue) missingFields.Add("harvest_date");
        if (string.IsNullOrWhiteSpace(plan.Location)) missingFields.Add("location");
        if (!plan.PlantId.HasValue) missingFields.Add("plant");

        return (daysToHarvest, maxPhiDays, lastSafeSprayDate, missingFields, warnings);
    }

    public static string FormatDateVi(DateOnly date) =>
        date.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
}
