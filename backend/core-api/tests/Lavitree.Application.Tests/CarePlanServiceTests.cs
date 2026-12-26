using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Tests;

/// <summary>Kiểm nghiệp vụ kế hoạch chăm vườn với repository giả lập (không cần CSDL).</summary>
public class CarePlanServiceTests
{
    private const int Fungicide = 1;
    private const int Forbidden = 2;

    private static readonly DateOnly Today = CarePlanValidator.TodayVn();

    private readonly Guid _userId = Guid.NewGuid();
    private readonly FakePlans _plans = new();
    private readonly FakeRevisions _revisions = new();
    private readonly FakeProposals _proposals = new();
    private readonly FakeProducts _products = new();
    private readonly FakeUnitOfWork _unitOfWork = new();

    private CarePlanService CreateService()
    {
        var diseases = new FakeDiseases();
        var plants = new FakePlants();
        return new CarePlanService(
            _plans, _revisions, _proposals, new FakeSchedules(), _products, diseases, plants, new FakeDiagnoses(), _unitOfWork,
            new CarePlanValidator(_plans, _products, diseases, plants), new FakeWeather());
    }

    private CarePlan ExistingPlan(params CarePlanStep[] steps)
    {
        var plan = new CarePlan
        {
            UserId = _userId, Title = "Cà chua", HarvestDate = Today.AddDays(30), RowVersion = 5, Steps = steps.ToList()
        };
        _plans.Items.Add(plan);
        return plan;
    }

    private static CreateCarePlanStepRequest Spray(int days, int productId = Fungicide) =>
        new() { StepType = "SPRAY", Title = "Phun", ScheduledDate = Today.AddDays(days), ProductId = productId };

    private static CarePlanOperationDto SprayOperation(int days) =>
        new() { Op = "add_step", StepType = "SPRAY", Title = "Phun", ScheduledDate = Today.AddDays(days), ProductId = Fungicide };

    private Task<CarePlanProposalResponse?> Propose(CarePlan plan, params CarePlanOperationDto[] operations) =>
        CreateService().CreateProposalAsync(
            _userId,
            new CreateCarePlanProposalRequest { CarePlanId = plan.Id, Operations = operations.ToList(), Summary = "Đề xuất" },
            CancellationToken.None);

    [Fact]
    public async Task Create_infers_plant_from_disease_and_records_revision()
    {
        var created = await CreateService().CreateAsync(
            _userId, new CreateCarePlanRequest { Title = " Vườn 1 ", DiseaseCode = FakeDiseases.Code }, CancellationToken.None);

        Assert.Equal("Vườn 1", created.Title);
        Assert.Equal(3, created.PlantId);
        Assert.Equal("CREATE_PLAN", Assert.Single(_revisions.Items).Action);
        Assert.Equal(1, _unitOfWork.Saves);
    }

    [Theory]
    [InlineData(24, Fungicide, "scheduled_date")]
    [InlineData(5, Forbidden, "product_id")]
    [InlineData(5, 99, "product_id")]
    public async Task Unsafe_spray_step_is_rejected_and_not_saved(int days, int productId, string field)
    {
        var plan = ExistingPlan();

        var error = await Assert.ThrowsAsync<CarePlanValidationException>(
            () => CreateService().AddStepAsync(_userId, plan.Id, Spray(days, productId), CancellationToken.None));

        Assert.Equal(422, error.StatusCode);
        Assert.Equal(field, error.Field);
        Assert.Empty(plan.Steps);
        Assert.Equal(0, _unitOfWork.Saves);
    }

    [Fact]
    public async Task Update_step_history_says_what_changed()
    {
        var step = new CarePlanStep { Title = "Kiểm tra lá", StepType = "RECHECK", Status = "TODO", ScheduledDate = Today };
        var plan = ExistingPlan(step);

        await CreateService().UpdateStepAsync(
            _userId, plan.Id, step.Id, new UpdateCarePlanStepRequest { ScheduledDate = Today.AddDays(2) }, CancellationToken.None);
        await CreateService().UpdateStepAsync(
            _userId, plan.Id, step.Id, new UpdateCarePlanStepRequest { Status = "DONE" }, CancellationToken.None);

        Assert.Equal($"Cập nhật bước \"Kiểm tra lá\": dời từ {Today:dd/MM/yyyy} sang {Today.AddDays(2):dd/MM/yyyy}", _revisions.Items[0].Summary);
        Assert.Equal("Cập nhật bước \"Kiểm tra lá\": đã làm xong", _revisions.Items[1].Summary);
    }

