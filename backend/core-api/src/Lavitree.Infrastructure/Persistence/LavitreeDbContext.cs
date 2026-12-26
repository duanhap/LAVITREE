using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using System.Text.Json;
using Lavitree.Domain.Entities;
using Lavitree.Domain.Common;
using System;
using System.Threading;
using System.Threading.Tasks;

namespace Lavitree.Infrastructure.Persistence;

public class LavitreeDbContext : DbContext
{
    public LavitreeDbContext(DbContextOptions<LavitreeDbContext> options) : base(options)
    {
    }

    public DbSet<User> Users => Set<User>();
    public DbSet<PlantCategory> PlantCategories => Set<PlantCategory>();
    public DbSet<Disease> Diseases => Set<Disease>();
    public DbSet<TreatmentPlan> TreatmentPlans => Set<TreatmentPlan>();
    public DbSet<Product> Products => Set<Product>();
    public DbSet<DiseaseProduct> DiseaseProducts => Set<DiseaseProduct>();
    public DbSet<DiagnosisRecord> DiagnosisRecords => Set<DiagnosisRecord>();
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<OrderItem> OrderItems => Set<OrderItem>();
    public DbSet<KnowledgeSource> KnowledgeSources => Set<KnowledgeSource>();
    public DbSet<KnowledgeImage> KnowledgeImages => Set<KnowledgeImage>();
    public DbSet<ProductSuggestion> ProductSuggestions => Set<ProductSuggestion>();
    public DbSet<BannedSubstance> BannedSubstances => Set<BannedSubstance>();
    public DbSet<BannedSubstanceDecision> BannedSubstanceDecisions => Set<BannedSubstanceDecision>();
    public DbSet<ProductUsageRule> ProductUsageRules => Set<ProductUsageRule>();
    public DbSet<HandbookDisease> HandbookDiseases => Set<HandbookDisease>();
    public DbSet<ChatSession> ChatSessions => Set<ChatSession>();
    public DbSet<ChatMessage> ChatMessages => Set<ChatMessage>();
    public DbSet<FarmerProfile> FarmerProfiles => Set<FarmerProfile>();
    public DbSet<ChatPlanApproval> ChatPlanApprovals => Set<ChatPlanApproval>();
    public DbSet<ExpertThread> ExpertThreads => Set<ExpertThread>();
    public DbSet<ExpertThreadMessage> ExpertThreadMessages => Set<ExpertThreadMessage>();
    public DbSet<CarePlan> CarePlans => Set<CarePlan>();
    public DbSet<CarePlanStep> CarePlanSteps => Set<CarePlanStep>();
    public DbSet<CareSchedulePreference> CareSchedulePreferences => Set<CareSchedulePreference>();
    public DbSet<CareScheduleBusyDate> CareScheduleBusyDates => Set<CareScheduleBusyDate>();
    public DbSet<CarePlanRevision> CarePlanRevisions => Set<CarePlanRevision>();
    public DbSet<CarePlanProposal> CarePlanProposals => Set<CarePlanProposal>();

    public DbSet<VisionInferenceLog> VisionInferenceLogs => Set<VisionInferenceLog>();
    public DbSet<AdminActionLog> AdminActionLogs => Set<AdminActionLog>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // Tìm không dấu trong SQL ("moc suong" khớp "mốc sương")
        modelBuilder.HasPostgresExtension("unaccent");

        // loi-code/07: chống tạo trùng đơn khi gửi lại cùng một lần đặt hàng
        modelBuilder.Entity<Order>(entity =>
        {
            entity.Property(e => e.IdempotencyKey).HasMaxLength(100);
            // Giữ chỉ mục theo người dùng cho danh sách đơn (chỉ mục bên dưới có lọc nên không thay được)
            entity.HasIndex(e => e.UserId).HasDatabaseName("IX_Orders_UserId");
            entity.HasIndex(e => new { e.UserId, e.IdempotencyKey })
                .IsUnique()
                .HasFilter("\"IdempotencyKey\" IS NOT NULL")
                .HasDatabaseName("UX_Orders_User_Idempotency");
        });

