using System;
using Lavitree.Domain.Common;

namespace Lavitree.Domain.Entities;

public class DiagnosisRecord : BaseEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();
    
    public Guid? UserId { get; set; }
    public User? User { get; set; }

    public int DiseaseId { get; set; }
    public Disease Disease { get; set; } = null!;

    public string OriginalImageUrl { get; set; } = string.Empty;
    public string? GradCamImageUrl { get; set; }
    public float Confidence { get; set; }
    public bool IsUncertain { get; set; }
    public string? Notes { get; set; }
    public string? RecoveryStatus { get; set; } // "Đang theo dõi", "Đã đỡ", "Đã khỏi", "Bị lại"

    // TASK-73: Liên kết tùy chọn vào Kế hoạch chăm vườn (xóa kế hoạch vẫn giữ ca khám)
    public Guid? CarePlanId { get; set; }
    public CarePlan? CarePlan { get; set; }

    // TASK-A03 / BUG-52 / BUG-53: Lưu Top-3, Nhóm nhầm lẫn & Chuyển giao Chuyên gia
    public string? Top3Json { get; set; }
    public string? ConfusionGroup { get; set; }
    public bool RequiresExpert { get; set; } = false;
    public string? ExpertNotes { get; set; }
    public DateTime? ExpertReviewedAt { get; set; }

    // TASK-44: kết luận của chuyên gia về dự đoán của model, để đo độ chính xác ngoài đồng.
    /// <summary>CORRECT | INCORRECT | INCONCLUSIVE (xem ExpertVerdicts). null = chưa kết luận.</summary>
    public string? ExpertVerdict { get; set; }
    /// <summary>Bệnh đúng theo chuyên gia. Khi ExpertVerdict = INCORRECT thì có cột này hoặc ExpertOtherDisease.</summary>
    public int? ExpertDiseaseId { get; set; }
    public Disease? ExpertDisease { get; set; }
    /// <summary>Bệnh và cây chuyên gia tự nhập vì danh mục chưa có. Chỉ là chữ, không có thuốc hay cách chữa đi kèm.</summary>
    public string? ExpertOtherDisease { get; set; }
    public string? ExpertOtherPlant { get; set; }
}
