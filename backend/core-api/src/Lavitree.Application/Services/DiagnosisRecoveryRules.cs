using System;

namespace Lavitree.Application.Services;

public sealed record RecoveryUpdateValidationResult(
    bool IsValid,
    string? ErrorCode,
    string? ErrorMessage
);

public sealed record PlantMismatchResult(
    bool IsMismatch,
    int? PlanPlantId,
    string? PlanPlantName,
    string? DetectedPlantName
);

/// <summary>
/// Pure business rules for diagnosis recovery status normalization,
/// care-plan attachment validation, and plant mismatch detection.
/// </summary>
public static class DiagnosisRecoveryRules
{
    public const string StatusTracking = "Đang theo dõi";
    public const string StatusImproved = "Đỡ hơn";
    public const string StatusUnchanged = "Không đổi";
    public const string StatusWorse = "Nặng hơn";
    public const string StatusHealthy = "Khỏe mạnh";

    /// <summary>
    /// Normalizes the recovery status returned to clients.
    /// Legacy "Đang theo dõi" without an active linked care plan is hidden (null)
    /// so UI never displays an orphan tracking state.
    /// </summary>
    public static string? NormalizeDisplayRecoveryStatus(bool isHealthy, bool hasActivePlan, string? rawStatus)
    {
        if (isHealthy)
        {
            return string.IsNullOrWhiteSpace(rawStatus) ? StatusHealthy : rawStatus;
        }

        if (string.Equals(rawStatus, StatusTracking, StringComparison.Ordinal) && !hasActivePlan)
        {
            return null;
        }

        return string.IsNullOrWhiteSpace(rawStatus) ? null : rawStatus;
    }

    /// <summary>
    /// Validates a user request to update recovery status or care plan linkage.
    /// Rejects setting "Đang theo dõi" when no active care plan will be attached.
    /// </summary>
    public static RecoveryUpdateValidationResult ValidateRecoveryUpdate(
        bool isHealthy,
        Guid? targetActivePlanId,
        string? requestedStatus)
    {
        if (string.IsNullOrWhiteSpace(requestedStatus))
        {
            return new RecoveryUpdateValidationResult(true, null, null);
        }

        if (!isHealthy &&
            string.Equals(requestedStatus, StatusTracking, StringComparison.Ordinal) &&
            !targetActivePlanId.HasValue)
        {
            return new RecoveryUpdateValidationResult(
                false,
                "CARE_PLAN_REQUIRED_FOR_TRACKING",
                "Gắn vào một kế hoạch để theo dõi.");
        }

        return new RecoveryUpdateValidationResult(true, null, null);
    }

    /// <summary>
    /// Resolves the persisted recovery status after attaching or detaching a care plan.
    /// Clears legacy "Đang theo dõi" when attaching a plan without an explicit status
    /// so stale status does not unexpectedly surface.
    /// </summary>
    public static string? ResolveStatusAfterPlanAttach(
        bool hadActivePlanBefore,
        string? existingStatus,
        string? requestedStatus)
    {
        if (!string.IsNullOrWhiteSpace(requestedStatus))
        {
            return requestedStatus.Trim();
        }

        if (!hadActivePlanBefore &&
            string.Equals(existingStatus, StatusTracking, StringComparison.Ordinal))
        {
            return null;
        }

        return existingStatus;
    }

    /// <summary>
    /// Checks whether a diagnosis crop mismatches the linked care plan's crop.
    /// </summary>
    public static PlantMismatchResult CheckPlantMismatch(
        int? planPlantId,
        string? planPlantName,
        int? detectedPlantId,
        string? detectedPlantName)
    {
        if (!planPlantId.HasValue || !detectedPlantId.HasValue)
        {
            return new PlantMismatchResult(false, planPlantId, planPlantName, detectedPlantName);
        }

        if (planPlantId.Value == detectedPlantId.Value)
        {
            return new PlantMismatchResult(false, planPlantId, planPlantName, detectedPlantName);
        }

        return new PlantMismatchResult(true, planPlantId, planPlantName, detectedPlantName);
    }
}