    [Theory]
    [InlineData("SPRAY", "Xit Daconil")]
    [InlineData("SPRAY", "Phun phòng mốc sương")]
    [InlineData("NOTE", "Phun Ridomil lần 2")]
    public async Task Spray_without_chosen_medicine_is_blocked_near_harvest(string type, string title)
    {
        var plan = ExistingPlan();
        _products.Rename(Fungicide, "Ridomil Gold 68WG");

        var error = await Assert.ThrowsAsync<CarePlanValidationException>(() => CreateService().AddStepAsync(
            _userId, plan.Id,
            new CreateCarePlanStepRequest { StepType = type, Title = title, ScheduledDate = Today.AddDays(29) },
            CancellationToken.None));

        Assert.Equal(422, error.StatusCode);
        Assert.NotNull(error.LastSafeSprayDate);
        Assert.Empty(plan.Steps);
    }

    [Theory]
    [InlineData("SPRAY", "Phun Ridomil", 5)]
    [InlineData("NOTE", "Ngừng phun thuốc, chờ hết thời gian cách ly", 29)]
    [InlineData("CULTURAL", "Phun nước rửa lá", 29)]
    [InlineData("RECHECK", "Xem lá sau khi phun Ridomil", 29)]
    public async Task Harmless_or_early_steps_are_still_accepted(string type, string title, int days)
    {
        var plan = ExistingPlan();
        _products.Rename(Fungicide, "Ridomil Gold 68WG");

        await CreateService().AddStepAsync(
            _userId, plan.Id, new CreateCarePlanStepRequest { StepType = type, Title = title, ScheduledDate = Today.AddDays(days) }, CancellationToken.None);

        Assert.Equal(1, _unitOfWork.Saves);
    }

    [Fact]
    public async Task Harvest_cannot_move_before_a_spray_saved_as_note()
    {
        var plan = ExistingPlan(new CarePlanStep { Title = "Phun Ridomil lần 2", StepType = "NOTE", Status = "TODO", ScheduledDate = Today.AddDays(13) });
        _products.Rename(Fungicide, "Ridomil Gold 68WG");

        var error = await Assert.ThrowsAsync<CarePlanValidationException>(() => CreateService().UpdateAsync(
            _userId, plan.Id, new UpdateCarePlanRequest { HarvestDate = Today.AddDays(16) }, CancellationToken.None));

        Assert.Equal("Phun Ridomil lần 2", Assert.Single(error.ConflictingSteps!).Title);
        Assert.Equal(Today.AddDays(30), plan.HarvestDate);
    }

    [Fact]
    public async Task Agent_spray_written_as_note_becomes_a_spray_step_with_the_medicine()
    {
        var plan = ExistingPlan();
        _products.Rename(Fungicide, "Ridomil Gold 68WG");

        var proposal = await Propose(plan, new CarePlanOperationDto
        {
            Op = "add_step", StepType = "NOTE", Title = "Phun Ridomil lần 1", ScheduledDate = Today.AddDays(3)
        });

        var op = Assert.Single(proposal!.Operations);
        Assert.Equal("SPRAY", op.StepType);
        Assert.Equal(Fungicide, op.ProductId);
    }

    [Fact]
    public async Task Newer_card_replaces_the_older_one_only_when_it_covers_everything()
    {
        var plan = ExistingPlan();
        CarePlanOperationDto Harvest(int days) => new() { Op = "update_plan", HarvestDate = Today.AddDays(days) };
        CarePlanOperationDto Check() => new() { Op = "add_step", StepType = "RECHECK", Title = "Kiểm tra lá", ScheduledDate = Today.AddDays(1) };
        Task<CarePlanProposalResponse?> Send(params CarePlanOperationDto[] ops) => CreateService().CreateProposalAsync(
            _userId,
            new CreateCarePlanProposalRequest { CarePlanId = plan.Id, ConversationId = "c1", Operations = ops.ToList(), Summary = "Đề xuất" },
            CancellationToken.None);

        var first = await Send(Harvest(20));
        var second = await Send(Harvest(21), Check());
        var third = await Send(Harvest(22));

        Assert.Equal(first!.Id, Assert.Single(second!.SupersededProposalIds));
        Assert.Empty(third!.SupersededProposalIds);
        Assert.Equal(new[] { "DISMISSED", "PENDING", "PENDING" }, _proposals.Items.Select(p => p.Status));
    }

