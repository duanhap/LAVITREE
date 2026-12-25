using System.Reflection;
using System.Security.Claims;
using Lavitree.Api.Controllers;
using Lavitree.Api.Security;
using Lavitree.Domain.Entities;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace Lavitree.Application.Tests;

/// <summary>
/// Bảng quyền của mọi API trong Core. Thêm API mới mà quên khai báo ở đây thì bài kiểm thử đỏ,
/// để không API nào lỡ mở cho chuyên gia, nông dân hay khách.
/// Quyền được tính bằng đúng policy đang chạy (AuthPolicies.Configure), không so tên policy.
/// </summary>
public class EndpointPolicyTests
{
    /// <summary>Chỉ quản trị viên.</summary>
    private static readonly string[] AdminOnly =
    {
        "AdminActionLogs.List",
        "AdminStats.GetOverview",
        "AdminUsers.GetUsers", "AdminUsers.GetUserActivity", "AdminUsers.CreateExpert", "AdminUsers.UpdateRole", "AdminUsers.UpdateStatus", "AdminUsers.ResetPassword",
        "BannedSubstances.Create", "BannedSubstances.Update", "BannedSubstances.AddDecision", "BannedSubstances.RemoveDecision",
        "BannedSubstances.Delete", "BannedSubstances.Import", "BannedSubstances.ParsePdf",
        "Knowledge.DeclineProductForSuggestion",
        "Medicines.CreateMedicine", "Medicines.UpdateMedicine",
        "Orders.GetAllOrdersForAdmin", "Orders.UpdateOrderStatus",
        "VisionStats.GetStats", "VisionStats.GetAlerts",
    };

    /// <summary>Chỉ chuyên gia: quản trị viên xem ca chứ không trả lời thay.</summary>
    private static readonly string[] ExpertOnly =
    {
        "Diagnose.ReviewEscalation",
        "ExpertThreads.Conclude", "ExpertThreads.ClaimCase", "ExpertThreads.ReleaseCase",
        "PlanApprovals.ReviewPlanApproval",
        "Knowledge.LinkProductSuggestion", "Knowledge.UnlinkProductSuggestion", "Knowledge.RequestProductForSuggestion",
        "Knowledge.DismissProductSuggestion", "Knowledge.DeleteProductSuggestion", "Knowledge.DeleteDismissedProductSuggestions",
        "Medicines.SetDiseases",
    };

    /// <summary>Chuyên gia hoặc quản trị viên.</summary>
    private static readonly string[] ExpertOrAdmin =
    {
        "AdminStats.GetTodo",
        "Diagnose.GetEscalations",
        "Diseases.UpdatePathogen",
        "ExpertThreads.ForExpert", "ExpertThreads.Farmers",
        "Handbook.GetAdminArticle", "Handbook.SaveAdminArticle", "Handbook.AcknowledgeReview", "Handbook.GetKnowledgeSync", "Handbook.RunKnowledgeSync",
        "Knowledge.GetProductSuggestions",
        "Knowledge.CreateSource", "Knowledge.ApproveSource", "Knowledge.ApproveBatchSources", "Knowledge.GetArticleByUrl",
        "Knowledge.UpdateArticle", "Knowledge.UpdateSourceUnit", "Knowledge.SplitSourceUnit", "Knowledge.FetchArticleUrl",
        "Knowledge.VerifyQuotes", "Knowledge.IngestArticle", "Knowledge.CommitIngestion", "Knowledge.GetReindexStatus",
        "Knowledge.DeleteSource", "Knowledge.BatchDeleteSources", "Knowledge.ExportCsv",
        "Knowledge.CreateKnowledgeImage", "Knowledge.ApproveKnowledgeImage", "Knowledge.UpdateKnowledgeImage", "Knowledge.DeleteKnowledgeImage",
        "Medicines.GetUsageRules", "Medicines.GetAllUsageRules", "Medicines.CreateUsageRule", "Medicines.UpdateUsageRule",
        "Medicines.VerifyUsageRule", "Medicines.DeleteUsageRule",
        "PlanApprovals.ListAdminPlanApprovals",
    };

