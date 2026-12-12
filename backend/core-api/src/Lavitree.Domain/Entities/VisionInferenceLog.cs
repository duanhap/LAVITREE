using System;

namespace Lavitree.Domain.Entities;

/// <summary>
/// TASK-44: Một dòng log cho mỗi lượt gọi POST /api/v1/diagnose (kể cả khách, OOD, lỗi).
/// CHỈ lưu metadata: không lưu ảnh, base64, URL ảnh, IP hay số điện thoại.
/// Không kế thừa BaseEntity: không xóa mềm (dọn theo hạn giữ dữ liệu), CreatedAt là lúc nhận request.
/// </summary>
public class VisionInferenceLog
{
    public Guid Id { get; set; } = Guid.NewGuid();

    /// <summary>Lúc Core nhận request (UTC).</summary>
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>null với khách chưa đăng nhập.</summary>
    public Guid? UserId { get; set; }

    /// <summary>Xem <see cref="VisionOutcomes"/>.</summary>
    public string Outcome { get; set; } = VisionOutcomes.InternalError;

    public string? Top1ClassCode { get; set; }
    public float? Confidence { get; set; }
    public float? EnergyScore { get; set; }
    public float? VegetationRatio { get; set; }
    public string? ConfusionGroup { get; set; }
    public string? ModelVersion { get; set; }

    /// <summary>Thời gian model chạy do ai-service báo.</summary>
    public int? InferenceMs { get; set; }

    /// <summary>Đo ở Core: từ đầu action đến lúc có response.</summary>
    public int TotalMs { get; set; }

    /// <summary>Kích thước file ảnh (byte). Không lưu nội dung.</summary>
    public int? ImageBytes { get; set; }

    /// <summary>FK mềm tới DiagnosisRecords (không ràng buộc), khi có bản ghi.</summary>
    public Guid? DiagnosisRecordId { get; set; }

    public string? ErrorCode { get; set; }
}

public static class VisionOutcomes
{
    public const string Confident = "CONFIDENT";
    public const string Uncertain = "UNCERTAIN";
    public const string Ood = "OOD";
    public const string InvalidImage = "INVALID_IMAGE";
    public const string AiUnavailable = "AI_UNAVAILABLE";
    public const string StorageError = "STORAGE_ERROR";
    public const string InternalError = "INTERNAL_ERROR";

    public static readonly string[] All =
    {
        Confident, Uncertain, Ood, InvalidImage, AiUnavailable, StorageError, InternalError
    };

    /// <summary>Outcome tính là "lỗi" (lỗi phía hệ thống, nông dân không có kết quả dù ảnh hợp lệ).
    /// INVALID_IMAGE là lỗi phía người dùng (4xx), báo riêng, không tính vào tỷ lệ lỗi.</summary>
    public static readonly string[] Errors = { AiUnavailable, StorageError, InternalError };
}

public static class ExpertVerdicts
{
    public const string Correct = "CORRECT";
    public const string Incorrect = "INCORRECT";
    public const string Inconclusive = "INCONCLUSIVE";

    public static readonly string[] All = { Correct, Incorrect, Inconclusive };
}