        // Product configuration (TASK-15 Pha 3)
        modelBuilder.Entity<Product>(entity =>
        {
            entity.Property(e => e.Unit).HasMaxLength(50).HasDefaultValue("Chai");
            entity.Property(e => e.Availability).HasMaxLength(20).HasDefaultValue("IN_STOCK");
            entity.Property(e => e.MedicineType).HasMaxLength(50).HasDefaultValue("Hóa học");
            entity.Property(e => e.InfoSourceUrl).HasMaxLength(500);
            entity.Property(e => e.ActiveIngredient).HasMaxLength(200);
            // Phiếu cách dùng (TASK-18): jsonb, chuyển đổi bằng System.Text.Json, so sánh theo nội dung JSON
            entity.Property(e => e.UsageProfile)
                .HasColumnType("jsonb")
                .HasConversion(
                    v => v == null ? null : JsonSerializer.Serialize(v, (JsonSerializerOptions?)null),
                    v => string.IsNullOrWhiteSpace(v) ? null : JsonSerializer.Deserialize<UsageProfile>(v, (JsonSerializerOptions?)null),
                    new ValueComparer<UsageProfile?>(
                        (a, b) => JsonSerializer.Serialize(a, (JsonSerializerOptions?)null) == JsonSerializer.Serialize(b, (JsonSerializerOptions?)null),
                        v => v == null ? 0 : JsonSerializer.Serialize(v, (JsonSerializerOptions?)null).GetHashCode(),
                        v => v == null ? null : JsonSerializer.Deserialize<UsageProfile>(JsonSerializer.Serialize(v, (JsonSerializerOptions?)null), (JsonSerializerOptions?)null)));
            entity.ToTable(t =>
            {
                // Chỉ vật tư canh tác (lưới, bẫy...) được thiếu PHI; thuốc hóa học/sinh học bắt buộc có PHI
                t.HasCheckConstraint("CK_Products_PhiDays_RequiredForMedicine",
                    "\"PhiDays\" IS NOT NULL OR \"MedicineType\" = 'Vật tư canh tác'");
                t.HasCheckConstraint("CK_Products_Availability",
                    "\"Availability\" IN ('IN_STOCK', 'OUT_OF_STOCK', 'NOT_SOLD')");
            });
        });

