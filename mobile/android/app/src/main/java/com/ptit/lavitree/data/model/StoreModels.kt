package com.ptit.lavitree.data.model

import com.google.gson.annotations.SerializedName

/**
 * DTOs cho Cửa hàng Vật tư Nông nghiệp, Liều theo cây/bệnh (`resolved_usage` TASK-32),
 * Giỏ hàng & Đặt hàng COD (`api-contracts.md` Mục 3.4 & 3.6).
 */
data class ResolvedUsageDto(
    @SerializedName("scope") val scope: String? = null, // DISEASE | PLANT | PACKAGE | NONE
    @SerializedName("plant_name") val plantName: String? = null,
    @SerializedName("dosage_instruction") val dosageInstruction: String? = null,
    @SerializedName("dose_text") val doseText: String? = null,
    @SerializedName("method") val method: String? = null,
    @SerializedName("time_of_day") val timeOfDay: List<String>? = null,
    @SerializedName("source_url") val sourceUrl: String? = null,
    @SerializedName("is_verified") val isVerified: Boolean = false
)

data class UsageRuleEntryDto(
    @SerializedName("rule_id") val ruleId: Int? = null,
    @SerializedName("scope") val scope: String? = null,
    @SerializedName("plant_name") val plantName: String? = null,
    @SerializedName("dosage_instruction") val dosageInstruction: String? = null,
    @SerializedName("source_url") val sourceUrl: String? = null,
    @SerializedName("is_verified") val isVerified: Boolean = false
)

data class UsageProfileDto(
    @SerializedName("dose_amount") val doseAmount: Double? = null,
    @SerializedName("dose_unit") val doseUnit: String? = null,
    @SerializedName("water_liters") val waterLiters: Double? = null,
    @SerializedName("dose_text") val doseText: String? = null,
    @SerializedName("method") val method: String? = null,
    @SerializedName("time_of_day") val timeOfDay: List<String>? = null,
    @SerializedName("weather_note") val weatherNote: String? = null,
    @SerializedName("avoid_rain_hours") val avoidRainHours: Int? = null,
    @SerializedName("safety_note") val safetyNote: String? = null,
    @SerializedName("plant_rules") val plantRules: Map<String, UsageRuleEntryDto>? = null,
    @SerializedName("disease_rules") val diseaseRules: Map<String, UsageRuleEntryDto>? = null
)

data class MedicineItemDto(
    @SerializedName("id") val id: Int = 0,
    @SerializedName("name") val name: String = "",
    @SerializedName("active_ingredient") val activeIngredient: String? = null,
    @SerializedName("medicine_type") val medicineType: String = "Hóa học",
    @SerializedName("price") val price: Double = 0.0,
    @SerializedName("unit") val unit: String? = null,
    @SerializedName("dosage_instruction") val dosageInstruction: String? = null,
    @SerializedName("phi_days") val phiDays: Int? = null,
    @SerializedName("is_allowed") val isAllowed: Boolean = true,
    @SerializedName("rain_resistant") val rainResistant: Boolean = false,
    @SerializedName("stock_quantity") val stockQuantity: Int = 0,
    @SerializedName("availability") val availability: String = "IN_STOCK",
    @SerializedName("info_source_url") val infoSourceUrl: String? = null,
    @SerializedName("image_url") val imageUrl: String? = null,
    @SerializedName("target_diseases") val targetDiseases: List<String>? = null,
    @SerializedName("usage_profile") val usageProfile: UsageProfileDto? = null,
    @SerializedName("resolved_usage") val resolvedUsage: ResolvedUsageDto? = null
) {
    val canPurchase: Boolean
        get() = isAllowed &&
            !availability.equals("NOT_SOLD", ignoreCase = true) &&
            !availability.equals("OUT_OF_STOCK", ignoreCase = true) &&
            stockQuantity > 0
}

data class MedicineSearchResponse(
    @SerializedName("total") val total: Int = 0,
    @SerializedName("disease_code") val diseaseCode: String? = null,
    @SerializedName("is_fallback") val isFallback: Boolean = false,
    @SerializedName("items") val items: List<MedicineItemDto>? = null
)

data class MedicineTargetDiseaseDto(
    @SerializedName("class_code") val classCode: String = "",
    @SerializedName("plant_name") val plantName: String? = null,
    @SerializedName("disease_name") val diseaseName: String? = null
)

