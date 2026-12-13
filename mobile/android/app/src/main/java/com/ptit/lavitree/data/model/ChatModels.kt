package com.ptit.lavitree.data.model

import android.net.Uri
import com.google.gson.annotations.SerializedName

/**
 * DTOs cho phân hệ Trợ lý AI Lavi (SSOT: `docs/architecture/api-contracts.md` Mục 4.1 & 4.6,
 * đối chiếu trực tiếp `backend/agent-service/app/main.py` & `ChatHistoryController.cs`).
 */
data class ImageContextTopDto(
    @SerializedName("class_code") val classCode: String,
    @SerializedName("disease_name") val diseaseName: String = "",
    @SerializedName("confidence") val confidence: Float
)

data class ImageContextDto(
    @SerializedName("class_code") val classCode: String,
    @SerializedName("disease_name") val diseaseName: String = "",
    @SerializedName("plant_name") val plantName: String = "",
    @SerializedName("confidence") val confidence: Float,
    @SerializedName("is_uncertain") val isUncertain: Boolean = false,
    @SerializedName("confusion_group") val confusionGroup: String? = null,
    @SerializedName("top3") val top3: List<ImageContextTopDto> = emptyList()
)

data class ChatRequest(
    @SerializedName("message") val message: String,
    @SerializedName("conversation_id") val conversationId: String? = null,
    @SerializedName("location") val location: String? = null,
    @SerializedName("harvest_days_left") val harvestDaysLeft: Int? = null,
    @SerializedName("current_disease_code") val currentDiseaseCode: String? = null,
    @SerializedName("image_context") val imageContext: ImageContextDto? = null
)

data class CitationDto(
    @SerializedName("source_id") val sourceId: String? = null,
    @SerializedName("source_title") val sourceTitle: String? = null,
    @SerializedName("organization") val organization: String? = null,
    @SerializedName("source_url") val sourceUrl: String? = null,
    @SerializedName("excerpt") val excerpt: String? = null,
    @SerializedName("unit_type") val unitType: String? = null,
    @SerializedName("is_verbatim") val isVerbatim: Boolean = false
)

data class ReferenceImageDto(
    @SerializedName("image_url") val imageUrl: String? = null,
    @SerializedName("caption") val caption: String? = null,
    @SerializedName("plant_part") val plantPart: String? = null,
    @SerializedName(value = "credit", alternate = ["organization"]) val credit: String? = null,
    @SerializedName(value = "license_note", alternate = ["license_type"]) val licenseNote: String? = null,
    @SerializedName("source_url") val sourceUrl: String? = null
)

data class SuggestedProductDto(
    @SerializedName(value = "product_id", alternate = ["id"]) val productId: Int = 0,
    @SerializedName(value = "product_name", alternate = ["name"]) val productName: String? = null,
    @SerializedName("active_ingredient") val activeIngredient: String? = null,
    @SerializedName("image_url") val imageUrl: String? = null,
    @SerializedName("phi_days") val phiDays: Int? = null,
    @SerializedName("rain_resistant") val rainResistant: Boolean = false,
    @SerializedName("availability") val availability: String? = null
)

enum class TraceStepType {
    THOUGHT,
    ACTION,
    OBSERVATION
}

data class TraceStepItem(
    val step: Int,
    val type: TraceStepType,
    val title: String,
    val detail: String? = null,
    val isCompleted: Boolean = true
)

data class ChatMessageItem(
    val id: String,
    val isUser: Boolean,
    val text: String,
    val timestamp: Long = System.currentTimeMillis(),
    val traceId: String? = null,
    val traceSteps: List<TraceStepItem> = emptyList(),
    val citations: List<CitationDto> = emptyList(),
    val referenceImages: List<ReferenceImageDto> = emptyList(),
    val suggestedProducts: List<SuggestedProductDto> = emptyList(),
    val isDraft: Boolean = false,
    val guardrailTriggered: String? = null,
    val isOfflineFallback: Boolean = false,
    val latencyMs: Long? = null,
    val isStreaming: Boolean = false,
    val interruptedError: String? = null,
    val localImageUri: Uri? = null,
    val imageDiagnosisSummary: String? = null
)

/**
 * Sự kiện stream SSE từ `POST /api/v1/agent/chat`.
 */
sealed class AgentSseEvent {
    data class TraceStart(
        val traceId: String,
        val conversationId: String?
    ) : AgentSseEvent()

    data class Thought(
        val step: Int,
        val thought: String
    ) : AgentSseEvent()

    data class Action(
        val step: Int,
        val tool: String,
        val paramsSummary: String?
    ) : AgentSseEvent()

    data class Observation(
        val step: Int,
        val resultSummary: String?
    ) : AgentSseEvent()

    data class Delta(
        val token: String
    ) : AgentSseEvent()