    [Theory]
    [InlineData("Phun phòng mốc sương chiều 23/12", "Phun phòng mốc sương chiều 26/12")]
    [InlineData("Làm ngày 23/12/2026, xem lại 30/12", "Làm ngày 26/12/2026, xem lại 30/12")]
    [InlineData("Dời từ ngày 23/12 vì mưa", "Dời từ ngày 23/12 vì mưa")]
    [InlineData("Pha tỉ lệ 123/12", "Pha tỉ lệ 123/12")]
    public void Dates_written_in_a_note_follow_the_step(string note, string expected) =>
        Assert.Equal(expected, StepDateText.Shift(note, new DateOnly(2026, 12, 23), new DateOnly(2026, 12, 26)));

    [Fact]
    public async Task Moving_a_step_updates_the_old_date_in_its_note()
    {
        var step = new CarePlanStep { Title = "Kiểm tra lá", StepType = "RECHECK", Status = "TODO", ScheduledDate = Today, Notes = $"Chiều {Today:dd/MM}" };
        var plan = ExistingPlan(step);

        await CreateService().UpdateStepAsync(
            _userId, plan.Id, step.Id, new UpdateCarePlanStepRequest { ScheduledDate = Today.AddDays(2) }, CancellationToken.None);

        Assert.Equal($"Chiều {Today.AddDays(2):dd/MM}", step.Notes);
    }

    [Theory]
    [InlineData(99, Fungicide, null, null)]
    [InlineData(99, Fungicide, "20 g / bình 16 lít", "20 g / bình 16 lít")]
    [InlineData(Fungicide, Fungicide, null, "50 g / bình 16 lít")]
    [InlineData(Fungicide, null, null, "50 g / bình 16 lít")]
    public async Task Another_medicine_never_keeps_the_old_dose(int oldProduct, int? productId, string? dose, string? expected)
    {
        var step = new CarePlanStep { Title = "Phun", StepType = "SPRAY", Status = "TODO", ScheduledDate = Today, ProductId = oldProduct, DosageText = "50 g / bình 16 lít" };
        var plan = ExistingPlan(step);

        await CreateService().UpdateStepAsync(
            _userId, plan.Id, step.Id, new UpdateCarePlanStepRequest { ProductId = productId, DosageText = dose }, CancellationToken.None);

        Assert.Equal(expected, step.DosageText);
    }

    [Fact]
    public async Task Deleted_step_can_be_restored_after_a_later_change()
    {
        var step = new CarePlanStep { Title = "Kiểm tra lá", StepType = "RECHECK", Status = "TODO", ScheduledDate = Today };
        var plan = ExistingPlan(step);
        var service = CreateService();
        await service.DeleteStepAsync(_userId, plan.Id, step.Id, CancellationToken.None);
        var deletion = _revisions.Items.Last();
        await service.UpdateAsync(_userId, plan.Id, new UpdateCarePlanRequest { HarvestDate = Today.AddDays(25) }, CancellationToken.None);

        await service.UndoRevisionAsync(_userId, plan.Id, deletion.Id, CancellationToken.None);

        Assert.False(step.IsDeleted);
        Assert.Equal(Today.AddDays(25), plan.HarvestDate);
    }

    [Fact]
    public async Task Plan_of_another_user_is_not_found()
    {
        var plan = ExistingPlan();
        var other = Guid.NewGuid();
        var service = CreateService();

        Assert.Null(await service.GetByIdForUserAsync(other, plan.Id, CancellationToken.None));
        Assert.Null(await service.AddStepAsync(other, plan.Id, Spray(5), CancellationToken.None));
        Assert.False(await service.SoftDeleteAsync(other, plan.Id, CancellationToken.None));
        Assert.Equal(0, _unitOfWork.Saves);
    }

    private Task<CarePlanProposalResponse?> ProposeNewPlan(string? plantName, string? diseaseCode) =>
        CreateService().CreateProposalAsync(
            _userId,
            new CreateCarePlanProposalRequest
            {
                Operations = new() { new() { Op = "create_plan", Title = "Vườn 1", PlantName = plantName, DiseaseCode = diseaseCode } },
                Summary = "Đề xuất"
            },
            CancellationToken.None);

    [Theory]
    [InlineData("ca chua", null)]
    [InlineData(null, FakeDiseases.Code)]
    public async Task Agent_plan_resolves_plant_from_name_or_disease(string? plantName, string? diseaseCode)
    {
        var proposal = await ProposeNewPlan(plantName, diseaseCode);

        var operation = Assert.Single(proposal!.Operations);
        Assert.Equal(3, operation.PlantId);
        Assert.Equal("Cà chua", operation.PlantName);
        Assert.Equal(diseaseCode == null ? null : "Mốc sương", operation.DiseaseNameVi);
    }