data class MedicineDetailDto(
    @SerializedName("id") val id: Int = 0,
    @SerializedName("name") val name: String = "",
    @SerializedName("medicine_type") val medicineType: String = "Hóa học",
    @SerializedName("active_ingredient") val activeIngredient: String? = null,
    @SerializedName("price") val price: Double = 0.0,
    @SerializedName("unit") val unit: String? = null,
    @SerializedName("dosage_instruction") val dosageInstruction: String? = null,
    @SerializedName("phi_days") val phiDays: Int? = null,
    @SerializedName("is_allowed") val isAllowed: Boolean = true,
    @SerializedName("rain_resistant") val rainResistant: Boolean = false,
    @SerializedName("stock_quantity") val stockQuantity: Int = 0,
    @SerializedName("availability") val availability: String = "IN_STOCK",
    @SerializedName("info_source_url") val infoSourceUrl: String? = null,
    @SerializedName("image_url") val imageUrl: String? = null,
    @SerializedName("usage_profile") val usageProfile: UsageProfileDto? = null,
    @SerializedName("target_diseases") val targetDiseases: List<String>? = null,
    @SerializedName("diseases") val diseases: List<MedicineTargetDiseaseDto>? = null
) {
    val canPurchase: Boolean
        get() = isAllowed &&
            !availability.equals("NOT_SOLD", ignoreCase = true) &&
            !availability.equals("OUT_OF_STOCK", ignoreCase = true) &&
            stockQuantity > 0

    fun toCartItem(quantity: Int = 1): CartItem = CartItem(
        productId = id,
        name = name,
        unit = unit ?: "Chai",
        price = price,
        imageUrl = imageUrl,
        stockQuantity = stockQuantity,
        quantity = quantity
    )
}

data class MedicineEvidenceDto(
    @SerializedName("suggestion_id") val suggestionId: Int = 0,
    @SerializedName("knowledge_source_id") val knowledgeSourceId: String? = null,
    @SerializedName("model_class") val modelClass: String? = null,
    @SerializedName("plant_name") val plantName: String? = null,
    @SerializedName("disease_name") val diseaseName: String? = null,
    @SerializedName("mention_text") val mentionText: String? = null,
    @SerializedName("unit_type") val unitType: String? = null,
    @SerializedName("evidence_text") val evidenceText: String? = null,
    @SerializedName("is_verbatim") val isVerbatim: Boolean = false,
    @SerializedName("source_url") val sourceUrl: String? = null,
    @SerializedName("source_title") val sourceTitle: String? = null,
    @SerializedName("organization") val organization: String? = null,
    @SerializedName("published_date") val publishedDate: String? = null,
    @SerializedName("is_approved") val isApproved: Boolean = true
)

data class CartItem(
    val productId: Int,
    val name: String,
    val unit: String,
    val price: Double,
    val imageUrl: String?,
    val stockQuantity: Int,
    val quantity: Int
) {
    val lineTotal: Double get() = price * quantity
}

data class CreateOrderItemRequest(
    @SerializedName("product_id") val productId: Int,
    @SerializedName("quantity") val quantity: Int
)

data class CreateOrderRequest(
    @SerializedName("items") val items: List<CreateOrderItemRequest>,
    @SerializedName("receiver_name") val receiverName: String,
    @SerializedName("phone_number") val phoneNumber: String,
    @SerializedName("shipping_address") val shippingAddress: String,
    @SerializedName("notes") val notes: String? = null,
    @SerializedName("payment_method") val paymentMethod: String = "COD"
)

data class OrderItemResponseDto(
    @SerializedName("product_id") val productId: Int = 0,
    @SerializedName("product_name") val productName: String = "",
    @SerializedName("quantity") val quantity: Int = 0,
    @SerializedName("unit_price") val unitPrice: Double = 0.0,
    @SerializedName("total_price") val totalPrice: Double = 0.0
)

data class OrderResponseDto(
    @SerializedName("order_id") val orderId: String = "",
    @SerializedName("total_amount") val totalAmount: Double = 0.0,
    @SerializedName("payment_method") val paymentMethod: String = "COD",
    @SerializedName("order_status") val orderStatus: String = "Pending",
    @SerializedName("receiver_name") val receiverName: String? = null,
    @SerializedName("notes") val notes: String? = null,
    @SerializedName("shipping_address") val shippingAddress: String? = null,
    @SerializedName("phone_number") val phoneNumber: String? = null,
    @SerializedName("created_at") val createdAt: String? = null,
    @SerializedName("updated_at") val updatedAt: String? = null,
    @SerializedName("items") val items: List<OrderItemResponseDto>? = null
) {
    /** Khớp `api-contracts.md` Mục 3.6.5: so sánh trạng thái không phân biệt hoa thường. */
    fun isPendingCancellable(): Boolean =
        orderStatus.trim().equals("PENDING", ignoreCase = true)

    fun statusDisplayLabel(): String = when (orderStatus.trim().uppercase()) {
        "PENDING" -> "Chờ xác nhận"
        "CONFIRMED" -> "Đã xác nhận"
        "SHIPPING" -> "Đang giao hàng"
        "COMPLETED" -> "Hoàn tất"
        "CANCELLED" -> "Đã hủy"
        else -> orderStatus
    }
}
