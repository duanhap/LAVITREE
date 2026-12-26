using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Services;

public partial class CarePlanService
{
    public const int MaxGroupAEditsPerTrace = 5;
    public const int MaxGroupBProposalsPerTrace = 3;
    private const int MaxListedItems = 50;
    public static readonly TimeSpan ProposalTtl = TimeSpan.FromDays(7);

    private static readonly JsonSerializerOptions SnapshotJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        WriteIndented = false
    };

    private sealed class PlanSnapshot
    {
        public Guid Id { get; set; }
        public string Title { get; set; } = string.Empty;
        public int? PlantId { get; set; }
        public string? DiseaseCode { get; set; }
        public string? Location { get; set; }
        public DateOnly? HarvestDate { get; set; }
        public string Status { get; set; } = "ACTIVE";
        public string? Notes { get; set; }
        public bool IsDeleted { get; set; }
    }

    private sealed class StepSnapshot
    {
        public Guid Id { get; set; }
        public Guid CarePlanId { get; set; }
        public int StepOrder { get; set; }
        public string StepType { get; set; } = "CULTURAL";
        public string Title { get; set; } = string.Empty;
        public DateOnly? ScheduledDate { get; set; }
        public int? ProductId { get; set; }
        public string? DosageText { get; set; }
        public string? TimeOfDay { get; set; }
        public string Status { get; set; } = "TODO";
        public DateTime? DoneAt { get; set; }
        public string? Notes { get; set; }
        public bool IsDeleted { get; set; }
    }

    /// <summary>TASK-49: thao tác thêm / sửa bước có ảnh hưởng tới lịch (ngày, sản phẩm, loại bước, trạng thái).</summary>
    private static bool TouchesSchedule(CarePlanOperationDto op)
    {
        var code = (op.Op ?? string.Empty).Trim().ToLowerInvariant();
        if (code == "add_step") return true;
        if (code != "update_step") return false;
        return op.ScheduledDate.HasValue || op.ProductId.HasValue || op.StepType != null
            || (op.Status != null && string.Equals(op.Status.Trim(), "TODO", StringComparison.OrdinalIgnoreCase));
    }

    private static string SerializePlanSnapshot(CarePlan plan) =>
        JsonSerializer.Serialize(new PlanSnapshot
        {
            Id = plan.Id,
            Title = plan.Title,
            PlantId = plan.PlantId,
            DiseaseCode = plan.DiseaseCode,
            Location = plan.Location,
            HarvestDate = plan.HarvestDate,
            Status = plan.Status,
            Notes = plan.Notes,
            IsDeleted = plan.IsDeleted
        }, SnapshotJsonOptions);

    private static string SerializeStepSnapshot(CarePlanStep step) =>
        JsonSerializer.Serialize(new StepSnapshot
        {
            Id = step.Id,
            CarePlanId = step.CarePlanId,
            StepOrder = step.StepOrder,
            StepType = step.StepType,
            Title = step.Title,
            ScheduledDate = step.ScheduledDate,
            ProductId = step.ProductId,
            DosageText = step.DosageText,
            TimeOfDay = step.TimeOfDay,
            Status = step.Status,
            DoneAt = step.DoneAt,
            Notes = step.Notes,
            IsDeleted = step.IsDeleted
        }, SnapshotJsonOptions);

    // =========================================================================
    // 1. INTERNAL: DANH SÁCH TÓM TẮT CHO AGENT (tối đa 30)
    // =========================================================================

    public async Task<List<CarePlanSummaryResponse>> ListSummariesForUserAsync(
        Guid userId,
        string? statusFilter,
        CancellationToken ct)
    {
        var fullPlans = await ListForUserAsync(userId, statusFilter, ct);
        return fullPlans
            .Take(CarePlanValidator.MaxPlansPerUser)
            .Select(p => new CarePlanSummaryResponse
            {
                Id = p.Id,
                Title = p.Title,
                PlantName = p.PlantName,
                DiseaseCode = p.DiseaseCode,
                DiseaseNameVi = p.DiseaseNameVi,
                Location = p.Location,
                HarvestDate = p.HarvestDate,
                DaysToHarvest = p.DaysToHarvest,
                LastSafeSprayDate = p.LastSafeSprayDate,
                Status = p.Status,
                MissingFields = p.MissingFields,
                TotalSteps = p.Steps.Count,
                TodoSteps = p.Steps.Count(s => !string.Equals(s.Status, "DONE", StringComparison.OrdinalIgnoreCase)
                    && !string.Equals(s.Status, "SKIPPED", StringComparison.OrdinalIgnoreCase)),
                UpdatedAt = p.UpdatedAt
            })
            .ToList();
    }

    // =========================================================================
    // 2. SERVER-SIDE PHÂN LOẠI RANH GIỚI NHÓM A / NHÓM B (TASK-39 mục 2.1)
    // =========================================================================

    /// <summary>
    /// Kiểm tra xem một thao tác có được phép ghi thẳng (Nhóm A) hay bắt buộc qua thẻ đề xuất (Nhóm B).
    /// Quyết định hoàn toàn ở server, không phụ thuộc prompt hay LLM.
    /// Trả về null nếu hợp lệ Nhóm A; trả về lý do tiếng Việt nếu bắt buộc Nhóm B (403 PROPOSAL_REQUIRED).
    /// </summary>
    private static string? CheckRequiresProposal(CarePlanOperationDto op, CarePlan plan)
    {
        var opCode = (op.Op ?? string.Empty).Trim().ToLowerInvariant();
        switch (opCode)
        {
            case "create_plan":
                return "Tạo kế hoạch chăm vườn mới cần người dùng xác nhận qua thẻ đề xuất.";
            case "delete_plan":
                return "Xóa kế hoạch chăm vườn cần người dùng xác nhận qua thẻ đề xuất.";
            case "delete_step":
                return "Xóa bước trong kế hoạch cần người dùng xác nhận qua thẻ đề xuất.";
            case "update_plan":
            {
                if (op.HarvestDate.HasValue || op.ClearHarvestDate)
                    return "Đặt hoặc thay đổi ngày thu hoạch ảnh hưởng trực tiếp đến thời gian cách ly thuốc, cần thẻ đề xuất.";
                if (!string.IsNullOrWhiteSpace(op.Status))
                {
                    var norm = CarePlanValidator.NormalizePlanStatus(op.Status);
                    if (norm is "DONE" or "ARCHIVED")
                        return $"Đổi trạng thái kế hoạch sang {norm} cần người dùng xác nhận qua thẻ đề xuất.";
                }
                if (op.ClearPlantId || (op.PlantId.HasValue && plan.PlantId.HasValue && plan.PlantId != op.PlantId))
                    return "Thay đổi loài cây trồng đã có cần người dùng xác nhận qua thẻ đề xuất.";
                if (op.ClearDiseaseCode || !string.IsNullOrWhiteSpace(op.DiseaseCode))
                    return "Thay đổi mã bệnh của kế hoạch cần người dùng xác nhận qua thẻ đề xuất.";
                if (op.ClearLocation)
                    return "Xóa địa điểm của kế hoạch cần người dùng xác nhận qua thẻ đề xuất.";
                return null;
            }
            case "add_step":
            {
                var stepType = CarePlanValidator.NormalizeStepType(op.StepType ?? "CULTURAL");
                if (stepType is "SPRAY" or "FERTILIZE" or "HARVEST" || op.ProductId.HasValue)
                    return $"Thêm bước loại {stepType} (liên quan thuốc, thời gian cách ly hoặc thu hoạch) cần thẻ đề xuất.";
                return null;
            }
            case "update_step":
            {
                if (!op.StepId.HasValue)
                {
                    throw new CarePlanValidationException(
                        "Thiếu step_id cho thao tác update_step.",
                        statusCode: 422,
                        field: "step_id");
                }
                var existing = plan.Steps.FirstOrDefault(s => !s.IsDeleted && s.Id == op.StepId.Value);
                if (existing == null)
                {
                    throw new CarePlanValidationException(
                        "Không tìm thấy bước cần cập nhật trong kế hoạch.",
                        statusCode: 422,
                        field: "step_id");
                }

                var nextType = !string.IsNullOrWhiteSpace(op.StepType)
                    ? CarePlanValidator.NormalizeStepType(op.StepType)
                    : existing.StepType;

                var isStatusOnlyDoneOrSkipped =
                    !string.IsNullOrWhiteSpace(op.Status)
                    && CarePlanValidator.NormalizeStepStatus(op.Status) is "DONE" or "SKIPPED"
                    && op.Title == null
                    && op.StepType == null
                    && !op.ScheduledDate.HasValue
                    && !op.ClearScheduledDate
                    && !op.ProductId.HasValue
                    && !op.ClearProductId
                    && op.DosageText == null
                    && op.Notes == null
                    && !op.StepOrder.HasValue;

                if (isStatusOnlyDoneOrSkipped)
                    return null;

                if (IsProductStepType(existing.StepType)
                    || IsProductStepType(nextType)
                    || string.Equals(existing.StepType, "HARVEST", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(nextType, "HARVEST", StringComparison.OrdinalIgnoreCase)
                    || op.ProductId.HasValue
                    || op.ClearProductId
                    || op.DosageText != null)
                {
                    return "Sửa bước phun thuốc (SPRAY) hoặc thu hoạch ảnh hưởng đến thời gian cách ly thuốc, cần thẻ đề xuất.";
                }

                return null;
            }
            default:
                throw new CarePlanValidationException(
                    $"Loại thao tác '{op.Op}' không được hỗ trợ.",
                    statusCode: 422,
                    field: "op");
        }
    }

    // =========================================================================
    // 3. INTERNAL: AGENT GHI THẲNG NHÓM A + HOÀN TÁC + IDEMPOTENCY
    // =========================================================================

    public async Task<AgentCarePlanEditResponse?> ApplyAgentDirectEditsAsync(
        Guid userId,
        Guid planId,
        AgentCarePlanEditRequest req,
        CancellationToken ct)
    {
        if (req.Operations == null || req.Operations.Count == 0)
        {
            throw new CarePlanValidationException(
                "Danh sách operations không được để trống.",
                statusCode: 422,
                field: "operations");
        }

        var traceId = TrimToNull(req.TraceId, 100) ?? string.Empty;
        var convId = TrimToNull(req.ConversationId, 100) ?? string.Empty;
        var baseIdemKey = TrimToNull(req.IdempotencyKey, 130);

        // Chống ghi trùng khi retry cùng (trace_id, tool_call_index)
        if (!string.IsNullOrEmpty(baseIdemKey))
        {
            var existingRevs = await _revisions.GetByIdempotencyKeyAsync(userId, planId, baseIdemKey, ct);

            if (existingRevs.Count > 0)
            {
                var currentPlan = await GetByIdForUserAsync(userId, planId, ct);
                if (currentPlan == null) return null;
                return new AgentCarePlanEditResponse
                {
                    PlanId = currentPlan.Id,
                    PlanTitle = currentPlan.Title,
                    RevisionIds = existingRevs.Select(r => r.Id).ToList(),
                    Summary = string.Join("; ", existingRevs.Select(r => r.Summary).Where(s => !string.IsNullOrWhiteSpace(s))),
                    IdempotentReplay = true,
                    Plan = currentPlan
                };
            }
        }

        // Giới hạn tối đa 5 lệnh ghi Nhóm A cho mỗi lượt chat (chống prompt injection)
        if (!string.IsNullOrEmpty(traceId))
        {
            var usedInTrace = await _revisions.CountAgentEditsAsync(userId, traceId, ct);

            if (usedInTrace + req.Operations.Count > MaxGroupAEditsPerTrace)
            {
                throw new CarePlanValidationException(
                    $"Đã vượt giới hạn tối đa {MaxGroupAEditsPerTrace} lệnh cập nhật tự động trong một lượt trò chuyện.",
                    statusCode: 422,
                    field: "operations",
                    errorCode: "AGENT_EDIT_LIMIT_EXCEEDED");
            }
        }
        else if (req.Operations.Count > MaxGroupAEditsPerTrace)
        {
            throw new CarePlanValidationException(
                $"Mỗi lần cập nhật tự động chỉ cho phép tối đa {MaxGroupAEditsPerTrace} thao tác.",
                statusCode: 422,
                field: "operations",
                errorCode: "AGENT_EDIT_LIMIT_EXCEEDED");
        }

        var plan = await _plans.FindWithStepsAsync(userId, planId, ct);

        if (plan == null) return null;

        await ResolvePlantAndDiseaseAsync(req.Operations, ct);
        await LinkSprayStepsAsync(req.Operations, ct);
        CarePlanValidator.ValidateAgentDatesNotPast(req.Operations, plan, CarePlanValidator.TodayVn());

        // Server kiểm tra ranh giới Nhóm A / Nhóm B trước khi thực thi bất kỳ thao tác nào
        foreach (var op in req.Operations)
        {
            var reason = CheckRequiresProposal(op, plan);
            if (reason != null)
            {
                throw new CarePlanValidationException(
                    reason,
                    statusCode: 403,
                    field: "operations",
                    errorCode: "PROPOSAL_REQUIRED");
            }
        }

        await using var tx = await _unitOfWork.BeginTransactionAsync(ct);
        var createdRevisions = new List<CarePlanRevision>();
        var summaries = new List<string>();

        for (var i = 0; i < req.Operations.Count; i++)
        {
            var op = req.Operations[i];
            var idemKey = string.IsNullOrEmpty(baseIdemKey)
                ? null
                : (i == 0 ? baseIdemKey : $"{baseIdemKey}:{i}");

            var (rev, opSummary) = await ExecuteSingleOperationAsync(
                userId,
                plan,
                op,
                actorType: "LAVI",
                actorUserId: null,
                traceId: traceId,
                conversationId: convId,
                proposalId: null,
                idempotencyKey: idemKey,
                ct: ct);

            createdRevisions.Add(rev);
            summaries.Add(opSummary);
        }

        plan.UpdatedAt = DateTime.UtcNow;
        await _unitOfWork.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        var updatedPlan = (await GetByIdForUserAsync(userId, plan.Id, ct))!;
        return new AgentCarePlanEditResponse
        {
            PlanId = updatedPlan.Id,
            PlanTitle = updatedPlan.Title,
            RevisionIds = createdRevisions.Select(r => r.Id).ToList(),
            Summary = string.Join("; ", summaries),
            IdempotentReplay = false,
            Plan = updatedPlan
        };
    }

    // =========================================================================
    // 4. INTERNAL: TẠO ĐỀ XUẤT NHÓM B (DRY-RUN VALIDATION NGAY LÚC TẠO)
    // =========================================================================

    public async Task<CarePlanProposalResponse?> CreateProposalAsync(
        Guid userId,
        CreateCarePlanProposalRequest req,
        CancellationToken ct)
    {
        if (req.Operations == null || req.Operations.Count == 0)
        {
            throw new CarePlanValidationException(
                "Đề xuất phải có ít nhất một thao tác trong operations.",
                statusCode: 422,
                field: "operations");
        }

        var summary = TrimToNull(req.Summary, 500);
        if (string.IsNullOrWhiteSpace(summary))
        {
            throw new CarePlanValidationException(
                "Đề xuất phải có câu tóm tắt (summary) dễ hiểu cho nông dân.",
                statusCode: 422,
                field: "summary");
        }

        var traceId = TrimToNull(req.TraceId, 100) ?? string.Empty;
        var convId = TrimToNull(req.ConversationId, 100) ?? string.Empty;
        var idemKey = TrimToNull(req.IdempotencyKey, 150);

        // Chống tạo trùng đề xuất khi retry cùng (trace_id, tool_call_index)
        if (!string.IsNullOrEmpty(idemKey))
        {
            var existing = await _proposals.GetByIdempotencyKeyAsync(userId, idemKey, ct);
            if (existing != null)
            {
                var mapped = await MapProposalAsync(existing, ct);
                mapped.IdempotentReplay = true;
                return mapped;
            }
        }

        // Giới hạn tối đa 3 đề xuất Nhóm B mỗi lượt chat
        if (!string.IsNullOrEmpty(traceId))
        {
            var proposalsInTrace = await _proposals.CountByTraceAsync(userId, traceId, ct);
            if (proposalsInTrace >= MaxGroupBProposalsPerTrace)
            {
                throw new CarePlanValidationException(
                    $"Đã đạt giới hạn tối đa {MaxGroupBProposalsPerTrace} đề xuất thay đổi trong một lượt trò chuyện.",
                    statusCode: 422,
                    field: "operations",
                    errorCode: "PROPOSAL_LIMIT_EXCEEDED");
            }
        }

        CarePlan? targetPlan = null;
        if (req.CarePlanId.HasValue)
        {
            targetPlan = await _plans.GetWithStepsAsync(userId, req.CarePlanId.Value, ct);

            if (targetPlan == null) return null;
        }
        else
        {
            var hasCreate = req.Operations.Any(o => string.Equals(o.Op, "create_plan", StringComparison.OrdinalIgnoreCase));
            if (!hasCreate)
            {
                throw new CarePlanValidationException(
                    "Khi care_plan_id trống, operations phải bắt đầu bằng thao tác create_plan.",
                    statusCode: 422,
                    field: "care_plan_id");
            }
        }

        await ResolvePlantAndDiseaseAsync(req.Operations, ct);
        await LinkSprayStepsAsync(req.Operations, ct);
        var scheduleNotes = new List<string>();
        string? scheduleSummary = null;
        if (req.AutoArrange) (summary, scheduleNotes, scheduleSummary) = await ArrangeNewPlanAsync(userId, req.Operations, summary, req.ExtraBusyDates, ct);
        CarePlanValidator.ValidateAgentDatesNotPast(req.Operations, targetPlan, CarePlanValidator.TodayVn());

        // Dry-run kiểm tra toàn bộ quy tắc PHI, thuốc cấm, IsAllowed, giới hạn 30/40 ngay lúc tạo đề xuất
        var previewLastSafe = await DryRunValidateOperationsAsync(userId, targetPlan, req.Operations, ct);

        var proposal = new CarePlanProposal
        {
            UserId = userId,
            CarePlanId = targetPlan?.Id,
            ConversationId = convId,
            TraceId = traceId,
            Operations = JsonSerializer.Serialize(req.Operations, SnapshotJsonOptions),
            Summary = summary,
            Status = "PENDING",
            BasePlanXmin = targetPlan?.RowVersion,
            ExpiresAt = DateTime.UtcNow.Add(ProposalTtl),
            IdempotencyKey = idemKey
        };

        _proposals.Add(proposal);
        var superseded = await SupersedeOlderProposalsAsync(proposal, req.Operations, ct);
        await _unitOfWork.SaveChangesAsync(ct);

        var resp = await MapProposalAsync(proposal, ct);
        resp.SupersededProposalIds = superseded;
        resp.PreviewLastSafeSprayDate = previewLastSafe;
        resp.ScheduleNotes = scheduleNotes;
        resp.ScheduleSummary = scheduleSummary;
        return resp;
    }

    /// <summary>
    /// Lavi đưa thẻ mới bao trùm thẻ cũ đang chờ trong cùng cuộc trò chuyện thì bỏ thẻ cũ, để người dùng
    /// không phải đoán bấm thẻ nào. Thẻ cũ có việc mà thẻ mới không có thì giữ lại.
    /// </summary>
    private async Task<List<Guid>> SupersedeOlderProposalsAsync(
        CarePlanProposal created, List<CarePlanOperationDto> operations, CancellationToken ct)
    {
        var ids = new List<Guid>();
        if (string.IsNullOrEmpty(created.ConversationId)) return ids;

        var newKeys = operations.SelectMany(OperationKeys).ToHashSet(StringComparer.Ordinal);
        var pending = await _proposals.GetLatestAsync(created.UserId, "PENDING", DateTime.UtcNow, MaxListedItems, ct);
        foreach (var old in pending)
        {
            if (old.Id == created.Id || old.CarePlanId != created.CarePlanId
                || old.ConversationId != created.ConversationId || IsRainRecheckProposal(old)) continue;

            var oldOps = JsonSerializer.Deserialize<List<CarePlanOperationDto>>(old.Operations, SnapshotJsonOptions) ?? new();
            if (!oldOps.SelectMany(OperationKeys).All(newKeys.Contains)) continue;

            var tracked = await _proposals.FindAsync(created.UserId, old.Id, ct);
            if (tracked is not { Status: "PENDING" }) continue;
            tracked.Status = "DISMISSED";
            tracked.ResolvedAt = DateTime.UtcNow;
            ids.Add(tracked.Id);
        }
        return ids;
    }

    /// <summary>Thao tác này đụng tới những gì: từng ô của kế hoạch, từng bước.</summary>
    private static IEnumerable<string> OperationKeys(CarePlanOperationDto op)
    {
        var code = (op.Op ?? string.Empty).Trim().ToLowerInvariant();
        switch (code)
        {
            case "create_plan":
                yield return $"create:{SprayStepText.Fold(op.Title)}";
                break;
            case "add_step":
                // Hai lần phun cùng ngày trong hai thẻ là một việc, dù tên ghi hơi khác nhau
                yield return string.Equals(op.StepType, "SPRAY", StringComparison.OrdinalIgnoreCase)
                    ? $"add:SPRAY:{op.ScheduledDate:yyyyMMdd}"
                    : $"add:{SprayStepText.Fold(op.Title)}:{op.ScheduledDate:yyyyMMdd}";
                break;
            case "update_step":
            case "delete_step":
                yield return $"step:{op.StepId}";
                break;
            case "update_plan":
                if (op.Title != null) yield return "plan:title";
                if (op.HarvestDate.HasValue || op.ClearHarvestDate) yield return "plan:harvest";
                if (op.Location != null || op.ClearLocation) yield return "plan:location";
                if (op.PlantId.HasValue || op.ClearPlantId) yield return "plan:plant";
                if (op.DiseaseCode != null || op.ClearDiseaseCode) yield return "plan:disease";
                if (op.Status != null) yield return "plan:status";
                if (op.Notes != null) yield return "plan:notes";
                break;
            default:
                yield return code;
                break;
        }
    }

    // =========================================================================
    // 5. USER API: DANH SÁCH / ÁP DỤNG / BỎ QUA ĐỀ XUẤT
    // =========================================================================

    public async Task<List<CarePlanProposalResponse>> ListProposalsForUserAsync(
        Guid userId,
        string? statusFilter,
        CancellationToken ct)
    {
        string? status = null;
        if (!string.IsNullOrWhiteSpace(statusFilter)
            && !statusFilter.Equals("ALL", StringComparison.OrdinalIgnoreCase))
        {
            status = statusFilter.Trim().ToUpperInvariant();
        }

        // Đề xuất PENDING quá hạn không còn áp dụng được nên không liệt kê
        DateTime? notExpiredAt = status == "PENDING" ? DateTime.UtcNow : null;
        var proposals = await _proposals.GetLatestAsync(userId, status, notExpiredAt, MaxListedItems, ct);

        var results = new List<CarePlanProposalResponse>(proposals.Count);
        foreach (var p in proposals)
        {
            results.Add(await MapProposalAsync(p, ct));
        }
        return results;
    }

    public async Task<ApplyCarePlanProposalResponse?> ApplyProposalAsync(
        Guid userId,
        Guid proposalId,
        CancellationToken ct)
    {
        var proposal = await _proposals.FindAsync(userId, proposalId, ct);

        if (proposal == null) return null;

        if (!string.Equals(proposal.Status, "PENDING", StringComparison.OrdinalIgnoreCase))
        {
            throw new CarePlanValidationException(
                proposal.Status == "DISMISSED"
                    ? "Đề xuất này đã bỏ qua hoặc đã có đề xuất mới hơn thay thế. Bạn dùng thẻ mới nhất nhé."
                    : "Đề xuất này đã xử lý rồi, không cần bấm lại.",
                statusCode: 409,
                field: "status",
                errorCode: "PROPOSAL_NOT_PENDING");
        }

        if (proposal.ExpiresAt <= DateTime.UtcNow)
        {
            proposal.Status = "EXPIRED";
            proposal.ResolvedAt = DateTime.UtcNow;
            await _unitOfWork.SaveChangesAsync(ct);
            throw new CarePlanValidationException(
                "Đề xuất đã hết hạn (quá 7 ngày). Hãy hỏi Lavi đề xuất lại.",
                statusCode: 409,
                field: "expires_at",
                errorCode: "PROPOSAL_EXPIRED");
        }

        var ops = JsonSerializer.Deserialize<List<CarePlanOperationDto>>(proposal.Operations, SnapshotJsonOptions)
            ?? new List<CarePlanOperationDto>();
        if (ops.Count == 0)
        {
            throw new CarePlanValidationException(
                "Đề xuất không có thao tác nào để áp dụng.",
                statusCode: 422,
                field: "operations");
        }

        CarePlan? plan = null;
        if (proposal.CarePlanId.HasValue)
        {
            plan = await _plans.FindWithStepsAsync(userId, proposal.CarePlanId.Value, ct);

            if (plan == null)
            {
                throw new CarePlanValidationException(
                    "Kế hoạch gốc đã bị xóa hoặc không còn tồn tại. Hãy hỏi Lavi đề xuất lại.",
                    statusCode: 409,
                    field: "care_plan_id",
                    errorCode: "PLAN_CONFLICT");
            }

            if (proposal.BasePlanXmin.HasValue && plan.RowVersion != proposal.BasePlanXmin.Value)
            {
                throw new CarePlanValidationException(
                    "Kế hoạch đã thay đổi, hãy hỏi Lavi đề xuất lại.",
                    statusCode: 409,
                    field: "row_version",
                    errorCode: "PLAN_CONFLICT");
            }
        }

        // TASK-69: thẻ dời vì mưa chỉ đúng khi bước còn ở ngày cũ
        await EnsureRainRecheckStillValidAsync(proposal, plan, ct);

        await using var tx = await _unitOfWork.BeginTransactionAsync(ct);
        var revisionIds = new List<Guid>();
        var scheduleTargets = new List<Guid>();

        try
        {
            foreach (var op in ops)
            {
                if (string.Equals(op.Op, "create_plan", StringComparison.OrdinalIgnoreCase))
                {
                    var (createdPlan, rev) = await ExecuteCreatePlanOpAsync(
                        userId,
                        op,
                        actorType: "LAVI",
                        actorUserId: null,
                        traceId: proposal.TraceId,
                        conversationId: proposal.ConversationId,
                        proposalId: proposal.Id,
                        ct: ct);
                    plan = createdPlan;
                    proposal.CarePlanId = createdPlan.Id;
                    revisionIds.Add(rev.Id);
                }
                else
                {
                    if (plan == null)
                    {
                        throw new CarePlanValidationException(
                            "Thiếu kế hoạch mục tiêu cho thao tác này.",
                            statusCode: 422,
                            field: "care_plan_id");
                    }

                    var (rev, _) = await ExecuteSingleOperationAsync(
                        userId,
                        plan,
                        op,
                        actorType: "LAVI",
                        actorUserId: null,
                        traceId: proposal.TraceId,
                        conversationId: proposal.ConversationId,
                        proposalId: proposal.Id,
                        idempotencyKey: null,
                        ct: ct);
                    revisionIds.Add(rev.Id);
                    if (rev.StepId.HasValue && TouchesSchedule(op)) scheduleTargets.Add(rev.StepId.Value);
                }
            }

            if (plan != null)
            {
                // TASK-49: kiểm tra lại R3/R4/R7/R8 trên dữ liệu mới nhất (kế hoạch khác có thể đã thêm bước)
                await EnsureAgentScheduleRulesAsync(userId, plan, scheduleTargets, ct);
                plan.UpdatedAt = DateTime.UtcNow;
            }

            proposal.Status = "APPLIED";
            proposal.ResolvedAt = DateTime.UtcNow;
            proposal.FailureReason = null;

            await _unitOfWork.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        catch (CarePlanValidationException ex) when (ex.StatusCode == 422)
        {
            await tx.RollbackAsync(ct);
            _unitOfWork.DiscardChanges();

            var failedProposal = await _proposals.FindAsync(userId, proposalId, ct);
            if (failedProposal != null && failedProposal.Status == "PENDING")
            {
                failedProposal.Status = "FAILED";
                failedProposal.FailureReason = TrimToNull(ex.Message, 500);
                failedProposal.ResolvedAt = DateTime.UtcNow;
                await _unitOfWork.SaveChangesAsync(ct);
            }
            throw;
        }

        CarePlanResponse? resultPlan = null;
        if (plan != null && !plan.IsDeleted)
        {
            resultPlan = await GetByIdForUserAsync(userId, plan.Id, ct);
        }

        var mappedProposal = await MapProposalAsync(proposal, ct);
        return new ApplyCarePlanProposalResponse
        {
            Proposal = mappedProposal,
            Plan = resultPlan,
            RevisionIds = revisionIds
        };
    }

    public async Task<CarePlanProposalResponse?> DismissProposalAsync(
        Guid userId,
        Guid proposalId,
        CancellationToken ct)
    {
        var proposal = await _proposals.FindAsync(userId, proposalId, ct);

        if (proposal == null) return null;

        if (string.Equals(proposal.Status, "APPLIED", StringComparison.OrdinalIgnoreCase))
        {
            throw new CarePlanValidationException(
                "Đề xuất này đã áp dụng rồi nên không bỏ qua được nữa.",
                statusCode: 409,
                field: "status",
                errorCode: "PROPOSAL_NOT_PENDING");
        }

        // Thẻ đã bỏ, đã hết hạn hoặc bị thẻ mới thay: người dùng muốn thẻ biến mất và nó đã không còn hiệu lực, nên coi là xong
        if (!string.Equals(proposal.Status, "PENDING", StringComparison.OrdinalIgnoreCase))
        {
            return await MapProposalAsync(proposal, ct);
        }

        proposal.Status = "DISMISSED";
        proposal.ResolvedAt = DateTime.UtcNow;
        await _unitOfWork.SaveChangesAsync(ct);
        return await MapProposalAsync(proposal, ct);
    }

    // =========================================================================
    // 6. USER API: LỊCH SỬ SỬA ĐỔI (REVISIONS) & HOÀN TÁC (UNDO)
    // =========================================================================

    public async Task<List<CarePlanRevisionResponse>?> ListRevisionsForPlanAsync(
        Guid userId,
        Guid planId,
        CancellationToken ct)
    {
        var ownsPlan = await _plans.IsOwnedByAsync(userId, planId, ct);
        if (!ownsPlan) return null;

        var revisions = await _revisions.GetLatestAsync(userId, planId, MaxListedItems, ct);

        // Chỉ cho phép hoàn tác bản ghi mới nhất chưa bị hoàn tác (và không phải UNDO)
        var latestActiveRev = revisions.FirstOrDefault(r => r.UndoneByRevisionId == null && r.Action != "UNDO");

        return revisions.Select(r => new CarePlanRevisionResponse
        {
            Id = r.Id,
            CarePlanId = r.CarePlanId,
            StepId = r.StepId,
            ActorType = r.ActorType,
            ActorUserId = r.ActorUserId,
            Action = r.Action,
            Summary = r.Summary,
            BeforeJson = r.BeforeJson,
            AfterJson = r.AfterJson,
            TraceId = r.TraceId,
            ConversationId = r.ConversationId,
            ProposalId = r.ProposalId,
            UndoneByRevisionId = r.UndoneByRevisionId,
            // Lấy lại một bước đã xóa không đụng tới các thay đổi khác nên không cần hoàn tác lần lượt
            CanUndo = (latestActiveRev != null && latestActiveRev.Id == r.Id)
                || (r.Action == "DELETE_STEP" && !r.UndoneByRevisionId.HasValue),
            CreatedAt = r.CreatedAt
        }).ToList();
    }

    public async Task<ServiceResult<UndoCarePlanRevisionResponse>> UndoRevisionAsync(
        Guid userId,
        Guid planId,
        Guid revisionId,
        CancellationToken ct)
    {
        var plan = await _plans.FindIncludingDeletedAsync(userId, planId, ct);
        if (plan == null)
            return ServiceResult<UndoCarePlanRevisionResponse>.Fail(ServiceStatus.NotFound, "Không tìm thấy kế hoạch chăm vườn.");

        var rev = await _revisions.FindAsync(userId, planId, revisionId, ct);
        if (rev == null)
            return ServiceResult<UndoCarePlanRevisionResponse>.Fail(ServiceStatus.NotFound, "Không tìm thấy lịch sử sửa đổi cần hoàn tác.");

        if (rev.UndoneByRevisionId.HasValue || string.Equals(rev.Action, "UNDO", StringComparison.OrdinalIgnoreCase))
        {
            throw new CarePlanValidationException(
                "Thay đổi này đã được hoàn tác trước đó.",
                statusCode: 409,
                field: "revision_id",
                errorCode: "ALREADY_UNDONE");
        }

        // Chặn hoàn tác nếu có thay đổi khác chồng lên sau bản ghi này
        var hasNewerActiveRevision = await _revisions.HasNewerActiveAsync(rev, ct);

        if (hasNewerActiveRevision && rev.Action != "DELETE_STEP")
        {
            throw new CarePlanValidationException(
                "Đã có thay đổi mới hơn chồng lên sau bản sửa này, không thể hoàn tác.",
                statusCode: 409,
                field: "revision_id",
                errorCode: "UNDO_CONFLICT");
        }

        await using var tx = await _unitOfWork.BeginTransactionAsync(ct);

        string undoBeforeJson;
        string undoAfterJson;
        Guid? affectedStepId = rev.StepId;

        switch (rev.Action)
        {
            case "UPDATE_PLAN":
            case "DELETE_PLAN":
            {
                if (string.IsNullOrWhiteSpace(rev.BeforeJson))
                {
                    throw new CarePlanValidationException("Không có dữ liệu gốc để hoàn tác.", 422);
                }
                var snap = JsonSerializer.Deserialize<PlanSnapshot>(rev.BeforeJson, SnapshotJsonOptions)
                    ?? throw new CarePlanValidationException("Dữ liệu hoàn tác không hợp lệ.", 422);
                undoBeforeJson = SerializePlanSnapshot(plan);

                await _validator.ValidatePlantAndDiseaseAsync(snap.PlantId, snap.DiseaseCode, ct);
                if (snap.HarvestDate != plan.HarvestDate)
                {
                    await _validator.ValidateHarvestDateChangeAsync(plan, snap.HarvestDate, ct);
                }

                plan.Title = snap.Title;
                plan.PlantId = snap.PlantId;
                plan.DiseaseCode = snap.DiseaseCode;
                plan.Location = snap.Location;
                plan.HarvestDate = snap.HarvestDate;
                plan.Status = snap.Status;
                plan.Notes = snap.Notes;
                plan.IsDeleted = snap.IsDeleted;
                undoAfterJson = SerializePlanSnapshot(plan);
                break;
            }
            case "CREATE_PLAN":
            {
                undoBeforeJson = SerializePlanSnapshot(plan);
                plan.IsDeleted = true;
                undoAfterJson = SerializePlanSnapshot(plan);
                break;
            }
            case "ADD_STEP":
            {
                var step = plan.Steps.FirstOrDefault(s => s.Id == rev.StepId);
                if (step == null || step.IsDeleted)
                {
                    throw new CarePlanValidationException("Bước cần hoàn tác không còn tồn tại.", 409);
                }
                undoBeforeJson = SerializeStepSnapshot(step);
                step.IsDeleted = true;
                step.UpdatedAt = DateTime.UtcNow;
                undoAfterJson = SerializeStepSnapshot(step);
                break;
            }
            case "UPDATE_STEP":
            case "DELETE_STEP":
            {
                if (string.IsNullOrWhiteSpace(rev.BeforeJson))
                {
                    throw new CarePlanValidationException("Không có dữ liệu gốc để hoàn tác bước.", 422);
                }
                var snap = JsonSerializer.Deserialize<StepSnapshot>(rev.BeforeJson, SnapshotJsonOptions)
                    ?? throw new CarePlanValidationException("Dữ liệu hoàn tác bước không hợp lệ.", 422);
                var step = plan.Steps.FirstOrDefault(s => s.Id == (rev.StepId ?? snap.Id));
                if (step == null)
                {
                    throw new CarePlanValidationException("Không tìm thấy bước cần hoàn tác.", 409);
                }
                undoBeforeJson = SerializeStepSnapshot(step);

                // Kiểm tra lại quy tắc PHI / thuốc cấm tại thời điểm hoàn tác
                if (!snap.IsDeleted)
                {
                    await _validator.ValidateStepWriteAsync(
                        snap.StepType,
                        snap.Status,
                        plan.HarvestDate,
                        snap.ScheduledDate,
                        snap.ProductId,
                        ct,
                        snap.Title);
                }

                step.StepOrder = snap.StepOrder;
                step.StepType = snap.StepType;
                step.Title = snap.Title;
                step.ScheduledDate = snap.ScheduledDate;
                step.ProductId = snap.ProductId;
                step.DosageText = snap.DosageText;
                step.TimeOfDay = snap.TimeOfDay;
                step.Status = snap.Status;
                step.DoneAt = snap.DoneAt;
                step.Notes = snap.Notes;
                step.IsDeleted = snap.IsDeleted;
                step.UpdatedAt = DateTime.UtcNow;
                undoAfterJson = SerializeStepSnapshot(step);
                break;
            }
            default:
                throw new CarePlanValidationException($"Không hỗ trợ hoàn tác thao tác {rev.Action}.", 422);
        }

        var undoRev = new CarePlanRevision
        {
            CarePlanId = plan.Id,
            StepId = affectedStepId,
            UserId = userId,
            ActorType = "USER",
            ActorUserId = userId,
            Action = "UNDO",
            BeforeJson = undoBeforeJson,
            AfterJson = undoAfterJson,
            Summary = $"Hoàn tác: {rev.Summary ?? rev.Action}",
            TraceId = rev.TraceId,
            ConversationId = rev.ConversationId,
            ProposalId = rev.ProposalId
        };
        _revisions.Add(undoRev);
        rev.UndoneByRevisionId = undoRev.Id;
        plan.UpdatedAt = DateTime.UtcNow;

        await _unitOfWork.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        return ServiceResult<UndoCarePlanRevisionResponse>.Ok(new UndoCarePlanRevisionResponse
        {
            Plan = plan.IsDeleted ? null : await GetByIdForUserAsync(userId, plan.Id, ct)
        });
    }

    // =========================================================================
    // 7. HELPERS: THỰC THI & DRY-RUN VALIDATION DÙNG CHUNG CarePlanValidator
    // =========================================================================

    /// <summary>
    /// Tra plant_name Lavi gửi ra PlantId theo danh mục (không để model đoán ID), rồi ghi lại tên chuẩn
    /// và tên bệnh để thẻ đề xuất hiện đúng điều sẽ lưu. Tên lạ → 422 kèm danh mục để Lavi sửa hoặc hỏi lại.
    /// </summary>
    private async Task ResolvePlantAndDiseaseAsync(List<CarePlanOperationDto> operations, CancellationToken ct)
    {
        var planOps = operations
            .Where(o => !string.IsNullOrWhiteSpace(o.PlantName) || o.PlantId.HasValue || !string.IsNullOrWhiteSpace(o.DiseaseCode))
            .ToList();
        if (planOps.Count == 0) return;

        var plants = (await _plants.GetOptionsAsync(ct)).ToDictionary(p => p.Id, p => p.Name);
        var diseases = await _diseases.ListActiveAsync(ct);

        foreach (var op in planOps)
        {
            if (!string.IsNullOrWhiteSpace(op.PlantName))
            {
                op.PlantId = PlantNameMatcher.FindId(op.PlantName, plants)
                    ?? throw new CarePlanValidationException(
                        $"Không có loài cây \"{op.PlantName.Trim()}\" trong danh mục: {string.Join(", ", plants.Values)}. " +
                        "Dùng đúng một tên trong danh mục nếu cùng loài; nếu không có thì hỏi lại người dùng " +
                        "hoặc điền plant_name = KHONG_RO và nói rõ kế hoạch chưa gắn loài cây.",
                        statusCode: 422,
                        field: "plant_name",
                        errorCode: "PLANT_NOT_FOUND");
            }

            var isCreate = string.Equals(op.Op?.Trim(), "create_plan", StringComparison.OrdinalIgnoreCase);
            var diseaseCode = TrimToNull(op.DiseaseCode, 100);
            op.DiseaseNameVi = null;
            if (diseaseCode != null)
            {
                var disease = diseases.FirstOrDefault(d => d.ClassCode == diseaseCode);
                // Thiếu cây thì lấy theo bệnh (giống lúc lưu), ghi sẵn để người dùng thấy trước khi bấm Áp dụng
                if (isCreate) op.PlantId ??= disease?.PlantId;
                if (disease == null || (isCreate && disease.PlantId != op.PlantId))
                {
                    var options = diseases
                        .Where(d => !op.PlantId.HasValue || d.PlantId == op.PlantId)
                        .Select(d => $"{d.ClassCode} = {d.CommonNameVi}");
                    throw new CarePlanValidationException(
                        $"Mã bệnh \"{diseaseCode}\" không có trong danh mục của loài cây này. " +
                        $"Các mã dùng được: {string.Join("; ", options)}. " +
                        "Nếu bệnh người dùng nói không có ở đây thì điền disease_code = KHONG_CO và nói rõ kế hoạch chưa gắn bệnh.",
                        statusCode: 422,
                        field: "disease_code",
                        errorCode: "DISEASE_NOT_FOUND");
                }
                op.DiseaseNameVi = disease.CommonNameVi;
            }

            op.PlantName = op.PlantId.HasValue ? plants.GetValueOrDefault(op.PlantId.Value) : null;
        }
    }

    /// <summary>
    /// Lavi hay ghi "Phun Ortiva" thành Ghi chú nên không ai kiểm tra thời gian cách ly. Server tự đổi sang bước
    /// phun và gắn đúng thuốc khi tên bước chỉ khớp một sản phẩm; thẻ đề xuất hiện đúng điều sẽ lưu.
    /// </summary>
    private async Task LinkSprayStepsAsync(List<CarePlanOperationDto> operations, CancellationToken ct)
    {
        static bool IsOp(CarePlanOperationDto op, string code) =>
            string.Equals(op.Op?.Trim(), code, StringComparison.OrdinalIgnoreCase);

        var adds = operations.Where(o => IsOp(o, "add_step") && !o.ProductId.HasValue && SprayStepText.LooksLikeSpray(o.Title)).ToList();
        var drafts = operations.Where(o => IsOp(o, "create_plan"))
            .SelectMany(o => o.Steps ?? new List<CreateCarePlanStepRequest>())
            .Where(s => !s.ProductId.HasValue && SprayStepText.LooksLikeSpray(s.Title))
            .ToList();
        if (adds.Count == 0 && drafts.Count == 0) return;

        var products = (await _products.ListActiveAsync(ct))
            .Where(p => !CarePlanValidator.IsProductDisallowedOrBanned(p))
            .ToList();

        (string? Type, int? ProductId) Resolve(string? title, string? stepType)
        {
            var found = SprayStepText.FindMentioned(title, products);
            if (found.Count > 0) return ("SPRAY", found.Count == 1 ? found[0].Id : null);
            return (SprayStepText.IsMedicineSpray(title) ? "SPRAY" : stepType, null);
        }

        foreach (var op in adds) (op.StepType, op.ProductId) = Resolve(op.Title, op.StepType);
        foreach (var step in drafts)
        {
            var (type, productId) = Resolve(step.Title, step.StepType);
            step.StepType = type ?? step.StepType;
            step.ProductId = productId;
        }
    }

    private async Task<(CarePlan Plan, CarePlanRevision Revision)> ExecuteCreatePlanOpAsync(
        Guid userId,
        CarePlanOperationDto op,
        string actorType,
        Guid? actorUserId,
        string? traceId,
        string? conversationId,
        Guid? proposalId,
        CancellationToken ct)
    {
        var title = (op.Title ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(title) || title.Length > 120)
        {
            throw new CarePlanValidationException(
                "Tên kế hoạch không được để trống và tối đa 120 ký tự.",
                statusCode: 422,
                field: "title");
        }

        await _validator.ValidatePlanLimitAsync(userId, ct);

        var diseaseCode = TrimToNull(op.DiseaseCode, 100);
        var plantId = op.PlantId;
        if (!plantId.HasValue && diseaseCode != null)
        {
            var matched = await _diseases.GetActiveAsync(diseaseCode, ct);
            if (matched != null) plantId = matched.PlantId;
        }

        await _validator.ValidatePlantAndDiseaseAsync(plantId, diseaseCode, ct);

        var incomingSteps = op.Steps ?? new List<CreateCarePlanStepRequest>();
        CarePlanValidator.ValidateStepLimit(0, incomingSteps.Count);

        var plan = new CarePlan
        {
            UserId = userId,
            Title = title,
            PlantId = plantId,
            DiseaseCode = diseaseCode,
            Location = TrimToNull(op.Location, 120),
            HarvestDate = op.HarvestDate,
            Status = "ACTIVE",
            Notes = TrimToNull(op.Notes, 1000),
            LastConversationId = TrimToNull(conversationId, 100)
        };

        var order = 1;
        foreach (var stepReq in incomingSteps)
        {
            var step = await BuildValidatedStepAsync(plan, stepReq, order++, ct);
            plan.Steps.Add(step);
        }

        _plans.Add(plan);
        var rev = new CarePlanRevision
        {
            CarePlanId = plan.Id,
            UserId = userId,
            ActorType = actorType,
            ActorUserId = actorUserId,
            Action = "CREATE_PLAN",
            BeforeJson = null,
            AfterJson = SerializePlanSnapshot(plan),
            Summary = $"Tạo kế hoạch \"{plan.Title}\"",
            TraceId = traceId,
            ConversationId = conversationId,
            ProposalId = proposalId
        };
        _revisions.Add(rev);
        return (plan, rev);
    }

    private async Task<(CarePlanRevision Revision, string Summary)> ExecuteSingleOperationAsync(
        Guid userId,
        CarePlan plan,
        CarePlanOperationDto op,
        string actorType,
        Guid? actorUserId,
        string? traceId,
        string? conversationId,
        Guid? proposalId,
        string? idempotencyKey,
        CancellationToken ct)
    {
        var opCode = (op.Op ?? string.Empty).Trim().ToLowerInvariant();
        switch (opCode)
        {
            case "update_plan":
            {
                var beforeJson = SerializePlanSnapshot(plan);
                var changedParts = new List<string>();

                if (op.Title != null)
                {
                    var title = op.Title.Trim();
                    if (string.IsNullOrWhiteSpace(title) || title.Length > 120)
                        throw new CarePlanValidationException("Tên kế hoạch không được để trống và tối đa 120 ký tự.", 422, "title");
                    plan.Title = title;
                    changedParts.Add($"đổi tên thành \"{title}\"");
                }
                if (op.ClearPlantId) { plan.PlantId = null; changedParts.Add("bỏ loài cây"); }
                else if (op.PlantId.HasValue) { plan.PlantId = op.PlantId.Value; changedParts.Add("loài cây"); }

                if (op.ClearDiseaseCode) { plan.DiseaseCode = null; changedParts.Add("bỏ mã bệnh"); }
                else if (op.DiseaseCode != null) { plan.DiseaseCode = TrimToNull(op.DiseaseCode, 100); changedParts.Add("bệnh"); }

                if (op.ClearLocation) { plan.Location = null; changedParts.Add("xóa địa điểm"); }
                else if (op.Location != null) { plan.Location = TrimToNull(op.Location, 120); changedParts.Add($"địa điểm \"{plan.Location}\""); }

                if (op.Notes != null) { plan.Notes = TrimToNull(op.Notes, 1000); changedParts.Add("ghi chú"); }

                if (!string.IsNullOrWhiteSpace(op.Status))
                {
                    plan.Status = CarePlanValidator.NormalizePlanStatus(op.Status);
                    changedParts.Add($"trạng thái {plan.Status}");
                }

                await _validator.ValidatePlantAndDiseaseAsync(plan.PlantId, plan.DiseaseCode, ct);

                if (op.ClearHarvestDate)
                {
                    plan.HarvestDate = null;
                    changedParts.Add("bỏ ngày thu hoạch");
                }
                else if (op.HarvestDate.HasValue)
                {
                    await _validator.ValidateHarvestDateChangeAsync(plan, op.HarvestDate.Value, ct);
                    plan.HarvestDate = op.HarvestDate.Value;
                    changedParts.Add($"ngày thu hoạch {op.HarvestDate.Value:dd/MM/yyyy}");
                }

                var summaryText = changedParts.Count > 0
                    ? $"Cập nhật {string.Join(", ", changedParts)}"
                    : $"Cập nhật kế hoạch \"{plan.Title}\"";

                var rev = new CarePlanRevision
                {
                    CarePlanId = plan.Id,
                    UserId = userId,
                    ActorType = actorType,
                    ActorUserId = actorUserId,
                    Action = "UPDATE_PLAN",
                    BeforeJson = beforeJson,
                    AfterJson = SerializePlanSnapshot(plan),
                    Summary = summaryText,
                    TraceId = traceId,
                    ConversationId = conversationId,
                    ProposalId = proposalId,
                    IdempotencyKey = idempotencyKey
                };
                _revisions.Add(rev);
                return (rev, summaryText);
            }
            case "delete_plan":
            {
                var beforeJson = SerializePlanSnapshot(plan);
                plan.IsDeleted = true;
                var summaryText = $"Xóa kế hoạch \"{plan.Title}\"";
                var rev = new CarePlanRevision
                {
                    CarePlanId = plan.Id,
                    UserId = userId,
                    ActorType = actorType,
                    ActorUserId = actorUserId,
                    Action = "DELETE_PLAN",
                    BeforeJson = beforeJson,
                    AfterJson = SerializePlanSnapshot(plan),
                    Summary = summaryText,
                    TraceId = traceId,
                    ConversationId = conversationId,
                    ProposalId = proposalId,
                    IdempotencyKey = idempotencyKey
                };
                _revisions.Add(rev);
                return (rev, summaryText);
            }
            case "add_step":
            {
                var activeSteps = plan.Steps.Where(s => !s.IsDeleted).ToList();
                CarePlanValidator.ValidateStepLimit(activeSteps.Count, 1);
                var nextOrder = activeSteps.Count > 0 ? activeSteps.Max(s => s.StepOrder) + 1 : 1;

                var stepReq = new CreateCarePlanStepRequest
                {
                    StepOrder = op.StepOrder,
                    StepType = op.StepType ?? "CULTURAL",
                    Title = op.Title ?? string.Empty,
                    ScheduledDate = op.ScheduledDate,
                    ProductId = op.ProductId,
                    DosageText = op.DosageText,
                    TimeOfDay = op.TimeOfDay,
                    Status = op.Status ?? "TODO",
                    Notes = op.Notes
                };

                var step = await BuildValidatedStepAsync(plan, stepReq, nextOrder, ct);
                plan.Steps.Add(step);
                _plans.AddStep(step);

                var stepTypeVi = step.StepType switch
                {
                    "SPRAY" => "Phun thuốc",
                    "FERTILIZE" => "Bón phân",
                    "CULTURAL" => "Canh tác",
                    "RECHECK" => "Kiểm tra lại",
                    "HARVEST" => "Thu hoạch",
                    "NOTE" => "Ghi chú",
                    _ => step.StepType
                };
                var summaryText = $"Thêm bước \"{step.Title}\" ({stepTypeVi})";
                var rev = new CarePlanRevision
                {
                    CarePlanId = plan.Id,
                    StepId = step.Id,
                    UserId = userId,
                    ActorType = actorType,
                    ActorUserId = actorUserId,
                    Action = "ADD_STEP",
                    BeforeJson = null,
                    AfterJson = SerializeStepSnapshot(step),
                    Summary = summaryText,
                    TraceId = traceId,
                    ConversationId = conversationId,
                    ProposalId = proposalId,
                    IdempotencyKey = idempotencyKey
                };
                _revisions.Add(rev);
                return (rev, summaryText);
            }
            case "update_step":
            {
                if (!op.StepId.HasValue)
                    throw new CarePlanValidationException("Thiếu step_id cho thao tác update_step.", 422, "step_id");
                var step = plan.Steps.FirstOrDefault(s => !s.IsDeleted && s.Id == op.StepId.Value)
                    ?? throw new CarePlanValidationException("Không tìm thấy bước cần cập nhật.", 422, "step_id");

                var beforeJson = SerializeStepSnapshot(step);

                var previousDate = step.ScheduledDate;
                var previousStatus = step.Status;
                var previousProductId = step.ProductId;
                var nextTitle = op.Title != null ? op.Title.Trim() : step.Title;
                if (string.IsNullOrWhiteSpace(nextTitle) || nextTitle.Length > 200)
                    throw new CarePlanValidationException("Tên bước không được để trống và tối đa 200 ký tự.", 422, "title");

                var nextType = op.StepType != null ? CarePlanValidator.NormalizeStepType(op.StepType) : step.StepType;
                var nextStatus = op.Status != null ? CarePlanValidator.NormalizeStepStatus(op.Status) : step.Status;
                var nextDate = op.ClearScheduledDate ? null : (op.ScheduledDate ?? step.ScheduledDate);
                var nextProductId = op.ClearProductId ? null : (op.ProductId ?? step.ProductId);

                if (!IsProductStepType(nextType) && op.StepType != null && !op.ProductId.HasValue)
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
                if (op.StepOrder.HasValue) step.StepOrder = Math.Max(1, op.StepOrder.Value);
                if (op.ClearTimeOfDay) step.TimeOfDay = null;
                else if (op.TimeOfDay != null) step.TimeOfDay = CarePlanValidator.NormalizeTimeOfDay(op.TimeOfDay);
                if (op.DosageText != null) step.DosageText = TrimToNull(op.DosageText, 300);
                // Đổi sang thuốc khác mà không gửi liều: liều đang ghi là của thuốc cũ, để trống còn hơn sai liều
                else if (nextProductId != previousProductId) step.DosageText = null;
                if (op.Notes != null) step.Notes = TrimToNull(op.Notes, 500);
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
                step.UpdatedAt = DateTime.UtcNow;

                var summaryText = DescribeStepUpdate(step, previousDate, previousStatus);
                var rev = new CarePlanRevision
                {
                    CarePlanId = plan.Id,
                    StepId = step.Id,
                    UserId = userId,
                    ActorType = actorType,
                    ActorUserId = actorUserId,
                    Action = "UPDATE_STEP",
                    BeforeJson = beforeJson,
                    AfterJson = SerializeStepSnapshot(step),
                    Summary = summaryText,
                    TraceId = traceId,
                    ConversationId = conversationId,
                    ProposalId = proposalId,
                    IdempotencyKey = idempotencyKey
                };
                _revisions.Add(rev);
                return (rev, summaryText);
            }
            case "delete_step":
            {
                if (!op.StepId.HasValue)
                    throw new CarePlanValidationException("Thiếu step_id cho thao tác delete_step.", 422, "step_id");
                var step = plan.Steps.FirstOrDefault(s => !s.IsDeleted && s.Id == op.StepId.Value)
                    ?? throw new CarePlanValidationException("Không tìm thấy bước cần xóa.", 422, "step_id");

                var beforeJson = SerializeStepSnapshot(step);
                step.IsDeleted = true;
                step.UpdatedAt = DateTime.UtcNow;

                var summaryText = $"Xóa bước \"{step.Title}\"";
                var rev = new CarePlanRevision
                {
                    CarePlanId = plan.Id,
                    StepId = step.Id,
                    UserId = userId,
                    ActorType = actorType,
                    ActorUserId = actorUserId,
                    Action = "DELETE_STEP",
                    BeforeJson = beforeJson,
                    AfterJson = SerializeStepSnapshot(step),
                    Summary = summaryText,
                    TraceId = traceId,
                    ConversationId = conversationId,
                    ProposalId = proposalId,
                    IdempotencyKey = idempotencyKey
                };
                _revisions.Add(rev);
                return (rev, summaryText);
            }
            default:
                throw new CarePlanValidationException($"Loại thao tác '{op.Op}' không được hỗ trợ.", 422, "op");
        }
    }

    /// <summary>Câu tóm tắt cho nông dân đọc: nói rõ dời sang ngày nào, không lộ mã trạng thái.</summary>
    private static string DescribeStepUpdate(CarePlanStep step, DateOnly? previousDate, string previousStatus, string? previousTitle = null)
    {
        var changes = new List<string>();
        if (step.ScheduledDate != previousDate)
        {
            // Bác Tư (UAT 20/12): nhiều dòng giống hệt nhau thì không biết hoàn tác dòng nào, nên ghi cả ngày cũ
            changes.Add(step.ScheduledDate.HasValue
                ? (previousDate.HasValue ? $"dời từ {previousDate.Value:dd/MM/yyyy} sang {step.ScheduledDate.Value:dd/MM/yyyy}" : $"ngày {step.ScheduledDate.Value:dd/MM/yyyy}")
                : "bỏ ngày làm");
        }
        if (!string.Equals(step.Status, previousStatus, StringComparison.OrdinalIgnoreCase))
        {
            changes.Add(step.Status switch { "DONE" => "đã làm xong", "SKIPPED" => "bỏ qua", _ => "chưa làm" });
        }
        if (previousTitle != null && !string.Equals(previousTitle, step.Title, StringComparison.Ordinal))
        {
            // Cột Summary tối đa 500 ký tự, tên bước tối đa 200
            changes.Add($"đổi tên từ \"{(previousTitle.Length > 80 ? previousTitle[..80] + "…" : previousTitle)}\"");
        }
        return $"Cập nhật bước \"{step.Title}\"" + (changes.Count > 0 ? $": {string.Join(", ", changes)}" : string.Empty);
    }

    /// <summary>
    /// Mô phỏng kiểm tra thử toàn bộ operations bằng CarePlanValidator mà không ghi DB,
    /// trả về ngày cuối được phun dự kiến (nếu tính được) để hiện trong thẻ đề xuất.
    /// </summary>
    private async Task<DateOnly?> DryRunValidateOperationsAsync(
        Guid userId,
        CarePlan? sourcePlan,
        List<CarePlanOperationDto> ops,
        CancellationToken ct)
    {
        CarePlan? simPlan = sourcePlan == null
            ? null
            : new CarePlan
            {
                Id = sourcePlan.Id,
                UserId = sourcePlan.UserId,
                Title = sourcePlan.Title,
                PlantId = sourcePlan.PlantId,
                DiseaseCode = sourcePlan.DiseaseCode,
                Location = sourcePlan.Location,
                HarvestDate = sourcePlan.HarvestDate,
                Status = sourcePlan.Status,
                Notes = sourcePlan.Notes,
                Steps = sourcePlan.Steps
                    .Where(s => !s.IsDeleted)
                    .Select(s => new CarePlanStep
                    {
                        Id = s.Id,
                        CarePlanId = s.CarePlanId,
                        StepOrder = s.StepOrder,
                        StepType = s.StepType,
                        Title = s.Title,
                        ScheduledDate = s.ScheduledDate,
                        ProductId = s.ProductId,
                        DosageText = s.DosageText,
                        Status = s.Status,
                        Notes = s.Notes,
                        IsDeleted = false
                    })
                    .ToList()
            };

        var scheduleTargets = new List<Guid>();
        foreach (var op in ops)
        {
            var opCode = (op.Op ?? string.Empty).Trim().ToLowerInvariant();
            switch (opCode)
            {
                case "create_plan":
                {
                    var title = (op.Title ?? string.Empty).Trim();
                    if (string.IsNullOrWhiteSpace(title) || title.Length > 120)
                        throw new CarePlanValidationException("Tên kế hoạch không được để trống và tối đa 120 ký tự.", 422, "title");
                    await _validator.ValidatePlanLimitAsync(userId, ct);
                    var diseaseCode = TrimToNull(op.DiseaseCode, 100);
                    await _validator.ValidatePlantAndDiseaseAsync(op.PlantId, diseaseCode, ct);

                    var incomingSteps = op.Steps ?? new List<CreateCarePlanStepRequest>();
                    CarePlanValidator.ValidateStepLimit(0, incomingSteps.Count);

                    simPlan = new CarePlan
                    {
                        UserId = userId,
                        Title = title,
                        PlantId = op.PlantId,
                        DiseaseCode = diseaseCode,
                        Location = TrimToNull(op.Location, 120),
                        HarvestDate = op.HarvestDate,
                        Status = "ACTIVE",
                        Notes = TrimToNull(op.Notes, 1000)
                    };

                    var idx = 1;
                    foreach (var st in incomingSteps)
                    {
                        var built = await BuildValidatedStepAsync(simPlan, st, idx++, ct);
                        simPlan.Steps.Add(built);
                    }
                    break;
                }
                case "update_plan":
                {
                    if (simPlan == null)
                        throw new CarePlanValidationException("Thiếu kế hoạch mục tiêu để cập nhật.", 422, "care_plan_id");
                    if (op.Title != null && (string.IsNullOrWhiteSpace(op.Title.Trim()) || op.Title.Trim().Length > 120))
                        throw new CarePlanValidationException("Tên kế hoạch không được để trống và tối đa 120 ký tự.", 422, "title");
                    var nextPlantId = op.ClearPlantId ? null : (op.PlantId ?? simPlan.PlantId);
                    var nextDisease = op.ClearDiseaseCode ? null : (op.DiseaseCode != null ? TrimToNull(op.DiseaseCode, 100) : simPlan.DiseaseCode);
                    await _validator.ValidatePlantAndDiseaseAsync(nextPlantId, nextDisease, ct);
                    if (!string.IsNullOrWhiteSpace(op.Status))
                        simPlan.Status = CarePlanValidator.NormalizePlanStatus(op.Status);
                    simPlan.PlantId = nextPlantId;
                    simPlan.DiseaseCode = nextDisease;

                    if (op.ClearHarvestDate)
                    {
                        simPlan.HarvestDate = null;
                    }
                    else if (op.HarvestDate.HasValue)
                    {
                        await _validator.ValidateHarvestDateChangeAsync(simPlan, op.HarvestDate.Value, ct);
                        simPlan.HarvestDate = op.HarvestDate.Value;
                    }
                    break;
                }
                case "delete_plan":
                {
                    if (simPlan == null)
                        throw new CarePlanValidationException("Thiếu kế hoạch mục tiêu để xóa.", 422, "care_plan_id");
                    simPlan.IsDeleted = true;
                    break;
                }
                case "add_step":
                {
                    if (simPlan == null)
                        throw new CarePlanValidationException("Thiếu kế hoạch mục tiêu để thêm bước.", 422, "care_plan_id");
                    var activeCount = simPlan.Steps.Count(s => !s.IsDeleted);
                    CarePlanValidator.ValidateStepLimit(activeCount, 1);
                    var stepReq = new CreateCarePlanStepRequest
                    {
                        StepOrder = op.StepOrder,
                        StepType = op.StepType ?? "CULTURAL",
                        Title = op.Title ?? string.Empty,
                        ScheduledDate = op.ScheduledDate,
                        ProductId = op.ProductId,
                        DosageText = op.DosageText,
                        TimeOfDay = op.TimeOfDay,
                        Status = op.Status ?? "TODO",
                        Notes = op.Notes
                    };
                    var built = await BuildValidatedStepAsync(simPlan, stepReq, activeCount + 1, ct);
                    simPlan.Steps.Add(built);
                    if (TouchesSchedule(op)) scheduleTargets.Add(built.Id);
                    break;
                }
                case "update_step":
                {
                    if (simPlan == null || !op.StepId.HasValue)
                        throw new CarePlanValidationException("Thiếu kế hoạch hoặc step_id cho thao tác update_step.", 422, "step_id");
                    var step = simPlan.Steps.FirstOrDefault(s => !s.IsDeleted && s.Id == op.StepId.Value)
                        ?? throw new CarePlanValidationException("Không tìm thấy bước cần sửa trong kế hoạch.", 422, "step_id");
                    var nextTitle = op.Title != null ? op.Title.Trim() : step.Title;
                    if (string.IsNullOrWhiteSpace(nextTitle) || nextTitle.Length > 200)
                        throw new CarePlanValidationException("Tên bước không được để trống và tối đa 200 ký tự.", 422, "title");
                    var nextType = op.StepType != null ? CarePlanValidator.NormalizeStepType(op.StepType) : step.StepType;
                    var nextStatus = op.Status != null ? CarePlanValidator.NormalizeStepStatus(op.Status) : step.Status;
                    var nextDate = op.ClearScheduledDate ? null : (op.ScheduledDate ?? step.ScheduledDate);
                    var nextProductId = op.ClearProductId ? null : (op.ProductId ?? step.ProductId);
                    if (!IsProductStepType(nextType) && op.StepType != null && !op.ProductId.HasValue)
                        nextProductId = null;

                    await _validator.ValidateStepWriteAsync(nextType, nextStatus, simPlan.HarvestDate, nextDate, nextProductId, ct, nextTitle);
                    step.Title = nextTitle;
                    step.StepType = nextType;
                    step.Status = nextStatus;
                    step.ScheduledDate = nextDate;
                    step.ProductId = nextProductId;
                    if (TouchesSchedule(op)) scheduleTargets.Add(step.Id);
                    break;
                }
                case "delete_step":
                {
                    if (simPlan == null || !op.StepId.HasValue)
                        throw new CarePlanValidationException("Thiếu step_id cho thao tác delete_step.", 422, "step_id");
                    var step = simPlan.Steps.FirstOrDefault(s => !s.IsDeleted && s.Id == op.StepId.Value)
                        ?? throw new CarePlanValidationException("Không tìm thấy bước cần xóa trong kế hoạch.", 422, "step_id");
                    step.IsDeleted = true;
                    break;
                }
                default:
                    throw new CarePlanValidationException($"Loại thao tác '{op.Op}' không được hỗ trợ.", 422, "op");
            }
        }

        // TASK-49: Lavi đề xuất vi phạm khoảng cách / số lần tối đa / ngày bận / trùng lịch phun → 422
        if (simPlan != null && !simPlan.IsDeleted && scheduleTargets.Count > 0)
        {
            await EnsureAgentScheduleRulesAsync(userId, simPlan, scheduleTargets, ct);
        }

        if (simPlan == null || simPlan.IsDeleted || !simPlan.HarvestDate.HasValue)
            return null;

        var sprayProductIds = simPlan.Steps
            .Where(s => !s.IsDeleted
                && string.Equals(s.StepType, "SPRAY", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(s.Status, "SKIPPED", StringComparison.OrdinalIgnoreCase)
                && s.ProductId.HasValue)
            .Select(s => s.ProductId!.Value)
            .Distinct()
            .ToList();

        if (sprayProductIds.Count == 0) return null;

        var productsById = (await _products.GetByIdsIncludingDeletedAsync(sprayProductIds, ct)).ToDictionary(p => p.Id);

        var (_, _, lastSafe, _, _) = CarePlanValidator.ComputeDerivedMetrics(
            simPlan,
            productsById,
            CarePlanValidator.TodayVn());
        return lastSafe;
    }

    private async Task<CarePlanProposalResponse> MapProposalAsync(CarePlanProposal proposal, CancellationToken ct)
    {
        var ops = JsonSerializer.Deserialize<List<CarePlanOperationDto>>(proposal.Operations, SnapshotJsonOptions)
            ?? new List<CarePlanOperationDto>();

        string? planTitle = null;
        if (proposal.CarePlanId.HasValue)
        {
            planTitle = await _plans.GetTitleAsync(proposal.CarePlanId.Value, ct);
        }
        else
        {
            planTitle = ops.FirstOrDefault(o => string.Equals(o.Op, "create_plan", StringComparison.OrdinalIgnoreCase))?.Title;
        }

        var effectiveStatus = proposal.Status == "PENDING" && proposal.ExpiresAt <= DateTime.UtcNow
            ? "EXPIRED"
            : proposal.Status;

        return new CarePlanProposalResponse
        {
            Id = proposal.Id,
            CarePlanId = proposal.CarePlanId,
            CarePlanTitle = planTitle,
            ConversationId = proposal.ConversationId,
            TraceId = proposal.TraceId,
            Operations = ops,
            Summary = proposal.Summary,
            Status = effectiveStatus,
            FailureReason = proposal.FailureReason,
            BasePlanXmin = proposal.BasePlanXmin,
            ExpiresAt = proposal.ExpiresAt,
            CreatedAt = proposal.CreatedAt,
            ResolvedAt = proposal.ResolvedAt
        };
    }
}