    [Theory]
    [InlineData("Sầu riêng", null, "PLANT_NOT_FOUND")]
    [InlineData("Khoai tây", FakeDiseases.Code, "DISEASE_NOT_FOUND")]
    public async Task Agent_plan_with_unknown_plant_or_mismatched_disease_is_rejected(string plantName, string? diseaseCode, string errorCode)
    {
        var error = await Assert.ThrowsAsync<CarePlanValidationException>(() => ProposeNewPlan(plantName, diseaseCode));

        Assert.Equal(422, error.StatusCode);
        Assert.Equal(errorCode, error.ErrorCode);
        Assert.Empty(_proposals.Items);
    }

    [Fact]
    public async Task Agent_cannot_write_spray_step_without_proposal()
    {
        var plan = ExistingPlan();

        var error = await Assert.ThrowsAsync<CarePlanValidationException>(() => CreateService().ApplyAgentDirectEditsAsync(
            _userId, plan.Id, new AgentCarePlanEditRequest { Operations = new() { SprayOperation(5) } }, CancellationToken.None));

        Assert.Equal(403, error.StatusCode);
        Assert.Equal("PROPOSAL_REQUIRED", error.ErrorCode);
        Assert.Empty(plan.Steps);
    }

    [Fact]
    public async Task Creating_proposal_does_not_change_plan()
    {
        var plan = ExistingPlan();

        var proposal = await Propose(plan, SprayOperation(5));

        Assert.Equal("PENDING", proposal!.Status);
        Assert.Equal(5u, proposal.BasePlanXmin);
        Assert.Empty(plan.Steps);
        Assert.Empty(_revisions.Items);
    }

    [Fact]
    public async Task Applying_proposal_commits_steps_and_links_revisions()
    {
        var plan = ExistingPlan();
        var proposal = await Propose(plan, SprayOperation(5), SprayOperation(15));

        var result = await CreateService().ApplyProposalAsync(_userId, proposal!.Id, CancellationToken.None);

        Assert.Equal("APPLIED", result!.Proposal.Status);
        Assert.Equal(2, plan.Steps.Count);
        Assert.All(_revisions.Items, r => Assert.Equal(proposal.Id, r.ProposalId));
        Assert.Equal((1, 0), (_unitOfWork.Commits, _unitOfWork.Rollbacks));
    }

    [Fact]
    public async Task Proposal_is_refused_when_plan_changed_after_it_was_made()
    {
        var plan = ExistingPlan();
        var proposal = await Propose(plan, SprayOperation(5));
        plan.RowVersion = 6;

        var error = await Assert.ThrowsAsync<CarePlanValidationException>(
            () => CreateService().ApplyProposalAsync(_userId, proposal!.Id, CancellationToken.None));

        Assert.Equal("PLAN_CONFLICT", error.ErrorCode);
        Assert.Empty(plan.Steps);
    }

    [Fact]
    public async Task Proposal_that_became_unsafe_is_rolled_back_and_marked_failed()
    {
        var plan = ExistingPlan();
        var proposal = await Propose(plan, SprayOperation(5));
        _products.Items[0].IsAllowed = false;

        await Assert.ThrowsAsync<CarePlanValidationException>(
            () => CreateService().ApplyProposalAsync(_userId, proposal!.Id, CancellationToken.None));

        Assert.Equal((0, 1), (_unitOfWork.Commits, _unitOfWork.Rollbacks));
        Assert.True(_unitOfWork.Discarded);
        Assert.Equal("FAILED", Assert.Single(_proposals.Items).Status);
    }

    [Theory]
    [InlineData("DISMISSED")]
    [InlineData("EXPIRED")]
    [InlineData("FAILED")]
    public async Task Dismissing_a_proposal_that_is_already_gone_is_not_an_error(string status)
    {
        // Web thật 24/12: thẻ cũ bị thẻ mới thay, bấm Bỏ qua thì hiện "Đề xuất đã ở trạng thái DISMISSED."
        var proposal = await Propose(ExistingPlan(), SprayOperation(5));
        _proposals.Items[0].Status = status;

        var result = await CreateService().DismissProposalAsync(_userId, proposal!.Id, CancellationToken.None);

        Assert.Equal(status, result!.Status);
    }

    [Fact]
    public async Task Applied_proposal_cannot_be_dismissed_and_says_so_in_plain_words()
    {
        var proposal = await Propose(ExistingPlan(), SprayOperation(5));
        _proposals.Items[0].Status = "APPLIED";

        var error = await Assert.ThrowsAsync<CarePlanValidationException>(
            () => CreateService().DismissProposalAsync(_userId, proposal!.Id, CancellationToken.None));

        Assert.Equal("PROPOSAL_NOT_PENDING", error.ErrorCode);
        Assert.DoesNotContain("APPLIED", error.Message);
    }

