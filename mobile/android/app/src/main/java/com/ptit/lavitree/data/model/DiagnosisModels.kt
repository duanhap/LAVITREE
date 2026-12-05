package com.ptit.lavitree.data.model

import com.google.gson.annotations.SerializedName

/**
 * 4 trạng thái chẩn đoán SSOT (docs/spec/classes.md Mục 4 & ui-ux.md Mục 4).
 * Thứ tự ưu tiên tuyệt đối: OOD -> UNCERTAIN -> CONFUSION -> REFERENCE.
 */
enum class DiagnosisStatus {
    REFERENCE,
    CONFUSION,
    UNCERTAIN,
    OOD
}

/**
 * Hàm duy nhất suy ra trạng thái chẩn đoán từ phản hồi API (đồng nhất với `status.ts` trên Web).
 */
fun resolveDiagnosisStatus(
    isOod: Boolean,
    isUncertain: Boolean,
    confusionGroup: String?
): DiagnosisStatus = when {
    isOod -> DiagnosisStatus.OOD
    isUncertain -> DiagnosisStatus.UNCERTAIN
    !confusionGroup.isNullOrBlank() -> DiagnosisStatus.CONFUSION
    else -> DiagnosisStatus.REFERENCE
}

/**
 * Các câu chữ cố định khớp nguyên văn `docs/spec/screens.md` & `docs/spec/classes.md`.
 */
object DiagnosisConstants {
    const val DISCLAIMER_TEXT =
        "Kết quả là gợi ý tham khảo, không thay thế chẩn đoán của chuyên gia."
    const val GRADCAM_CAPTION =
        "Vùng màu đỏ là nơi mô hình chú ý nhiều nhất, không phải ranh giới chính xác của vết bệnh."
    const val UNCERTAIN_PRODUCTS_NOTE =
        "Chỉ tham khảo sau khi chuyên gia xác nhận bệnh"
    const val GUEST_HISTORY_PROMPT =
        "Đăng nhập để lưu lịch sử khám lá và theo dõi vườn của bạn."
}

/**
 * DTOs khớp `docs/architecture/api-contracts.md` Mục 3.1, 3.2, 3.4.1, 3.8 và `DiagnosisDtos.cs`.
 * Mọi trường server có thể bỏ trống hoặc null đều khai báo nullable để không vỡ Gson ở runtime.
 */
data class DiagnosisResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("diagnosis_id") val diagnosisId: String? = null,
    @SerializedName("is_ood") val isOod: Boolean = false,
    @SerializedName("is_uncertain") val isUncertain: Boolean = false,
    @SerializedName("warning") val warning: String? = null,
    @SerializedName("notes") val notes: String? = null,
    @SerializedName("requires_expert") val requiresExpert: Boolean = false,
    @SerializedName("expert_notes") val expertNotes: String? = null,
    @SerializedName("expert_reviewed_at") val expertReviewedAt: String? = null,
    @SerializedName("result") val result: DiagnosisResultDto? = null,
    @SerializedName("visual_evidence") val visualEvidence: VisualEvidenceDto? = null,
    @SerializedName("treatment_guidelines") val treatmentGuidelines: List<TreatmentStepDto>? = null,
    @SerializedName("recommended_products") val recommendedProducts: List<ProductDto>? = null,
    @SerializedName("verified_sources") val verifiedSources: List<VerifiedSourceDto>? = null
) {
    fun resolveStatus(): DiagnosisStatus = resolveDiagnosisStatus(
        isOod = isOod,
        isUncertain = isUncertain || (result?.isUncertain == true),
        confusionGroup = result?.confusionGroup
    )

    fun effectiveWarning(): String? =
        warning?.takeIf { it.isNotBlank() } ?: result?.warning?.takeIf { it.isNotBlank() }

    fun isHealthyClass(): Boolean =
        result?.classCode?.lowercase()?.endsWith("healthy") == true
}

data class DiagnosisResultDto(
    @SerializedName("plant_name") val plantName: String? = null,
    @SerializedName("disease_name") val diseaseName: String? = null,
    @SerializedName("class_code") val classCode: String? = null,
    @SerializedName("confidence") val confidence: Float = 0f,
    @SerializedName("severity_level") val severityLevel: String? = null,
    @SerializedName("is_uncertain") val isUncertain: Boolean = false,
    @SerializedName("confusion_group") val confusionGroup: String? = null,
    @SerializedName("warning") val warning: String? = null,
    @SerializedName("notes") val notes: String? = null,
    @SerializedName("top3") val top3: List<Top3ItemDto>? = null
)

