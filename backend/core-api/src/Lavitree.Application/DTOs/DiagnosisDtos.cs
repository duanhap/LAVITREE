using System;
using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace Lavitree.Application.DTOs;

#region AI Service DTOs

public class AiPredictionResponse
{
    [JsonPropertyName("success")]
    public bool Success { get; set; } = true;

    [JsonPropertyName("top1")]
    public AiClassPrediction? Top1 { get; set; }

    [JsonPropertyName("top3")]
    public List<AiClassPrediction> Top3 { get; set; } = new();

    [JsonPropertyName("is_ood")]
    public bool IsOod { get; set; }

    [JsonPropertyName("is_uncertain")]
    public bool IsUncertain { get; set; }

    [JsonPropertyName("warning_message")]
    public string? WarningMessage { get; set; }

    [JsonPropertyName("gradcam_base64")]
    public string? GradcamBase64 { get; set; }

    [JsonPropertyName("inference_time_ms")]
    public int InferenceTimeMs { get; set; }

    // TASK-44: metadata giám sát (ai-service cũ không trả thì để null)
    [JsonPropertyName("energy_score")]
    public float? EnergyScore { get; set; }

    [JsonPropertyName("vegetation_ratio")]
    public float? VegetationRatio { get; set; }

    [JsonPropertyName("model_version")]
    public string? ModelVersion { get; set; }

    [JsonPropertyName("ood_threshold")]
    public float? OodThreshold { get; set; }

    /// <summary>UAT 22/12: cây người dùng chọn trước (null = để máy tự nhận).</summary>
    [JsonPropertyName("plant_hint")]
    public string? PlantHint { get; set; }

    /// <summary>Lớp máy tự nhận khi không bị giới hạn theo cây.</summary>
    [JsonPropertyName("auto_class_code")]
    public string? AutoClassCode { get; set; }

    [JsonPropertyName("auto_plant_name")]
    public string? AutoPlantName { get; set; }

    /// <summary>Ba cây máy thấy giống nhất khi không bị giới hạn theo cây người dùng chọn (chỉ có khi có chọn cây).</summary>
    [JsonPropertyName("plant_scores")]
    public List<PlantScoreDto>? PlantScores { get; set; }
}

/// <summary>Mức giống của ảnh với một cây; Plant là phần trước "___" của mã lớp.</summary>
public class PlantScoreDto
{
    [JsonPropertyName("plant")]
    public string Plant { get; set; } = string.Empty;

    [JsonPropertyName("confidence")]
    public float Confidence { get; set; }
}

/// <summary>UAT 22/12: 14 cây model nhận biết, theo phần trước "___" của mã lớp.</summary>
public static class PlantHints
{
    /// <summary>Mã cây và tên tiếng Việt (cùng danh sách plants.ts trên web).</summary>
    public static readonly IReadOnlyDictionary<string, string> Names = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["Apple"] = "táo", ["Blueberry"] = "việt quất", ["Cherry_(including_sour)"] = "anh đào", ["Corn_(maize)"] = "ngô (bắp)",
        ["Grape"] = "nho", ["Orange"] = "cam, cây có múi", ["Peach"] = "đào", ["Pepper,_bell"] = "ớt chuông",
        ["Potato"] = "khoai tây", ["Raspberry"] = "mâm xôi", ["Soybean"] = "đậu nành", ["Squash"] = "bí đỏ, bí ngô",
        ["Strawberry"] = "dâu tây", ["Tomato"] = "cà chua",
    };

    public static readonly IReadOnlySet<string> Keys = new HashSet<string>(Names.Keys, StringComparer.Ordinal);
}

/// <summary>TASK-44: GET /health của ai-service.</summary>
public class AiHealthResponse
{
    [JsonPropertyName("status")]
    public string? Status { get; set; }

    [JsonPropertyName("model_loaded")]
    public bool ModelLoaded { get; set; }

    [JsonPropertyName("model_version")]
    public string? ModelVersion { get; set; }

    [JsonPropertyName("ood_threshold")]
    public float? OodThreshold { get; set; }

    [JsonPropertyName("num_classes")]
    public int? NumClasses { get; set; }
}

public class AiClassPrediction
{
    [JsonPropertyName("class_code")]
    public string ClassCode { get; set; } = string.Empty;

    [JsonPropertyName("plant_name")]
    public string PlantName { get; set; } = string.Empty;

    [JsonPropertyName("disease_name")]
    public string DiseaseName { get; set; } = string.Empty;

    [JsonPropertyName("plant_name_vi")]
    public string? PlantNameVi { get; set; }

    [JsonPropertyName("disease_name_vi")]
    public string? DiseaseNameVi { get; set; }

    [JsonPropertyName("confidence")]
    public float Confidence { get; set; }

    [JsonPropertyName("capture_tip")]
    public string? CaptureTip { get; set; }