    [Fact]
    public async Task Expired_proposal_cannot_be_applied()
    {
        var proposal = await Propose(ExistingPlan(), SprayOperation(5));
        _proposals.Items[0].ExpiresAt = DateTime.UtcNow.AddMinutes(-1);

        var error = await Assert.ThrowsAsync<CarePlanValidationException>(
            () => CreateService().ApplyProposalAsync(_userId, proposal!.Id, CancellationToken.None));

        Assert.Equal("PROPOSAL_EXPIRED", error.ErrorCode);
        Assert.Equal("EXPIRED", _proposals.Items[0].Status);
    }

    [Fact]
    public async Task Undo_restores_deleted_step_only_once()
    {
        var step = new CarePlanStep { StepType = "NOTE", Title = "Tỉa lá" };
        var plan = ExistingPlan(step);
        await CreateService().DeleteStepAsync(_userId, plan.Id, step.Id, CancellationToken.None);
        Assert.True(step.IsDeleted);
        var revision = _revisions.Items[0];

        var result = await CreateService().UndoRevisionAsync(_userId, plan.Id, revision.Id, CancellationToken.None);

        Assert.Equal(ServiceStatus.Ok, result.Status);
        Assert.False(step.IsDeleted);
        Assert.Equal(_revisions.Items[1].Id, revision.UndoneByRevisionId);
        var error = await Assert.ThrowsAsync<CarePlanValidationException>(
            () => CreateService().UndoRevisionAsync(_userId, plan.Id, revision.Id, CancellationToken.None));
        Assert.Equal("ALREADY_UNDONE", error.ErrorCode);
    }

    [Fact]
    public async Task Undo_of_unknown_revision_is_not_found()
    {
        var result = await CreateService().UndoRevisionAsync(_userId, ExistingPlan().Id, Guid.NewGuid(), CancellationToken.None);

        Assert.Equal(ServiceStatus.NotFound, result.Status);
        Assert.Equal(0, _unitOfWork.Saves);
    }

    [Fact]
    public async Task Schedule_is_only_written_when_it_matches_the_preview()
    {
        var plan = ExistingPlan();
        var service = CreateService();

        var preview = await service.PreviewScheduleAsync(
            _userId, plan.Id, new SchedulePreviewRequest { ProductIds = new() { Fungicide } }, CancellationToken.None);
        Assert.NotEmpty(preview!.Steps);
        Assert.Empty(plan.Steps);

        await Assert.ThrowsAsync<ScheduleStaleException>(() => service.ApplyScheduleAsync(
            _userId, plan.Id, new ScheduleApplyRequest { ProductIds = new() { Fungicide }, Fingerprint = "khác" }, CancellationToken.None));
        Assert.Empty(plan.Steps);

        var applied = await service.ApplyScheduleAsync(
            _userId, plan.Id, new ScheduleApplyRequest { ProductIds = new() { Fungicide }, Fingerprint = preview.Fingerprint }, CancellationToken.None);
        Assert.Equal(preview.Steps.Count, applied!.AddedStepCount);
        Assert.Equal(1, _unitOfWork.Commits);
    }

    [Theory]
    [InlineData(true, 4)]
    [InlineData(false, 2)]
    public async Task New_plan_is_arranged_only_when_the_farmer_named_no_day(bool autoArrange, int sprayDay)
    {
        ExistingPlan(new CarePlanStep { Title = "Phun", StepType = "SPRAY", Status = "TODO", ScheduledDate = Today.AddDays(3) },
            new CarePlanStep { Title = "Phun", StepType = "SPRAY", Status = "TODO", ScheduledDate = Today.AddDays(2) });
        var proposal = await CreateService().CreateProposalAsync(
            _userId,
            new CreateCarePlanProposalRequest
            {
                AutoArrange = autoArrange,
                Operations = new() { new() { Op = "create_plan", Title = "Vườn 1", PlantName = "ca chua", HarvestDate = Today.AddDays(30), Steps = new() { Spray(2) } } },
                Summary = $"Phun ngày {Today.AddDays(2):dd/MM}"
            },
            CancellationToken.None);

        var step = Assert.Single(proposal!.Operations[0].Steps!);
        Assert.Equal(Today.AddDays(sprayDay), step.ScheduledDate);
        Assert.Equal($"Phun ngày {Today.AddDays(sprayDay):dd/MM}", proposal.Summary);
        Assert.Equal(autoArrange, step.Notes?.Contains("trùng lịch phun khác") ?? false);
        Assert.Equal(autoArrange ? 1 : 0, proposal.ScheduleNotes.Count);
        Assert.Equal(
            autoArrange ? $"\"Phun\" xếp vào ngày {Today.AddDays(4):dd/MM/yyyy}. Dời từ {Today.AddDays(2):dd/MM/yyyy} vì trùng lịch phun khác." : null,
            proposal.ScheduleSummary);
    }