data class Top3ItemDto(
    @SerializedName("class_code") val classCode: String? = null,
    @SerializedName("disease_name") val diseaseName: String? = null,
    @SerializedName("confidence") val confidence: Float = 0f
)

data class VisualEvidenceDto(
    @SerializedName("original_image_url") val originalImageUrl: String? = null,
    @SerializedName("gradcam_image_url") val gradcamImageUrl: String? = null
)

data class TreatmentStepDto(
    @SerializedName(value = "step_order", alternate = ["stepOrder"]) val stepOrder: Int = 0,
    @SerializedName(value = "action_title", alternate = ["actionTitle"]) val actionTitle: String? = null,
    @SerializedName("instructions") val instructions: String? = null,
    @SerializedName(value = "isolation_days", alternate = ["isolationDays"]) val isolationDays: String? = null
)

data class ProductDto(
    @SerializedName("id") val id: Int = 0,
    @SerializedName("name") val name: String? = null,
    @SerializedName(value = "active_ingredient", alternate = ["activeIngredient"]) val activeIngredient: String? = null,
    @SerializedName("price") val price: Double = 0.0,
    @SerializedName("unit") val unit: String? = null,
    @SerializedName(value = "image_url", alternate = ["imageUrl"]) val imageUrl: String? = null,
    @SerializedName(value = "dosage_instruction", alternate = ["dosageInstruction"]) val dosageInstruction: String? = null
)

data class VerifiedSourceDto(
    @SerializedName("organization") val organization: String? = null,
    @SerializedName("title") val title: String? = null,
    @SerializedName("url") val url: String? = null
)

data class RequestExpertRequest(
    @SerializedName("farmer_notes") val farmerNotes: String? = null
)

data class RequestExpertResponse(
    @SerializedName("diagnosis_id") val diagnosisId: String? = null,
    @SerializedName("requires_expert") val requiresExpert: Boolean = false,
    @SerializedName("farmer_notes") val farmerNotes: String? = null,
    @SerializedName("message") val message: String? = null
)

/** Mục 3.2: lịch sử trả về dạng phân trang. */
data class DiagnosisHistoryPage(
    @SerializedName("total_records") val totalRecords: Int = 0,
    @SerializedName("page") val page: Int = 1,
    @SerializedName("page_size") val pageSize: Int = 0,
    @SerializedName("items") val items: List<DiagnosisHistoryItemDto>? = null
)

data class DiagnosisHistoryItemDto(
    @SerializedName("id") val id: String? = null,
    @SerializedName("created_at") val createdAt: String? = null,
    @SerializedName("plant_name") val plantName: String? = null,
    @SerializedName("disease_name") val diseaseName: String? = null,
    @SerializedName("class_code") val classCode: String? = null,
    @SerializedName("confidence") val confidence: Float = 0f,
    @SerializedName("is_uncertain") val isUncertain: Boolean = false,
    @SerializedName("confusion_group") val confusionGroup: String? = null,
    @SerializedName("requires_expert") val requiresExpert: Boolean = false,
    @SerializedName("recovery_status") val recoveryStatus: String? = null,
    @SerializedName("original_image_url") val originalImageUrl: String? = null,
    @SerializedName("gradcam_image_url") val gradcamImageUrl: String? = null
)

/** Mục 3.4.1 (`DiseasesController.cs` trả camelCase; khai báo alternate snake_case để bền vững). */
data class DiseaseSummaryDto(
    @SerializedName("id") val id: Int = 0,
    @SerializedName(value = "plantId", alternate = ["plant_id"]) val plantId: Int? = null,
    @SerializedName(value = "plantName", alternate = ["plant_name"]) val plantName: String? = null,
    @SerializedName(value = "classCode", alternate = ["class_code"]) val classCode: String? = null,
    @SerializedName(value = "commonNameVi", alternate = ["common_name_vi"]) val commonNameVi: String? = null,
    @SerializedName(value = "pathogenType", alternate = ["pathogen_type"]) val pathogenType: String? = null,
    @SerializedName(value = "pathogenName", alternate = ["pathogen_name"]) val pathogenName: String? = null,
    @SerializedName(value = "approvedKnowledgeCount", alternate = ["approved_knowledge_count"]) val approvedKnowledgeCount: Int = 0,
    @SerializedName(value = "handbookStatus", alternate = ["handbook_status"]) val handbookStatus: String? = null,
    @SerializedName("symptoms") val symptoms: String? = null,
    @SerializedName("prevention") val prevention: String? = null,
    @SerializedName(value = "severityLevel", alternate = ["severity_level"]) val severityLevel: Int? = null
)