    [JsonPropertyName("confusion_group")]
    public string? ConfusionGroup { get; set; }

    [JsonPropertyName("is_healthy")]
    public bool IsHealthy { get; set; }

    public string EffectivePlantName => !string.IsNullOrEmpty(PlantName) ? PlantName : (PlantNameVi ?? string.Empty);
    public string EffectiveDiseaseName => !string.IsNullOrEmpty(DiseaseName) ? DiseaseName : (DiseaseNameVi ?? string.Empty);
}

#endregion

#region Core API Diagnose DTOs (SSOT: api-contracts.md Mục 3.1)

public class DiagnoseResponseDto
{
    [JsonPropertyName("success")]
    public bool Success { get; set; } = true;

    /// <summary>UAT 22/12: cây người dùng chọn trước khi khám (chỉ có ở lượt khám, không lưu vào lịch sử).</summary>
    [JsonPropertyName("plant_hint")]
    public string? PlantHint { get; set; }

    /// <summary>Cây máy tự nhận, chỉ khi khác cây người dùng chọn.</summary>
    [JsonPropertyName("auto_plant_name")]
    public string? AutoPlantName { get; set; }

    /// <summary>Gemini thấy cây khác kết quả của máy: mã cây, hoặc "other" khi ngoài 14 cây (chỉ có ở lượt khám).</summary>
    [JsonPropertyName("plant_doubt")]
    public string? PlantDoubt { get; set; }

    /// <summary>Máy phân vân giữa các cây nào, chỉ khi máy tự nhận cây khác cây người dùng chọn.</summary>
    [JsonPropertyName("plant_scores")]
    public List<PlantScoreDto>? PlantScores { get; set; }

    [JsonPropertyName("diagnosis_id")]
    public Guid? DiagnosisId { get; set; }

    [JsonPropertyName("is_ood")]
    public bool IsOod { get; set; }

    [JsonPropertyName("is_uncertain")]
    public bool IsUncertain { get; set; }

    [JsonPropertyName("warning")]
    public string? Warning { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }

    [JsonPropertyName("care_plan_id")]
    public Guid? CarePlanId { get; set; }

    [JsonPropertyName("care_plan_title")]
    public string? CarePlanTitle { get; set; }

    [JsonPropertyName("care_plan_warning")]
    public string? CarePlanWarning { get; set; }

    [JsonPropertyName("care_plan_mismatch")]
    public CarePlanMismatchDto? CarePlanMismatch { get; set; }

    [JsonPropertyName("recovery_status")]
    public string? RecoveryStatus { get; set; }

    [JsonPropertyName("requires_expert")]
    public bool RequiresExpert { get; set; }

    [JsonPropertyName("expert_notes")]
    public string? ExpertNotes { get; set; }

    [JsonPropertyName("expert_reviewed_at")]
    public DateTime? ExpertReviewedAt { get; set; }

    /// <summary>loi-code 13.3: bệnh đúng chuyên gia chọn khi kết luận model đoán sai; null nếu không có.</summary>
    [JsonPropertyName("expert_disease_name")]
    public string? ExpertDiseaseName { get; set; }

    [JsonPropertyName("expert_class_code")]
    public string? ExpertClassCode { get; set; }

    /// <summary>Bệnh model đoán lúc đầu; disease_name là bệnh đang áp dụng (theo chuyên gia nếu đã sửa).</summary>
    [JsonPropertyName("predicted_disease_name")]
    public string? PredictedDiseaseName { get; set; }

    /// <summary>Model tự báo chưa chắc; is_uncertain thì về false khi chuyên gia đã kết luận.</summary>
    [JsonPropertyName("predicted_uncertain")]
    public bool PredictedUncertain { get; set; }

    /// <summary>Kế hoạch đang gắn được lập cho bệnh model đoán sai, cần xem lại.</summary>
    [JsonPropertyName("care_plan_outdated")]
    public bool CarePlanOutdated { get; set; }

    /// <summary>Kết luận của chuyên gia: CORRECT | INCORRECT | INCONCLUSIVE. CORRECT thì trang không còn ẩn thuốc vì "chưa chắc".</summary>
    [JsonPropertyName("expert_verdict")]
    public string? ExpertVerdict { get; set; }

    [JsonPropertyName("result")]
    public DiagnoseResultDataDto? Result { get; set; }

    [JsonPropertyName("visual_evidence")]
    public VisualEvidenceDto? VisualEvidence { get; set; }

    [JsonPropertyName("treatment_guidelines")]
    public List<TreatmentStepDto> TreatmentGuidelines { get; set; } = new();

    [JsonPropertyName("recommended_products")]
    public List<ProductDto> RecommendedProducts { get; set; } = new();

    [JsonPropertyName("verified_sources")]
    public List<VerifiedSourceDto> VerifiedSources { get; set; } = new();
}