    [Fact]
    public async Task New_plan_avoids_days_the_farmer_just_said_are_busy()
    {
        var proposal = await CreateService().CreateProposalAsync(
            _userId,
            new CreateCarePlanProposalRequest
            {
                AutoArrange = true,
                ExtraBusyDates = new() { Today.AddDays(2), Today.AddDays(3) },
                Operations = new() { new() { Op = "create_plan", Title = "Vườn 1", PlantName = "ca chua", HarvestDate = Today.AddDays(40), Steps = new() { Spray(2) } } },
                Summary = "Phun"
            },
            CancellationToken.None);

        Assert.Equal(Today.AddDays(4), proposal!.Operations[0].Steps![0].ScheduledDate);
        Assert.Contains("vì ngày bận", proposal.ScheduleSummary);
    }

    [Fact]
    public async Task Step_moved_for_two_reasons_says_so_in_one_sentence()
    {
        ExistingPlan(new CarePlanStep { Title = "Phun", StepType = "SPRAY", Status = "TODO", ScheduledDate = Today.AddDays(9) });
        var proposal = await CreateService().CreateProposalAsync(
            _userId,
            new CreateCarePlanProposalRequest
            {
                AutoArrange = true,
                Operations = new() { new() { Op = "create_plan", Title = "Vườn 1", PlantName = "ca chua", HarvestDate = Today.AddDays(40), Steps = new() { Spray(2), Spray(5) } } },
                Summary = "Phun"
            },
            CancellationToken.None);

        // Đủ 7 ngày là ngày 9, nhưng ngày 9 vườn khác đã phun
        var second = proposal!.Operations[0].Steps![1];
        Assert.Equal(Today.AddDays(10), second.ScheduledDate);
        Assert.Equal($"Dời từ {Today.AddDays(5):dd/MM/yyyy} vì trùng lịch phun khác, cho đủ khoảng cách theo nhãn.", second.Notes?.Trim());
    }

    private sealed class FakePlans : ICarePlanRepository
    {
        public List<CarePlan> Items { get; } = new();

        private CarePlan? Get(Guid userId, Guid planId, bool includeDeleted = false) =>
            Items.Find(p => p.Id == planId && p.UserId == userId && (includeDeleted || !p.IsDeleted));

        public void Add(CarePlan plan) => Items.Add(plan);

        public void AddStep(CarePlanStep step)
        {
            // EF tự nối bước vào kế hoạch đang theo dõi
            var plan = Items.Single(p => p.Id == step.CarePlanId);
            if (!plan.Steps.Contains(step)) plan.Steps.Add(step);
        }