    /// <summary>Chỉ cần đăng nhập; trong hàm lọc theo chủ dữ liệu.</summary>
    private static readonly string[] SignedIn =
    {
        "Auth.GetCurrentUser",
        "CarePlans.ListPlantCategories", "CarePlans.ListMyCarePlans", "CarePlans.GetMyCarePlan", "CarePlans.GetCarePlanTimeline",
        "CarePlans.CreateCarePlan", "CarePlans.UpdateCarePlan", "CarePlans.DeleteCarePlan", "CarePlans.AddStep", "CarePlans.UpdateStep",
        "CarePlans.DeleteStep", "CarePlans.ListMyProposals", "CarePlans.ApplyProposal", "CarePlans.DismissProposal",
        "CarePlans.ListPlanRevisions", "CarePlans.UndoRevision", "CarePlans.GetSchedulePreferences", "CarePlans.SaveSchedulePreferences",
        "CarePlans.GetCalendar", "CarePlans.GetWeatherSlots", "CarePlans.GetRainRecheck", "CarePlans.RunRainRecheck",
        "CarePlans.PreviewSchedule", "CarePlans.ApplySchedule",
        "ChatHistory.ListSessions", "ChatHistory.GetSessionDetail", "ChatHistory.DeleteSession", "ChatHistory.GetMyProfile", "ChatHistory.UpsertMyProfile",
        "Diagnose.GetHistory", "Diagnose.GetHistoryDetail", "Diagnose.UpdateHistoryRecovery", "Diagnose.RequestExpert",
        "ExpertThreads.Mine", "ExpertThreads.UnreadCount", "ExpertThreads.ByCase", "ExpertThreads.Messages", "ExpertThreads.General",
        "ExpertThreads.Timeline", "ExpertThreads.Send", "ExpertThreads.SendImage", "ExpertThreads.MarkRead",
        "Orders.CreateOrder", "Orders.GetMyOrders", "Orders.GetOrderById", "Orders.CancelMyOrder",
        "PlanApprovals.PreviewPlanApproval", "PlanApprovals.SubmitPlanApproval", "PlanApprovals.ListMyPlanApprovals",
    };

    /// <summary>Công khai, hoặc nội bộ (Internal*: kiểm X-Internal-Key trong hàm).</summary>
    private static readonly string[] Open =
    {
        "Auth.Register", "Auth.Login",
        "BannedSubstances.List",
        "CarePlans.InternalListFarmerCarePlans", "CarePlans.InternalGetFarmerCarePlan", "CarePlans.InternalAgentEditCarePlan",
        "CarePlans.InternalCreateCarePlanProposal", "CarePlans.InternalCreateScheduleProposal",
        "ChatHistory.InternalGetSession", "ChatHistory.InternalAppendTurn", "ChatHistory.InternalGetFarmerDiagnosisHistory", "ChatHistory.InternalGetFarmerProfile",
        "Diagnose.DiagnoseLeaf", "Diagnose.GetClassGuide",
        "Diseases.GetAll", "Diseases.GetById", "Diseases.GetByClassCode",
        "Handbook.GetPublicArticle",
        "Knowledge.GetClasses", "Knowledge.GetStats", "Knowledge.GetSources", "Knowledge.GetKnowledgeImages",
        "Medicines.Search", "Medicines.GetById", "Medicines.GetEvidence",
        "Weather.GetWeather",
    };

