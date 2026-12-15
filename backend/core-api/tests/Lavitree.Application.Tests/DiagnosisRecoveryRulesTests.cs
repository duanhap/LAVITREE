using System;
using Lavitree.Application.Services;
using Xunit;

namespace Lavitree.Application.Tests;

public class DiagnosisRecoveryRulesTests
{
    [Fact]
    public void NormalizeDisplayRecoveryStatus_HidesLegacyTrackingWithoutPlan()
    {
        var result = DiagnosisRecoveryRules.NormalizeDisplayRecoveryStatus(
            isHealthy: false,
            hasActivePlan: false,
            rawStatus: DiagnosisRecoveryRules.StatusTracking);

        Assert.Null(result);
    }

    [Fact]
    public void NormalizeDisplayRecoveryStatus_KeepsExplicitOutcomeWithoutPlan()
    {
        var result = DiagnosisRecoveryRules.NormalizeDisplayRecoveryStatus(
            isHealthy: false,
            hasActivePlan: false,
            rawStatus: "Đã đỡ");

        Assert.Equal("Đã đỡ", result);
    }

    [Fact]
    public void ValidateRecoveryUpdate_RejectsTrackingWithoutActivePlan()
    {
        var validation = DiagnosisRecoveryRules.ValidateRecoveryUpdate(
            isHealthy: false,
            targetActivePlanId: null,
            requestedStatus: DiagnosisRecoveryRules.StatusTracking);

        Assert.False(validation.IsValid);
        Assert.Equal("CARE_PLAN_REQUIRED_FOR_TRACKING", validation.ErrorCode);
    }

    [Fact]
    public void ValidateRecoveryUpdate_AllowsTrackingWithActivePlan()
    {
        var validation = DiagnosisRecoveryRules.ValidateRecoveryUpdate(
            isHealthy: false,
            targetActivePlanId: Guid.NewGuid(),
            requestedStatus: DiagnosisRecoveryRules.StatusTracking);

        Assert.True(validation.IsValid);
        Assert.Null(validation.ErrorMessage);
    }

    [Fact]
    public void ResolveStatusAfterPlanAttach_ClearsLegacyTrackingWhenNotExplicitlyRequested()
    {
        var resolved = DiagnosisRecoveryRules.ResolveStatusAfterPlanAttach(
            hadActivePlanBefore: false,
            existingStatus: DiagnosisRecoveryRules.StatusTracking,
            requestedStatus: null);

        Assert.Null(resolved);
    }

    [Fact]
    public void CheckPlantMismatch_DetectsDifferentPlantIds()
    {
        var mismatch = DiagnosisRecoveryRules.CheckPlantMismatch(
            planPlantId: 1,
            planPlantName: "Cà chua",
            detectedPlantId: 2,
            detectedPlantName: "Khoai tây");

        Assert.True(mismatch.IsMismatch);
        Assert.Equal("Cà chua", mismatch.PlanPlantName);
        Assert.Equal("Khoai tây", mismatch.DetectedPlantName);
    }

    [Fact]
    public void CheckPlantMismatch_DoesNotFlagSamePlant()
    {
        var mismatch = DiagnosisRecoveryRules.CheckPlantMismatch(
            planPlantId: 1,
            planPlantName: "Cà chua",
            detectedPlantId: 1,
            detectedPlantName: "Cà chua");

        Assert.False(mismatch.IsMismatch);
    }

    [Fact]
    public void NormalizeDisplayRecoveryStatus_HealthyAlwaysReturnsNullEvenWithLegacyTracking()
    {
        var withTracking = DiagnosisRecoveryRules.NormalizeDisplayRecoveryStatus(
            isHealthy: true,
            hasActivePlan: true,
            rawStatus: DiagnosisRecoveryRules.StatusTracking);
        var withoutStatus = DiagnosisRecoveryRules.NormalizeDisplayRecoveryStatus(
            isHealthy: true,
            hasActivePlan: false,
            rawStatus: null);

        Assert.Null(withTracking);
        Assert.Null(withoutStatus);
    }

    [Fact]
    public void IsViralDisease_MatchesToMvAndTylcv()
    {
        Assert.True(DiagnosisRecoveryRules.IsViralDisease("Tomato___Tomato_mosaic_virus", "Virus"));
        Assert.True(DiagnosisRecoveryRules.IsViralDisease("Tomato___Tomato_Yellow_Leaf_Curl_Virus"));
        Assert.False(DiagnosisRecoveryRules.IsViralDisease("Tomato___Late_blight", "Nấm"));
    }

    [Fact]
    public void ValidateRecoveryUpdate_RejectsCuredForViralDisease()
    {
        var validation = DiagnosisRecoveryRules.ValidateRecoveryUpdate(
            isHealthy: false,
            targetActivePlanId: Guid.NewGuid(),
            requestedStatus: DiagnosisRecoveryRules.StatusCured,
            isViral: true);

        Assert.False(validation.IsValid);
        Assert.Equal("VIRAL_DISEASE_CANNOT_BE_CURED", validation.ErrorCode);
    }
}

