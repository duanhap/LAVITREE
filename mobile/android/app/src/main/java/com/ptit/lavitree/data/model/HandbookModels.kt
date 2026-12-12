package com.ptit.lavitree.data.model

import com.google.gson.Gson
import com.google.gson.annotations.SerializedName
import com.google.gson.reflect.TypeToken

/**
 * DTOs cho phân hệ Sổ tay Bệnh học & Cẩm nang Biên tập (TASK-20 & TASK-27).
 * Hỗ trợ cả camelCase (`DiseasesController.cs`) và snake_case (`HandbookController.cs`, `KnowledgeController.cs`).
 */
data class DiseaseDetailDto(
    @SerializedName("id") val id: Int = 0,
    @SerializedName(value = "classCode", alternate = ["class_code"]) val classCode: String = "",
    @SerializedName(value = "plantName", alternate = ["plant_name"]) val plantName: String? = null,
    @SerializedName(value = "commonNameVi", alternate = ["common_name_vi"]) val commonNameVi: String? = null,
    @SerializedName(value = "pathogenType", alternate = ["pathogen_type"]) val pathogenType: String? = null,
    @SerializedName(value = "pathogenName", alternate = ["pathogen_name"]) val pathogenName: String? = null,
    @SerializedName(value = "severityLevel", alternate = ["severity_level"]) val severityLevel: Int? = null,
    @SerializedName("symptoms") val symptoms: String? = null,
    @SerializedName(value = "captureTip", alternate = ["capture_tip"]) val captureTip: String? = null,
    @SerializedName("prevention") val prevention: String? = null,
    @SerializedName(value = "treatmentPlans", alternate = ["treatment_plans"]) val treatmentPlans: List<TreatmentStepDto>? = null,
    @SerializedName("products") val products: List<ProductDto>? = null
)

data class HandbookFaqItem(
    @SerializedName("question") val question: String? = null,
    @SerializedName("answer") val answer: String? = null
)

/**
 * Khớp `HandbookController.GetPublicArticle`: trả các trường phẳng ở cấp gốc + `faq_json` dạng chuỗi JSON.
 */
data class HandbookArticleResponse(
    @SerializedName("is_fallback") val isFallback: Boolean = true,
    @SerializedName("id") val id: Int? = null,
    @SerializedName("disease_id") val diseaseId: Int? = null,
    @SerializedName("class_code") val classCode: String? = null,
    @SerializedName("title") val title: String? = null,
    @SerializedName("summary") val summary: String? = null,
    @SerializedName("content_markdown") val contentMarkdown: String? = null,
    @SerializedName("author_name") val authorName: String? = null,
    @SerializedName("faq_json") val faqJson: String? = null,
    @SerializedName("status") val status: String? = null,
    @SerializedName("review_reason") val reviewReason: String? = null,
    @SerializedName("published_at") val publishedAt: String? = null,
    @SerializedName("updated_at") val updatedAt: String? = null
) {
    fun hasPublishedEditorial(): Boolean =
        !isFallback && !contentMarkdown.isNullOrBlank()

    fun parseFaqItems(gson: Gson = Gson()): List<HandbookFaqItem> {
        val raw = faqJson?.trim() ?: return emptyList()
        if (raw.isEmpty() || raw == "[]") return emptyList()
        return runCatching {
            val type = object : TypeToken<List<HandbookFaqItem>>() {}.type
            gson.fromJson<List<HandbookFaqItem>>(raw, type).orEmpty()
                .filter { !it.question.isNullOrBlank() && !it.answer.isNullOrBlank() }
        }.getOrDefault(emptyList())
    }
}

/**
 * Một phần tử của `GET /api/v1/knowledge/sources`. Core trả mảng JSON thuần với khóa camelCase
 * (`KnowledgeController.GetSources`); khóa snake_case giữ làm dự phòng theo api-contracts Mục 3.3.
 */
data class KnowledgeSourceItemDto(
    @SerializedName("id") val id: String = "",
    @SerializedName("modelClass", alternate = ["model_class"]) val modelClass: String? = null,
    @SerializedName("organization") val organization: String? = null,
    @SerializedName("sourceTitle", alternate = ["source_title"]) val sourceTitle: String? = null,
    @SerializedName("sourceUrl", alternate = ["source_url"]) val sourceUrl: String? = null,
    @SerializedName("evidenceText", alternate = ["evidence_text"]) val evidenceText: String? = null,
    @SerializedName("unitType", alternate = ["unit_type"]) val unitType: String? = null,
    @SerializedName("isVerbatim", alternate = ["is_verbatim"]) val isVerbatim: Boolean = false,
    @SerializedName("sourceQuality", alternate = ["source_quality"]) val sourceQuality: String? = null
)

data class KnowledgeImageDto(
    @SerializedName("id") val id: Int = 0,
    @SerializedName("model_class") val modelClass: String? = null,
    @SerializedName("plant_name") val plantName: String? = null,
    @SerializedName("disease_name") val diseaseName: String? = null,
    @SerializedName("source_url") val sourceUrl: String? = null,
    @SerializedName("image_url") val imageUrl: String? = null,
    @SerializedName("caption") val caption: String? = null,
    @SerializedName("plant_part") val plantPart: String? = null,
    @SerializedName("credit") val credit: String? = null,
    @SerializedName("license_note") val licenseNote: String? = null
)