    private static readonly Dictionary<string, MethodInfo> Endpoints = typeof(AdminUsersController).Assembly.GetTypes()
        .Where(t => typeof(ControllerBase).IsAssignableFrom(t) && !t.IsAbstract)
        .SelectMany(t => t.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
        .Where(m => m.GetCustomAttributes<HttpMethodAttribute>().Any())
        .ToDictionary(m => $"{m.DeclaringType!.Name[..^"Controller".Length]}.{m.Name}");

    private static readonly ServiceProvider Services = new ServiceCollection()
        .AddLogging().AddAuthorization(AuthPolicies.Configure).BuildServiceProvider();

    internal static ClaimsPrincipal UserWith(string? role)
    {
        if (role == null) return new ClaimsPrincipal(new ClaimsIdentity());
        return new ClaimsPrincipal(new ClaimsIdentity(
            new[] { new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()), new Claim(ClaimTypes.Role, role) }, "test"));
    }

    private static async Task<bool> CanCall(string endpoint, string? role)
    {
        var method = Endpoints[endpoint];
        if (method.GetCustomAttribute<AllowAnonymousAttribute>() != null) return true;
        var rules = method.DeclaringType!.GetCustomAttributes<AuthorizeAttribute>().Concat(method.GetCustomAttributes<AuthorizeAttribute>()).ToList();
        var policy = await AuthorizationPolicy.CombineAsync(Services.GetRequiredService<IAuthorizationPolicyProvider>(), rules);
        if (policy == null) return true;
        return (await Services.GetRequiredService<IAuthorizationService>().AuthorizeAsync(UserWith(role), null, policy)).Succeeded;
    }

    public static IEnumerable<object[]> Table() =>
        AdminOnly.Select(e => new object[] { e, "ADMIN" })
            .Concat(ExpertOnly.Select(e => new object[] { e, "EXPERT" }))
            .Concat(ExpertOrAdmin.Select(e => new object[] { e, "EXPERT,ADMIN" }))
            .Concat(SignedIn.Select(e => new object[] { e, "FARMER,EXPERT,ADMIN,LA" }))
            .Concat(Open.Select(e => new object[] { e, "FARMER,EXPERT,ADMIN,LA,KHACH" }));

    [Fact]
    public void Every_endpoint_is_in_the_table_exactly_once()
    {
        var listed = AdminOnly.Concat(ExpertOnly).Concat(ExpertOrAdmin).Concat(SignedIn).Concat(Open).ToList();
        Assert.Equal(listed.Count, listed.Distinct().Count());
        Assert.Equal(Endpoints.Keys.OrderBy(x => x, StringComparer.Ordinal), listed.OrderBy(x => x, StringComparer.Ordinal));
    }

    /// <summary>LA = vai trò lạ (chỉ như người đã đăng nhập), KHACH = chưa đăng nhập.</summary>
    [Theory]
    [MemberData(nameof(Table))]
    public async Task Only_the_listed_roles_can_call(string endpoint, string roles)
    {
        var allowed = roles.Split(',');
        foreach (var role in new[] { "FARMER", "EXPERT", "ADMIN", "LA", "KHACH" })
        {
            var actual = await CanCall(endpoint, role switch { "KHACH" => null, "LA" => "SUPERADMIN", _ => role });
            Assert.True(allowed.Contains(role) == actual, $"{endpoint} với {role}: được gọi = {actual}");
        }
    }

    [Fact]
    public void Inline_checks_follow_the_same_split()
    {
        Assert.True(UserWith("ADMIN").IsAdmin());
        Assert.True(UserWith("ADMIN").IsExpertOrAdmin());
        Assert.False(UserWith("ADMIN").IsExpert());
        Assert.True(UserWith("EXPERT").IsExpert());
        Assert.False(UserWith("EXPERT").IsAdmin());
        Assert.True(UserWith("EXPERT").IsExpertOrAdmin());
        foreach (var role in new[] { "FARMER", "SUPERADMIN", "", null })
        {
            Assert.False(UserWith(role).IsAdmin());
            Assert.False(UserWith(role).IsExpertOrAdmin());
        }
        // Có claim nhưng chưa xác thực thì không tính
        var forged = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim(ClaimTypes.Role, UserRoles.Admin) }));
        Assert.False(forged.IsAdmin());
        Assert.False(forged.IsExpertOrAdmin());
    }
}