        public void SetExpectedVersion(CarePlan plan, uint rowVersion) { }
        public Task<List<CarePlan>> GetDetailsByUserAsync(Guid userId, string? status, CancellationToken cancellationToken) =>
            Task.FromResult(Items.Where(p => p.UserId == userId && !p.IsDeleted && (status == null || p.Status == status)).ToList());
        public Task<CarePlan?> GetDetailAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => Task.FromResult(Get(userId, planId));
        public Task<CarePlan?> GetWithStepsAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => Task.FromResult(Get(userId, planId));
        public Task<CarePlan?> FindAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => Task.FromResult(Get(userId, planId));
        public Task<CarePlan?> FindWithStepsAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => Task.FromResult(Get(userId, planId));
        public Task<CarePlan?> FindIncludingDeletedAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => Task.FromResult(Get(userId, planId, true));
        public Task<bool> IsOwnedByAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => Task.FromResult(Get(userId, planId, true) != null);
        public Task<int> CountByUserAsync(Guid userId, CancellationToken cancellationToken) => Task.FromResult(Items.Count(p => p.UserId == userId && !p.IsDeleted));
        public Task<string?> GetTitleAsync(Guid planId, CancellationToken cancellationToken) => Task.FromResult(Items.Find(p => p.Id == planId)?.Title);
        public Task<CarePlan?> GetWithPlantAsync(Guid userId, Guid planId, CancellationToken cancellationToken) => Task.FromResult(Get(userId, planId));
        public Task<List<CarePlan>> GetActiveWithUpcomingSpraysAsync(Guid? userId, DateOnly from, DateOnly until, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<CarePlanStep>> GetActiveStepsByIdsAsync(Guid userId, IReadOnlyCollection<Guid> stepIds, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<CarePlanStep>> GetActiveScheduledStepsAsync(Guid userId, Guid? excludedPlanId, CancellationToken cancellationToken) =>
            Task.FromResult(Items
                .Where(p => p.UserId == userId && !p.IsDeleted && p.Status == "ACTIVE" && p.Id != excludedPlanId)
                .SelectMany(p => p.Steps)
                .Where(s => !s.IsDeleted && s.ScheduledDate.HasValue && s.Status != "SKIPPED")
                .ToList());
    }

    private sealed class FakeRevisions : ICarePlanRevisionRepository
    {
        public List<CarePlanRevision> Items { get; } = new();
        public void Add(CarePlanRevision revision) => Items.Add(revision);
        public Task<CarePlanRevision?> FindAsync(Guid userId, Guid planId, Guid revisionId, CancellationToken cancellationToken) =>
            Task.FromResult(Items.Find(r => r.Id == revisionId && r.CarePlanId == planId && r.UserId == userId));
        public Task<List<CarePlanRevision>> GetLatestAsync(Guid userId, Guid planId, int take, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<CarePlanRevision>> GetByIdempotencyKeyAsync(Guid userId, Guid planId, string idempotencyKey, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<int> CountAgentEditsAsync(Guid userId, string traceId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<bool> HasNewerActiveAsync(CarePlanRevision revision, CancellationToken cancellationToken) =>
            Task.FromResult(Items.Skip(Items.IndexOf(revision) + 1).Any(r => r.UndoneByRevisionId == null && r.Action != "UNDO"));
    }

    private sealed class FakeProposals : ICarePlanProposalRepository
    {
        public List<CarePlanProposal> Items { get; } = new();
        public void Add(CarePlanProposal proposal) => Items.Add(proposal);
        public Task<CarePlanProposal?> FindAsync(Guid userId, Guid proposalId, CancellationToken cancellationToken) =>
            Task.FromResult(Items.Find(p => p.Id == proposalId && p.UserId == userId));
        public Task<CarePlanProposal?> GetByIdempotencyKeyAsync(Guid userId, string idempotencyKey, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<int> CountByTraceAsync(Guid userId, string traceId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<CarePlanProposal>> GetLatestAsync(Guid userId, string? status, DateTime? notExpiredAt, int take, CancellationToken cancellationToken) =>
            Task.FromResult(Items.Where(p => p.UserId == userId && p.Status == status).ToList());
        public CarePlanProposal? FindTracked(Guid proposalId) => Items.Find(p => p.Id == proposalId);
        public Task<List<CarePlanProposal>> FindPendingByTracePrefixAsync(Guid? userId, string tracePrefix, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<CarePlanProposal>> GetPendingByTracePrefixAsync(Guid userId, string tracePrefix, DateTime notExpiredAt, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<string>> GetResolvedIdempotencyKeysAsync(Guid userId, string keyPrefix, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    private sealed class FakeDiagnoses : IDiagnosisRepository
    {
        public Task<List<FarmerDiagnosisRow>> GetFarmerHistoryAsync(Guid userId, int take, CancellationToken cancellationToken) => throw new NotSupportedException();
        public void Add(DiagnosisRecord record) => throw new NotSupportedException();
        public Task<DiagnosisRecord?> FindByIdAsync(Guid id, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<DiagnosisRecord?> FindWithDiseaseAndPlanAsync(Guid id, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<DiagnosisRecord?> GetDetailAsync(Guid id, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<DiagnosisRecord>> GetByCarePlanAsync(Guid userId, Guid carePlanId, CancellationToken cancellationToken) => Task.FromResult(new List<DiagnosisRecord>());
        public Task<Dictionary<Guid, ExpertThread>> GetThreadsWithConclusionsAsync(IReadOnlyCollection<Guid> diagnosisIds, CancellationToken cancellationToken) => Task.FromResult(new Dictionary<Guid, ExpertThread>());
        public Task<int> CountByUserAsync(Guid userId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<DiagnosisRecord>> GetPageByUserAsync(Guid userId, int page, int pageSize, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<List<EscalationItemDto>> GetEscalationsAsync(string? predictedClass, int? expertDiseaseId, string? verdict, Guid? id, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    private sealed class FakeSchedules : ICareScheduleRepository
    {
        public Task<CareSchedulePreference?> GetPreferenceAsync(Guid userId, CancellationToken cancellationToken) => Task.FromResult<CareSchedulePreference?>(null);
        public Task<CareSchedulePreference?> FindPreferenceAsync(Guid userId, CancellationToken cancellationToken) => throw new NotSupportedException();
        public void AddPreference(CareSchedulePreference preference) => throw new NotSupportedException();
        public Task<List<CareScheduleBusyDate>> GetBusyDatesAsync(Guid userId, DateOnly from, CancellationToken cancellationToken) => Task.FromResult(new List<CareScheduleBusyDate>());
        public Task ReplaceBusyDatesAsync(Guid userId, IReadOnlyCollection<CareScheduleBusyDate> busyDates, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    private sealed class FakeProducts : IProductRepository
    {
        public void Rename(int id, string name) => Items.Single(p => p.Id == id).Name = name;

        public List<Product> Items { get; } = new()
        {
            new Product
            {
                Id = Fungicide, Name = "Thuốc thử", PhiDays = 7, RainResistant = true,
                UsageProfile = new UsageProfile { IntervalDays = new NumberRange { Min = 7, Max = 10 }, MaxApplicationsPerSeason = 3 }
            },
            new Product { Id = Forbidden, Name = "Không được phép", PhiDays = 7, IsAllowed = false }
        };

        public Task<List<Product>> ListActiveAsync(CancellationToken cancellationToken) => Task.FromResult(Items.ToList());

        private List<Product> ByIds(IReadOnlyCollection<int> ids) => Items.Where(p => ids.Contains(p.Id)).ToList();
        public Task<Product?> GetActiveAsync(int id, CancellationToken cancellationToken) => Task.FromResult(Items.Find(p => p.Id == id));
        public Task<List<Product>> GetActiveByIdsAsync(IReadOnlyCollection<int> ids, CancellationToken cancellationToken) => Task.FromResult(ByIds(ids));
        public Task<List<Product>> GetByIdsIncludingDeletedAsync(IReadOnlyCollection<int> ids, CancellationToken cancellationToken) => Task.FromResult(ByIds(ids));
        public Task<List<ProductUsageRule>> GetVerifiedUsageRulesAsync(IReadOnlyCollection<int> productIds, CancellationToken cancellationToken) => Task.FromResult(new List<ProductUsageRule>());
        public Task<bool> TryDecreaseStockAsync(int id, int quantity, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task IncreaseStockAsync(int id, int quantity, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    private sealed class FakeDiseases : IDiseaseRepository
    {
        public const string Code = "Tomato___Late_blight";
        public Task<List<Disease>> ListActiveAsync(CancellationToken cancellationToken) =>
            Task.FromResult(new List<Disease> { new() { Id = 7, ClassCode = Code, CommonNameVi = "Mốc sương", PlantId = 3 } });
        public Task<Disease?> GetActiveAsync(string classCode, CancellationToken cancellationToken) =>
            Task.FromResult(classCode == Code ? new Disease { Id = 7, ClassCode = Code, PlantId = 3 } : null);
        public Task<Dictionary<string, string>> GetNamesByClassCodesAsync(IReadOnlyCollection<string> classCodes, CancellationToken cancellationToken) => Task.FromResult(new Dictionary<string, string>());
        public Task<Disease?> GetWithTreatmentAsync(string classCode, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<string?> GetNameByClassCodeAsync(string classCode, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<bool> ExistsAsync(int id, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<string?> GetNameByIdAsync(int id, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    private sealed class FakePlants : IPlantRepository
    {
        public Task<List<PlantOptionDto>> GetOptionsAsync(CancellationToken cancellationToken) =>
            Task.FromResult(new List<PlantOptionDto> { new() { Id = 3, Name = "Cà chua" }, new() { Id = 4, Name = "Khoai tây" } });
        public Task<bool> ExistsAsync(int id, CancellationToken cancellationToken) => Task.FromResult(id == 3);
    }

    private sealed class FakeWeather : IWeatherService
    {
        public Task<WeatherForecastDto> GetWeatherForecastAsync(string location, int forecastHours = 12, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public Task<WeatherSlotsDto> GetForecastSlotsAsync(string location, CancellationToken cancellationToken = default) => throw new NotSupportedException();
    }

    private sealed class FakeUnitOfWork : IUnitOfWork, IUnitOfWorkTransaction
    {
        public int Saves { get; private set; }
        public int Commits { get; private set; }
        public int Rollbacks { get; private set; }
        public bool Discarded { get; private set; }

        public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default) => Task.FromResult(++Saves);
        public Task<IUnitOfWorkTransaction> BeginTransactionAsync(CancellationToken cancellationToken = default) => Task.FromResult<IUnitOfWorkTransaction>(this);
        public void DiscardChanges() => Discarded = true;
        public Task CommitAsync(CancellationToken cancellationToken = default) { Commits++; return Task.CompletedTask; }
        public Task RollbackAsync(CancellationToken cancellationToken = default) { Rollbacks++; return Task.CompletedTask; }
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }
}