        // Danh mục chất cấm (TASK-19): trạng thái tính từ lịch sử quyết định theo văn bản
        modelBuilder.Entity<BannedSubstance>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.CommonName).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Aliases).HasColumnType("text[]");
            entity.Property(e => e.Category).HasMaxLength(20).HasDefaultValue("OTHER");
            entity.HasIndex(e => e.CommonName).IsUnique().HasFilter("\"IsDeleted\" = false");
            entity.ToTable(t => t.HasCheckConstraint("CK_BannedSubstances_Category",
                "\"Category\" IN ('INSECTICIDE', 'FUNGICIDE', 'HERBICIDE', 'RODENTICIDE', 'OTHER')"));
        });
        modelBuilder.Entity<BannedSubstanceDecision>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Action).HasMaxLength(10).IsRequired();
            entity.Property(e => e.LegalDocument).HasMaxLength(200).IsRequired();
            entity.Property(e => e.SourceUrl).HasMaxLength(1000);
            entity.Property(e => e.CreatedBy).HasMaxLength(200);
            entity.HasIndex(e => e.BannedSubstanceId);
            entity.HasOne(d => d.BannedSubstance)
                .WithMany(s => s.Decisions)
                .HasForeignKey(d => d.BannedSubstanceId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.ToTable(t => t.HasCheckConstraint("CK_BannedSubstanceDecisions_Action", "\"Action\" IN ('BAN', 'UNBAN')"));
        });

        // ProductSuggestion configuration (TASK-15 Pha 3)
        modelBuilder.Entity<ProductSuggestion>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.ModelClass).HasMaxLength(100).IsRequired();
            entity.Property(e => e.MentionText).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Kind).HasMaxLength(20).HasDefaultValue("CHEMICAL");
            entity.Property(e => e.Status).HasMaxLength(20).HasDefaultValue("PENDING");
            entity.HasIndex(e => e.ModelClass);
            entity.HasIndex(e => e.Status);

            entity.HasOne(ps => ps.KnowledgeSource)
                .WithMany(ks => ks.ProductSuggestions)
                .HasForeignKey(ps => ps.KnowledgeSourceId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(ps => ps.Product)
                .WithMany(p => p.ProductSuggestions)
                .HasForeignKey(ps => ps.ProductId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // ProductUsageRule configuration (TASK-22)
        modelBuilder.Entity<ProductUsageRule>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.ActionGroup).HasMaxLength(20);
            entity.Property(e => e.SourceUrl).HasMaxLength(500);
            entity.Property(e => e.VerifiedBy).HasMaxLength(200);

            entity.Property(e => e.Profile)
                .HasColumnType("jsonb")
                .HasConversion(
                    v => JsonSerializer.Serialize(v, (JsonSerializerOptions?)null),
                    v => string.IsNullOrWhiteSpace(v) ? new UsageProfile() : (JsonSerializer.Deserialize<UsageProfile>(v, (JsonSerializerOptions?)null) ?? new UsageProfile()),
                    new ValueComparer<UsageProfile>(
                        (a, b) => JsonSerializer.Serialize(a, (JsonSerializerOptions?)null) == JsonSerializer.Serialize(b, (JsonSerializerOptions?)null),
                        v => v == null ? 0 : JsonSerializer.Serialize(v, (JsonSerializerOptions?)null).GetHashCode(),
                        v => v == null ? new UsageProfile() : (JsonSerializer.Deserialize<UsageProfile>(JsonSerializer.Serialize(v, (JsonSerializerOptions?)null), (JsonSerializerOptions?)null) ?? new UsageProfile())));

            // TASK-29: mỗi (vật tư, cây) 1 liều chung; mỗi (vật tư, bệnh) 1 liều riêng. Bỏ qua dòng đã xóa mềm.
            entity.HasIndex(e => new { e.ProductId, e.PlantId })
                .IsUnique()
                .HasDatabaseName("UX_ProductUsageRules_PlantDefault")
                .HasFilter("\"IsDeleted\" = false AND \"DiseaseId\" IS NULL");
            entity.HasIndex(e => new { e.ProductId, e.DiseaseId })
                .IsUnique()
                .HasDatabaseName("UX_ProductUsageRules_DiseaseOverride")
                .HasFilter("\"IsDeleted\" = false AND \"DiseaseId\" IS NOT NULL");

            entity.HasOne(r => r.Plant)
                .WithMany(pc => pc.UsageRules)
                .HasForeignKey(r => r.PlantId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(r => r.Product)
                .WithMany(p => p.UsageRules)
                .HasForeignKey(r => r.ProductId)
                .OnDelete(DeleteBehavior.Cascade);

            // Xóa bệnh thì xóa luôn liều riêng của bệnh (SetNull sẽ biến nó thành liều chung của cây)
            entity.HasOne(r => r.Disease)
                .WithMany(d => d.UsageRules)
                .HasForeignKey(r => r.DiseaseId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // KnowledgeImage configuration (TASK-15 Pha 2)
        modelBuilder.Entity<KnowledgeImage>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.ModelClass).HasMaxLength(100).IsRequired();
            entity.Property(e => e.SourceUrl).HasMaxLength(500).IsRequired();
            entity.Property(e => e.ImageUrl).HasMaxLength(500);
            entity.Property(e => e.StorageKey).HasMaxLength(300);
            entity.Property(e => e.Caption).HasMaxLength(300).IsRequired();
            entity.Property(e => e.PlantPart).HasMaxLength(20).IsRequired();
            entity.Property(e => e.Credit).HasMaxLength(200).IsRequired();
            entity.Property(e => e.LicenseNote).HasMaxLength(200);
            entity.HasIndex(e => e.ModelClass);
        });

        // DiseaseProduct compound primary key
        modelBuilder.Entity<DiseaseProduct>()
            .HasKey(dp => new { dp.DiseaseId, dp.ProductId });

        modelBuilder.Entity<DiseaseProduct>()
            .HasOne(dp => dp.Disease)
            .WithMany(d => d.DiseaseProducts)
            .HasForeignKey(dp => dp.DiseaseId);

        modelBuilder.Entity<DiseaseProduct>()
            .HasOne(dp => dp.Product)
            .WithMany(p => p.DiseaseProducts)
            .HasForeignKey(dp => dp.ProductId);

        // Disease unique class code and properties
        modelBuilder.Entity<Disease>(entity =>
        {
            entity.HasIndex(d => d.ClassCode).IsUnique();
            entity.Property(d => d.PathogenName).HasMaxLength(200);
        });

        // User unique email
        modelBuilder.Entity<User>()
            .HasIndex(u => u.Email)
            .IsUnique();

        // HandbookDisease configuration (TASK-27)
        modelBuilder.Entity<HandbookDisease>(entity =>
        {
            entity.ToTable("HandbookDiseases");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.ClassCode).IsRequired().HasMaxLength(150);
            entity.Property(e => e.Title).IsRequired().HasMaxLength(250);
            entity.Property(e => e.Summary).HasMaxLength(1000);
            entity.Property(e => e.AuthorName).IsRequired().HasMaxLength(150).HasDefaultValue("Ban Chuyên môn BVTV Lavitree");
            entity.Property(e => e.ContentMarkdown).IsRequired().HasColumnType("text");
            entity.Property(e => e.FaqJson).IsRequired().HasColumnType("jsonb").HasDefaultValue("[]");
            entity.Property(e => e.Status).IsRequired().HasMaxLength(30).HasDefaultValue("DRAFT");
            entity.Property(e => e.ReviewReason).HasMaxLength(1000);

            entity.HasIndex(e => e.ClassCode).IsUnique();
            entity.HasIndex(e => e.DiseaseId).IsUnique();

            entity.HasOne(e => e.Disease)
                .WithOne(d => d.HandbookArticle)
                .HasForeignKey<HandbookDisease>(e => e.DiseaseId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // ChatSession, ChatMessage & FarmerProfile configuration (TASK-14 Persistent STM & LTM)
        modelBuilder.Entity<ChatSession>(entity =>
        {
            entity.ToTable("ChatSessions");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.ConversationId).IsRequired().HasMaxLength(100);
            entity.Property(e => e.Title).IsRequired().HasMaxLength(200).HasDefaultValue("Cuộc trò chuyện mới");
            entity.Property(e => e.Summary).HasColumnType("text");
            entity.Property(e => e.DiseaseCode).HasMaxLength(100);
            entity.Property(e => e.Location).HasMaxLength(120);

            entity.HasIndex(e => e.ConversationId)
                .IsUnique()
                .HasDatabaseName("UX_ChatSessions_ConversationId")
                .HasFilter("\"IsDeleted\" = false");
            entity.HasIndex(e => new { e.UserId, e.LastMessageAt })
                .HasDatabaseName("IX_ChatSessions_UserId_LastMessageAt");

            entity.HasOne(e => e.User)
                .WithMany(u => u.ChatSessions)
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<ChatMessage>(entity =>
        {
            entity.ToTable("ChatMessages", t =>
                t.HasCheckConstraint("CK_ChatMessages_Role", "\"Role\" IN ('user', 'assistant')"));
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Role).IsRequired().HasMaxLength(20);
            entity.Property(e => e.Content).IsRequired().HasColumnType("text");
            entity.Property(e => e.MetadataJson).HasColumnType("jsonb");

            entity.HasIndex(e => new { e.ChatSessionId, e.SequenceNumber })
                .HasDatabaseName("IX_ChatMessages_Session_Seq");

            entity.HasOne(e => e.ChatSession)
                .WithMany(s => s.Messages)
                .HasForeignKey(e => e.ChatSessionId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<FarmerProfile>(entity =>
        {
            entity.ToTable("FarmerProfiles");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.DefaultLocation).HasMaxLength(120);
            entity.Property(e => e.PrimaryCropsJson).IsRequired().HasColumnType("jsonb").HasDefaultValue("[]");
            entity.Property(e => e.FarmNotes).HasMaxLength(500);

            entity.HasIndex(e => e.UserId)
                .IsUnique()
                .HasDatabaseName("UX_FarmerProfiles_UserId")
                .HasFilter("\"IsDeleted\" = false");

            entity.HasOne(e => e.User)
                .WithOne(u => u.FarmerProfile)
                .HasForeignKey<FarmerProfile>(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // ChatPlanApproval configuration (TASK-36 / DAY27 HITL Approval Workflow)
        modelBuilder.Entity<ChatPlanApproval>(entity =>
        {
            entity.ToTable("ChatPlanApprovals", t =>
                t.HasCheckConstraint("CK_ChatPlanApprovals_Status", "\"Status\" IN ('PENDING', 'APPROVED', 'MODIFIED', 'REJECTED')"));
            entity.HasKey(e => e.Id);
            entity.Property(e => e.ConversationId).IsRequired().HasMaxLength(100);
            entity.Property(e => e.TraceId).IsRequired().HasMaxLength(100);
            entity.Property(e => e.DiseaseCode).HasMaxLength(100);
            entity.Property(e => e.Location).HasMaxLength(120);
            entity.Property(e => e.UserQuestion).IsRequired().HasColumnType("text");
            entity.Property(e => e.DraftAnswer).IsRequired().HasColumnType("text");
            entity.Property(e => e.FarmerNotes).HasMaxLength(500);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(20).HasDefaultValue("PENDING");
            entity.Property(e => e.ReviewerNotes).HasColumnType("text");
            entity.Property(e => e.RevisedAnswer).HasColumnType("text");
            entity.Property(e => e.ContextSnapshotJson).HasColumnType("jsonb");
            entity.Property(e => e.ReviewedByName).HasMaxLength(200);
            entity.Property(e => e.AuditLogJson).IsRequired().HasColumnType("jsonb").HasDefaultValue("[]");
            entity.Property(e => e.RowVersion).IsRowVersion();

            entity.HasIndex(e => new { e.Status, e.CreatedAt })
                .HasDatabaseName("IX_ChatPlanApprovals_Status_CreatedAt");
            entity.HasIndex(e => new { e.UserId, e.ConversationId })
                .HasDatabaseName("IX_ChatPlanApprovals_User_Conversation");
            entity.HasIndex(e => new { e.UserId, e.ConversationId, e.TraceId })
                .IsUnique()
                .HasFilter("\"IsDeleted\" = false")
                .HasDatabaseName("UX_ChatPlanApprovals_User_Conv_Trace");

            entity.HasOne(e => e.User)
                .WithMany()
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(e => e.ReviewedByUser)
                .WithMany()
                .HasForeignKey(e => e.ReviewedByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // TASK-71 phần 2: trao đổi giữa nông dân và chuyên gia, chung cho ca khám ảnh và phiếu chat
        modelBuilder.Entity<ExpertThread>(entity =>
        {
            entity.ToTable("ExpertThreads", t =>
            {
                t.HasCheckConstraint("CK_ExpertThreads_Status", "\"Status\" IN ('WAITING', 'DISCUSSING', 'CLOSED')");
                t.HasCheckConstraint("CK_ExpertThreads_OneCase", "\"DiagnosisRecordId\" IS NULL OR \"PlanApprovalId\" IS NULL");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(16).HasDefaultValue("WAITING");
            entity.HasIndex(e => e.DiagnosisRecordId).IsUnique().HasDatabaseName("UX_ExpertThreads_Diagnosis");
            entity.HasIndex(e => e.PlanApprovalId).IsUnique().HasDatabaseName("UX_ExpertThreads_PlanApproval");
            entity.HasIndex(e => new { e.UserId, e.LastActivityAt }).HasDatabaseName("IX_ExpertThreads_User_Activity");
            entity.HasIndex(e => new { e.Status, e.LastActivityAt }).HasDatabaseName("IX_ExpertThreads_Status_Activity");
            entity.HasOne(e => e.User).WithMany().HasForeignKey(e => e.UserId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.DiagnosisRecord).WithMany().HasForeignKey(e => e.DiagnosisRecordId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.PlanApproval).WithMany().HasForeignKey(e => e.PlanApprovalId).OnDelete(DeleteBehavior.Cascade);
            // Xóa tài khoản chuyên gia thì ca trở về "chưa ai nhận", không mất ca
            entity.HasOne(e => e.AssignedExpert).WithMany().HasForeignKey(e => e.AssignedExpertId).OnDelete(DeleteBehavior.SetNull);
            entity.HasIndex(e => new { e.AssignedExpertId, e.LastActivityAt }).HasDatabaseName("IX_ExpertThreads_Assignee_Activity");
        });
        modelBuilder.Entity<ExpertThreadMessage>(entity =>
        {
            entity.ToTable("ExpertThreadMessages", t =>
            {
                t.HasCheckConstraint("CK_ExpertThreadMessages_Role", "\"SenderRole\" IN ('FARMER', 'EXPERT')");
                t.HasCheckConstraint("CK_ExpertThreadMessages_Kind", "\"Kind\" IN ('TEXT', 'CONCLUSION', 'REOPENED')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).UseIdentityAlwaysColumn();
            entity.Property(e => e.SenderName).IsRequired().HasMaxLength(200);
            entity.Property(e => e.SenderRole).IsRequired().HasMaxLength(16);
            entity.Property(e => e.Kind).IsRequired().HasMaxLength(16);
            entity.Property(e => e.Body).IsRequired().HasColumnType("text");
            entity.Property(e => e.ImageUrl).HasMaxLength(500);
            entity.Property(e => e.ClientId).HasMaxLength(64);
            entity.HasIndex(e => new { e.ThreadId, e.Id }).HasDatabaseName("IX_ExpertThreadMessages_Thread_Id");
            entity.HasIndex(e => new { e.ThreadId, e.SenderUserId, e.ClientId })
                .IsUnique()
                .HasFilter("\"ClientId\" IS NOT NULL")
                .HasDatabaseName("UX_ExpertThreadMessages_Client");
            entity.HasOne(e => e.Thread).WithMany(t => t.Messages).HasForeignKey(e => e.ThreadId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.SenderUser).WithMany().HasForeignKey(e => e.SenderUserId).OnDelete(DeleteBehavior.SetNull);
        });

        // TASK-38: CarePlans & CarePlanSteps (Kế hoạch chăm vườn riêng của nông dân)
        modelBuilder.Entity<CarePlan>(entity =>
        {
            entity.ToTable("CarePlans", t =>
                t.HasCheckConstraint("CK_CarePlans_Status", "\"Status\" IN ('ACTIVE', 'DONE', 'ARCHIVED')"));
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Title).IsRequired().HasMaxLength(120);
            entity.Property(e => e.DiseaseCode).HasMaxLength(100);
            entity.Property(e => e.Location).HasMaxLength(120);
            entity.Property(e => e.HarvestDate).HasColumnType("date");
            entity.Property(e => e.Status).IsRequired().HasMaxLength(20).HasDefaultValue("ACTIVE");
            entity.Property(e => e.Notes).HasMaxLength(1000);
            entity.Property(e => e.LastConversationId).HasMaxLength(100);
            entity.Property(e => e.RowVersion).IsRowVersion();

            entity.HasIndex(e => new { e.UserId, e.Status, e.UpdatedAt })
                .HasDatabaseName("IX_CarePlans_User_Status_UpdatedAt");

            entity.HasOne(e => e.User)
                .WithMany()
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(e => e.Plant)
                .WithMany()
                .HasForeignKey(e => e.PlantId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<CarePlanStep>(entity =>
        {
            entity.ToTable("CarePlanSteps", t =>
            {
                t.HasCheckConstraint("CK_CarePlanSteps_StepType", "\"StepType\" IN ('SPRAY', 'FERTILIZE', 'CULTURAL', 'RECHECK', 'HARVEST', 'NOTE')");
                t.HasCheckConstraint("CK_CarePlanSteps_Status", "\"Status\" IN ('TODO', 'DONE', 'SKIPPED')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.StepType).IsRequired().HasMaxLength(20).HasDefaultValue("CULTURAL");
            entity.Property(e => e.Title).IsRequired().HasMaxLength(200);
            entity.Property(e => e.ScheduledDate).HasColumnType("date");
            entity.Property(e => e.DosageText).HasMaxLength(300);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(20).HasDefaultValue("TODO");
            entity.Property(e => e.Notes).HasMaxLength(500);
            entity.Property(e => e.TimeOfDay).HasMaxLength(20);

            entity.HasIndex(e => new { e.CarePlanId, e.StepOrder })
                .HasDatabaseName("IX_CarePlanSteps_Plan_Order");

            entity.HasOne(e => e.CarePlan)
                .WithMany(p => p.Steps)
                .HasForeignKey(e => e.CarePlanId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(e => e.Product)
                .WithMany()
                .HasForeignKey(e => e.ProductId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // TASK-49: Cài đặt lập lịch & ngày bận của người dùng
        modelBuilder.Entity<CareSchedulePreference>(entity =>
        {
            entity.ToTable("CareSchedulePreferences", t =>
            {
                t.HasCheckConstraint("CK_CareSchedulePreferences_MaxSpraysPerDay", "\"MaxSpraysPerDay\" BETWEEN 1 AND 3");
                t.HasCheckConstraint("CK_CareSchedulePreferences_BusyWeekdays", "\"BusyWeekdays\" BETWEEN 0 AND 127");
                t.HasCheckConstraint("CK_CareSchedulePreferences_TimeOfDay",
                    "\"PreferredTimeOfDay\" IS NULL OR \"PreferredTimeOfDay\" IN ('SANG_SOM', 'CHIEU_MAT')");
            });
            entity.HasKey(e => e.UserId);
            entity.Property(e => e.MaxSpraysPerDay).HasDefaultValue(1);
            entity.Property(e => e.PreferredTimeOfDay).HasMaxLength(20);
            entity.HasOne(e => e.User)
                .WithMany()
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<CareScheduleBusyDate>(entity =>
        {
            entity.ToTable("CareScheduleBusyDates");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Date).HasColumnType("date");
            entity.Property(e => e.Note).HasMaxLength(100);
            entity.HasIndex(e => new { e.UserId, e.Date })
                .IsUnique()
                .HasDatabaseName("UX_CareScheduleBusyDates_User_Date");
            entity.HasOne(e => e.User)
                .WithMany()
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // TASK-39: CarePlanRevisions & CarePlanProposals (Nhật ký sửa đổi, Hoàn tác & Đề xuất Nhóm B)
        modelBuilder.Entity<CarePlanRevision>(entity =>
        {
            entity.ToTable("CarePlanRevisions", t =>
            {
                t.HasCheckConstraint("CK_CarePlanRevisions_ActorType", "\"ActorType\" IN ('USER', 'LAVI', 'ENGINEER')");
                t.HasCheckConstraint("CK_CarePlanRevisions_Action", "\"Action\" IN ('CREATE_PLAN', 'UPDATE_PLAN', 'ADD_STEP', 'UPDATE_STEP', 'DELETE_STEP', 'DELETE_PLAN', 'UNDO')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.ActorType).IsRequired().HasMaxLength(20).HasDefaultValue("USER");
            entity.Property(e => e.Action).IsRequired().HasMaxLength(30);
            entity.Property(e => e.BeforeJson).HasColumnType("jsonb");
            entity.Property(e => e.AfterJson).IsRequired().HasColumnType("jsonb");
            entity.Property(e => e.Summary).HasMaxLength(500);
            entity.Property(e => e.TraceId).HasMaxLength(100);
            entity.Property(e => e.ConversationId).HasMaxLength(100);
            entity.Property(e => e.IdempotencyKey).HasMaxLength(150);

            entity.HasIndex(e => new { e.CarePlanId, e.CreatedAt })
                .HasDatabaseName("IX_CarePlanRevisions_Plan_CreatedAt");
            entity.HasIndex(e => new { e.UserId, e.TraceId })
                .HasDatabaseName("IX_CarePlanRevisions_User_Trace");
            entity.HasIndex(e => new { e.UserId, e.IdempotencyKey })
                .IsUnique()
                .HasFilter("\"IdempotencyKey\" IS NOT NULL")
                .HasDatabaseName("UX_CarePlanRevisions_User_Idempotency");

            entity.HasOne(e => e.CarePlan)
                .WithMany()
                .HasForeignKey(e => e.CarePlanId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<CarePlanProposal>(entity =>
        {
            entity.ToTable("CarePlanProposals", t =>
            {
                t.HasCheckConstraint("CK_CarePlanProposals_Status", "\"Status\" IN ('PENDING', 'APPLIED', 'DISMISSED', 'EXPIRED', 'FAILED')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.ConversationId).IsRequired().HasMaxLength(100);
            entity.Property(e => e.TraceId).IsRequired().HasMaxLength(100);
            entity.Property(e => e.Operations).IsRequired().HasColumnType("jsonb");
            entity.Property(e => e.Summary).IsRequired().HasMaxLength(500);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(20).HasDefaultValue("PENDING");
            entity.Property(e => e.FailureReason).HasMaxLength(500);
            entity.Property(e => e.IdempotencyKey).HasMaxLength(150);
            entity.Property(e => e.RowVersion).IsRowVersion();

            entity.HasIndex(e => new { e.UserId, e.Status, e.CreatedAt })
                .HasDatabaseName("IX_CarePlanProposals_User_Status_CreatedAt");
            entity.HasIndex(e => new { e.UserId, e.TraceId })
                .HasDatabaseName("IX_CarePlanProposals_User_Trace");
            entity.HasIndex(e => new { e.UserId, e.IdempotencyKey })
                .IsUnique()
                .HasFilter("\"IdempotencyKey\" IS NOT NULL")
                .HasDatabaseName("UX_CarePlanProposals_User_Idempotency");

            entity.HasOne(e => e.User)
                .WithMany()
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(e => e.CarePlan)
                .WithMany()
                .HasForeignKey(e => e.CarePlanId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // TASK-44: log suy luận nhận diện ảnh (chỉ metadata) và kết luận chuyên gia
        modelBuilder.Entity<AdminActionLog>(entity =>
        {
            entity.ToTable("AdminActionLogs");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Action).IsRequired().HasMaxLength(40);
            entity.Property(e => e.TargetType).IsRequired().HasMaxLength(20);
            entity.Property(e => e.TargetId).HasMaxLength(64);
            entity.Property(e => e.Summary).IsRequired().HasMaxLength(300);
            entity.HasIndex(e => e.CreatedAt).HasDatabaseName("IX_AdminActionLogs_CreatedAt");
            entity.HasIndex(e => new { e.ActorUserId, e.CreatedAt }).HasDatabaseName("IX_AdminActionLogs_Actor_CreatedAt");
            entity.HasOne(e => e.Actor).WithMany().HasForeignKey(e => e.ActorUserId).OnDelete(DeleteBehavior.SetNull);
        });
        modelBuilder.Entity<VisionInferenceLog>(entity =>
        {
            entity.ToTable("VisionInferenceLogs", t =>
            {
                t.HasCheckConstraint("CK_VisionInferenceLogs_Outcome",
                    "\"Outcome\" IN ('CONFIDENT', 'UNCERTAIN', 'OOD', 'INVALID_IMAGE', 'AI_UNAVAILABLE', 'STORAGE_ERROR', 'INTERNAL_ERROR')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Outcome).IsRequired().HasMaxLength(24);
            entity.Property(e => e.Top1ClassCode).HasMaxLength(100);
            entity.Property(e => e.ConfusionGroup).HasMaxLength(100);
            entity.Property(e => e.ModelVersion).HasMaxLength(64);
            entity.Property(e => e.ErrorCode).HasMaxLength(64);
            entity.HasIndex(e => e.CreatedAt).IsDescending()
                .HasDatabaseName("IX_VisionInferenceLogs_CreatedAt");
            entity.HasIndex(e => new { e.Outcome, e.CreatedAt })
                .HasDatabaseName("IX_VisionInferenceLogs_Outcome_CreatedAt");
            entity.HasIndex(e => e.DiagnosisRecordId)
                .HasDatabaseName("IX_VisionInferenceLogs_DiagnosisRecordId");
        });

        modelBuilder.Entity<DiagnosisRecord>(entity =>
        {
            entity.Property(e => e.ExpertVerdict).HasMaxLength(16);
            entity.Property(e => e.ExpertOtherDisease).HasMaxLength(150);
            entity.Property(e => e.ExpertOtherPlant).HasMaxLength(80);
            entity.ToTable(t => t.HasCheckConstraint("CK_DiagnosisRecords_ExpertVerdict",
                "\"ExpertVerdict\" IS NULL OR \"ExpertVerdict\" IN ('CORRECT', 'INCORRECT', 'INCONCLUSIVE')"));
            // Giữ nguyên quan hệ cũ (bệnh model dự đoán); khai báo rõ vì nay có 2 FK cùng tới Diseases
            entity.HasOne(e => e.Disease)
                .WithMany(d => d.DiagnosisRecords)
                .HasForeignKey(e => e.DiseaseId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.ExpertDisease)
                .WithMany()
                .HasForeignKey(e => e.ExpertDiseaseId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(e => e.CarePlan)
                .WithMany()
                .HasForeignKey(e => e.CarePlanId)
                .OnDelete(DeleteBehavior.SetNull);
            entity.HasIndex(e => e.CarePlanId)
                .HasDatabaseName("IX_DiagnosisRecords_CarePlanId");
        });
    }

    public override Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
    {
        foreach (var entry in ChangeTracker.Entries<BaseEntity>())
        {
            if (entry.State == EntityState.Added)
            {
                entry.Entity.CreatedAt = DateTime.UtcNow;
            }
            else if (entry.State == EntityState.Modified)
            {
                entry.Entity.UpdatedAt = DateTime.UtcNow;
            }
        }
        return base.SaveChangesAsync(cancellationToken);
    }
}
