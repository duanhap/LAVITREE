package com.ptit.lavitree.data.model

import com.google.gson.annotations.SerializedName

/**
 * DTOs cho phân hệ Xác thực JWT (SSOT: docs/architecture/api-contracts.md Mục 3.5 & AuthDtos.cs).
 */
data class LoginRequest(
    @SerializedName("email") val email: String,
    @SerializedName("password") val password: String
)

data class RegisterRequest(
    @SerializedName("email") val email: String,
    @SerializedName("password") val password: String,
    @SerializedName("full_name") val fullName: String,
    @SerializedName("phone") val phone: String? = null
)

data class UserDto(
    @SerializedName("id") val id: String = "",
    @SerializedName("email") val email: String = "",
    @SerializedName("full_name") val fullName: String = "",
    @SerializedName(value = "phone", alternate = ["phone_number"]) val phone: String? = null,
    @SerializedName("role") val role: String = "FARMER",
    @SerializedName("created_at") val createdAt: String? = null
) {
    val displayName: String
        get() = fullName.trim().ifEmpty { email.substringBefore("@").ifEmpty { "Nhà nông" } }
}

data class AuthResponse(
    @SerializedName("token") val token: String = "",
    @SerializedName("token_type") val tokenType: String = "Bearer",
    @SerializedName("expires_in") val expiresIn: Int = 604800,
    @SerializedName("user") val user: UserDto? = null
)

data class AuthSession(
    val token: String,
    val user: UserDto,
    val expiresAtMillis: Long
) {
    fun isExpired(nowMillis: Long = System.currentTimeMillis()): Boolean =
        expiresAtMillis > 0L && nowMillis >= expiresAtMillis
}
