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
/// care-plan attachment validation, viral disease guards, and plant mismatch detection.
/// </summary>
public static class DiagnosisRecoveryRules
{
    public const string StatusTracking = "Đang theo dõi";
    public const string StatusImproved = "Đã đỡ";
    public const string StatusCured = "Đã khỏi";
    public const string StatusRelapsed = "Bị lại";

    /// <summary>
    /// Identifies viral diseases (e.g., ToMV, TYLCV) that cannot be cured once infected.
    /// </summary>
    public static bool IsViralDisease(string? classCode, string? pathogenType = null)
    {
        if (string.Equals(pathogenType?.Trim(), "Virus", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return !string.IsNullOrWhiteSpace(classCode) &&
               classCode.Contains("virus", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// Normalizes the recovery status returned to clients.
    /// Healthy leaf scans always return null (including legacy rows that had "Đang theo dõi").
    /// Legacy "Đang theo dõi" without an active linked care plan is also hidden (null).
    /// </summary>
    public static string? NormalizeDisplayRecoveryStatus(bool isHealthy, bool hasActivePlan, string? rawStatus)
    {
        if (isHealthy)
        {
            return null;
        }

        if (string.Equals(rawStatus, StatusTracking, StringComparison.Ordinal) && !hasActivePlan)
        {
            return null;
        }

        return string.IsNullOrWhiteSpace(rawStatus) ? null : rawStatus;
    }

    /// <summary>
    /// Validates a user request to update recovery status or care plan linkage.
    /// Rejects setting "Đang theo dõi" when no active care plan will be attached,
    /// and rejects setting "Đã khỏi" for viral diseases.
    /// </summary>
    public static RecoveryUpdateValidationResult ValidateRecoveryUpdate(
        bool isHealthy,
        Guid? targetActivePlanId,
        string? requestedStatus,
        bool isViral = false)
    {
        if (string.IsNullOrWhiteSpace(requestedStatus))
        {
            return new RecoveryUpdateValidationResult(true, null, null);
        }

        if (isViral && string.Equals(requestedStatus, StatusCured, StringComparison.Ordinal))
        {
            return new RecoveryUpdateValidationResult(
                false,
                "VIRAL_DISEASE_CANNOT_BE_CURED",
                "Bệnh này không có thuốc chữa, theo dõi để tránh lây.");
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