public class DiagnoseResultDataDto
{
    [JsonPropertyName("plant_name")]
    public string PlantName { get; set; } = string.Empty;

    [JsonPropertyName("disease_name")]
    public string DiseaseName { get; set; } = string.Empty;

    [JsonPropertyName("class_code")]
    public string ClassCode { get; set; } = string.Empty;

    [JsonPropertyName("confidence")]
    public float Confidence { get; set; }

    [JsonPropertyName("severity_level")]
    public string SeverityLevel { get; set; } = string.Empty;

    [JsonPropertyName("is_uncertain")]
    public bool IsUncertain { get; set; }

    [JsonPropertyName("confusion_group")]
    public string? ConfusionGroup { get; set; }

    [JsonPropertyName("warning")]
    public string? Warning { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }

    [JsonPropertyName("top3")]
    public List<Top3ItemDto> Top3 { get; set; } = new();
}

public class Top3ItemDto
{
    [JsonPropertyName("class_code")]
    public string ClassCode { get; set; } = string.Empty;

    [JsonPropertyName("disease_name")]
    public string DiseaseName { get; set; } = string.Empty;

    [JsonPropertyName("confidence")]
    public float Confidence { get; set; }
}

public class VisualEvidenceDto
{
    [JsonPropertyName("original_image_url")]
    public string OriginalImageUrl { get; set; } = string.Empty;

    [JsonPropertyName("gradcam_image_url")]
    public string? GradcamImageUrl { get; set; }
}

public class TreatmentStepDto
{
    [JsonPropertyName("step_order")]
    public int StepOrder { get; set; }

    [JsonPropertyName("action_title")]
    public string ActionTitle { get; set; } = string.Empty;

    [JsonPropertyName("instructions")]
    public string Instructions { get; set; } = string.Empty;

    [JsonPropertyName("isolation_days")]
    public string? IsolationDays { get; set; }

    /// <summary>B3: always | usable | blocked | needs_date theo số ngày tới lúc hái (HarvestPhiRule)</summary>
    [JsonPropertyName("harvest_status")]
    public string HarvestStatus { get; set; } = "always";
}

public class ProductDto
{
    [JsonPropertyName("id")]
    public int Id { get; set; }

    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("active_ingredient")]
    public string ActiveIngredient { get; set; } = string.Empty;

    [JsonPropertyName("price")]
    public decimal Price { get; set; }

    [JsonPropertyName("unit")]
    public string Unit { get; set; } = "Chai";

    [JsonPropertyName("image_url")]
    public string? ImageUrl { get; set; }

    [JsonPropertyName("dosage_instruction")]
    public string? DosageInstruction { get; set; }

    /// <summary>Thời gian cách ly trước khi hái (ngày), lấy từ Products.PhiDays</summary>
    [JsonPropertyName("phi_days")]
    public int? PhiDays { get; set; }

    /// <summary>"Hóa học", "Sinh học" hoặc "Vật tư canh tác" (Products.MedicineType)</summary>
    [JsonPropertyName("medicine_type")]
    public string MedicineType { get; set; } = "Hóa học";

    /// <summary>B3: always | usable | blocked | needs_date theo số ngày tới lúc hái (HarvestPhiRule)</summary>
    [JsonPropertyName("harvest_status")]
    public string HarvestStatus { get; set; } = "needs_date";
}

public class VerifiedSourceDto
{
    [JsonPropertyName("organization")]
    public string Organization { get; set; } = string.Empty;

    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("url")]
    public string Url { get; set; } = string.Empty;
}

public class DiagnosisHistoryItemDto
{
    [JsonPropertyName("id")]
    public Guid Id { get; set; }

    [JsonPropertyName("created_at")]
    public DateTime CreatedAt { get; set; }

    [JsonPropertyName("plant_name")]
    public string PlantName { get; set; } = string.Empty;

    [JsonPropertyName("disease_name")]
    public string DiseaseName { get; set; } = string.Empty;

    [JsonPropertyName("class_code")]
    public string ClassCode { get; set; } = string.Empty;

    [JsonPropertyName("confidence")]
    public float Confidence { get; set; }

    [JsonPropertyName("is_uncertain")]
    public bool IsUncertain { get; set; }

    [JsonPropertyName("confusion_group")]
    public string? ConfusionGroup { get; set; }

    [JsonPropertyName("requires_expert")]
    public bool RequiresExpert { get; set; }

    [JsonPropertyName("expert_notes")]
    public string? ExpertNotes { get; set; }

    [JsonPropertyName("expert_reviewed_at")]
    public DateTime? ExpertReviewedAt { get; set; }

    /// <summary>loi-code 13.3: bệnh đúng chuyên gia chọn khi kết luận model đoán sai; null nếu không có.</summary>
    [JsonPropertyName("expert_disease_name")]
    public string? ExpertDiseaseName { get; set; }