    data class FinalAnswer(
        val traceId: String?,
        val answer: String,
        val guardrailTriggered: String?,
        val isOfflineFallback: Boolean,
        val citations: List<CitationDto>,
        val referenceImages: List<ReferenceImageDto>,
        val suggestedProducts: List<SuggestedProductDto>,
        val totalLatencyMs: Long?
    ) : AgentSseEvent()

    data class StreamError(
        val message: String,
        val httpCode: Int? = null
    ) : AgentSseEvent()
}

// ======================== PERSISTENT CHAT MEMORY & FARMER PROFILE (TASK-14) ========================

data class ChatSessionsResponse(
    @SerializedName("total") val total: Int = 0,
    @SerializedName("items") val items: List<ChatSessionSummaryDto>? = null
)

data class ChatSessionSummaryDto(
    @SerializedName("conversation_id") val conversationId: String = "",
    @SerializedName("title") val title: String? = null,
    @SerializedName("summary") val summary: String? = null,
    @SerializedName("disease_code") val diseaseCode: String? = null,
    @SerializedName("location") val location: String? = null,
    @SerializedName("harvest_days_left") val harvestDaysLeft: Int? = null,
    @SerializedName("turn_count") val turnCount: Int = 0,
    @SerializedName("created_at") val createdAt: String? = null,
    @SerializedName("updated_at") val updatedAt: String? = null,
    @SerializedName("last_message_at") val lastMessageAt: String? = null
)

data class PersistedMessageMetadataDto(
    @SerializedName("trace_id") val traceId: String? = null,
    @SerializedName("citations") val citations: List<CitationDto>? = null,
    @SerializedName("reference_images") val referenceImages: List<ReferenceImageDto>? = null,
    @SerializedName("suggested_products") val suggestedProducts: List<SuggestedProductDto>? = null,
    @SerializedName("guardrail_triggered") val guardrailTriggered: String? = null,
    @SerializedName("is_offline_fallback") val isOfflineFallback: Boolean = false
)

data class PersistedChatMessageDto(
    @SerializedName("id") val id: String? = null,
    @SerializedName("role") val role: String = "user",
    @SerializedName("content") val content: String = "",
    @SerializedName("metadata") val metadata: PersistedMessageMetadataDto? = null,
    @SerializedName("sequence_number") val sequenceNumber: Int = 0,
    @SerializedName("created_at") val createdAt: String? = null
)

data class ChatSessionDetailDto(
    @SerializedName("conversation_id") val conversationId: String = "",
    @SerializedName("title") val title: String? = null,
    @SerializedName("summary") val summary: String? = null,
    @SerializedName("disease_code") val diseaseCode: String? = null,
    @SerializedName("location") val location: String? = null,
    @SerializedName("harvest_days_left") val harvestDaysLeft: Int? = null,
    @SerializedName("turn_count") val turnCount: Int = 0,
    @SerializedName("messages") val messages: List<PersistedChatMessageDto>? = null
)

data class FarmerProfileDto(
    @SerializedName("default_location") val defaultLocation: String? = null,
    @SerializedName("primary_crops") val primaryCrops: List<String>? = null,
    @SerializedName("is_vietgap") val isVietGap: Boolean = false,
    @SerializedName("is_organic") val isOrganic: Boolean = false,
    @SerializedName("farm_notes") val farmNotes: String? = null,
    @SerializedName("updated_at") val updatedAt: String? = null
)

data class UpsertFarmerProfileRequest(
    @SerializedName("default_location") val defaultLocation: String?,
    @SerializedName("primary_crops") val primaryCrops: List<String>,
    @SerializedName("is_vietgap") val isVietGap: Boolean,
    @SerializedName("is_organic") val isOrganic: Boolean,
    @SerializedName("farm_notes") val farmNotes: String?
)

/**
 * Tách thẻ `[DRAFT_RECOMMENDATION]` ra khỏi nội dung trả lời để hiển thị thành banner riêng.
 */
object ChatAnswerFormatting {
    private const val DRAFT_TAG = "[DRAFT_RECOMMENDATION]"

    /**
     * Dùng được cho cả nội dung đang stream: nhãn có thể bị cắt qua nhiều token, nên phần đầu
     * nhãn còn dở ở cuối chuỗi (vd `[DRAFT_RECO`) cũng bị ẩn cho tới khi nhận đủ.
     */
    fun extractDraftTag(rawText: String): Pair<Boolean, String> {
        val hasTag = rawText.contains(DRAFT_TAG)
        val withoutTag = if (hasTag) {
            rawText.replace(DRAFT_TAG, "").trimStart('\n', '\r', ' ')
        } else {
            rawText
        }
        val partialLength = (DRAFT_TAG.length - 1 downTo 1)
            .firstOrNull { withoutTag.endsWith(DRAFT_TAG.substring(0, it)) } ?: 0
        return hasTag to withoutTag.dropLast(partialLength)
    }
}