    [JsonPropertyName("expert_class_code")]
    public string? ExpertClassCode { get; set; }

    /// <summary>Bệnh model đoán lúc đầu; disease_name là bệnh đang áp dụng (theo chuyên gia nếu đã sửa).</summary>
    [JsonPropertyName("predicted_disease_name")]
    public string? PredictedDiseaseName { get; set; }

    [JsonPropertyName("recovery_status")]
    public string? RecoveryStatus { get; set; }

    [JsonPropertyName("care_plan_id")]
    public Guid? CarePlanId { get; set; }

    [JsonPropertyName("care_plan_title")]
    public string? CarePlanTitle { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }

    [JsonPropertyName("original_image_url")]
    public string OriginalImageUrl { get; set; } = string.Empty;

    [JsonPropertyName("gradcam_image_url")]
    public string? GradcamImageUrl { get; set; }
}

public class DiagnosisHistoryResponseDto
{
    [JsonPropertyName("total_records")]
    public int TotalRecords { get; set; }

    [JsonPropertyName("page")]
    public int Page { get; set; }

    [JsonPropertyName("page_size")]
    public int PageSize { get; set; }

    [JsonPropertyName("items")]
    public List<DiagnosisHistoryItemDto> Items { get; set; } = new();
}

public class CarePlanMismatchDto
{
    [JsonPropertyName("plan_id")]
    public Guid PlanId { get; set; }

    [JsonPropertyName("plan_title")]
    public string PlanTitle { get; set; } = string.Empty;

    [JsonPropertyName("plan_plant_name")]
    public string PlanPlantName { get; set; } = string.Empty;

    [JsonPropertyName("detected_plant_name")]
    public string DetectedPlantName { get; set; } = string.Empty;
}

public class UpdateDiagnosisRecoveryRequestDto
{
    [JsonPropertyName("care_plan_id")]
    public Guid? CarePlanId { get; set; }

    [JsonPropertyName("clear_care_plan_id")]
    public bool ClearCarePlanId { get; set; }

    [JsonPropertyName("recovery_status")]
    public string? RecoveryStatus { get; set; }

    [JsonPropertyName("clear_recovery_status")]
    public bool ClearRecoveryStatus { get; set; }
}

#endregion

/// <summary>UAT 20/12 lỗi 5: máy nhận đúng bệnh nhưng sai cây. Cùng một bệnh trên cây khác để người dùng chọn lại.</summary>
public class ClassOptionDto
{
    [JsonPropertyName("class_code")]
    public string ClassCode { get; set; } = string.Empty;

    [JsonPropertyName("plant_name")]
    public string PlantName { get; set; } = string.Empty;

    [JsonPropertyName("disease_name")]
    public string DiseaseName { get; set; } = string.Empty;
}

/// <summary>Cách chữa của một mã bệnh, dùng khi người dùng sửa tên cây ở trang kết quả.</summary>
public class ClassGuideDto
{
    [JsonPropertyName("class_code")]
    public string ClassCode { get; set; } = string.Empty;

    [JsonPropertyName("plant_name")]
    public string PlantName { get; set; } = string.Empty;

    [JsonPropertyName("disease_name")]
    public string DiseaseName { get; set; } = string.Empty;

    [JsonPropertyName("treatment_guidelines")]
    public List<TreatmentStepDto> TreatmentGuidelines { get; set; } = new();

    [JsonPropertyName("recommended_products")]
    public List<ProductDto> RecommendedProducts { get; set; } = new();

    [JsonPropertyName("verified_sources")]
    public List<VerifiedSourceDto> VerifiedSources { get; set; } = new();

    /// <summary>Cùng bệnh này trên các cây khác (không gồm cây của chính mã này).</summary>
    [JsonPropertyName("other_plants")]
    public List<ClassOptionDto> OtherPlants { get; set; } = new();

    /// <summary>Mã cùng bệnh trên cây khác: cùng phần sau "___" ("Potato___Early_blight" và "Tomato___Early_blight").</summary>
    public static List<string> SameDiseaseOtherPlants(string classCode, IEnumerable<string> allClassCodes)
    {
        var sep = classCode.IndexOf("___", StringComparison.Ordinal);
        if (sep <= 0) return new();
        var suffix = classCode[(sep + 3)..];
        return allClassCodes
            .Where(c => !string.Equals(c, classCode, StringComparison.OrdinalIgnoreCase))
            .Where(c =>
            {
                var i = c.IndexOf("___", StringComparison.Ordinal);
                return i > 0 && string.Equals(c[(i + 3)..], suffix, StringComparison.OrdinalIgnoreCase);
            })
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(c => c, StringComparer.Ordinal)
            .ToList();
    }
}
