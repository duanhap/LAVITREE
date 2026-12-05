package com.ptit.lavitree.data.api

import com.ptit.lavitree.data.local.SessionTokenStore
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.Response

/**
 * OkHttp Interceptor gắn JWT an toàn và xử lý phiên hết hạn (TASK-10 Mục 2):
 * 1. Chỉ gắn `Authorization: Bearer <token>` khi scheme + host + port khớp đúng `API_BASE_URL`
 *    (không bao giờ rò rỉ JWT sang host bên ngoài, ảnh hay đích redirect khác).
 * 2. Không gắn JWT vào `/api/v1/auth/login` và `/api/v1/auth/register`.
 * 3. `401` của `/auth/login` là sai email/mật khẩu — KHÔNG xử lý như hết phiên.
 * 4. Chỉ xóa phiên và báo hết hạn khi request nhận `401` mang đúng token ĐANG LƯU
 *    (tránh phản hồi trễ của phiên cũ xóa nhầm phiên mới).
 */
class AuthInterceptor(
    apiBaseUrl: String,
    private val tokenStore: SessionTokenStore,
    private val onSessionExpired: () -> Unit = {}
) : Interceptor {

    private val allowedOrigin: HttpUrl? = apiBaseUrl.toHttpUrlOrNull()

    override fun intercept(chain: Interceptor.Chain): Response {
        val original = chain.request()
        val url = original.url
        val sameOrigin = isSameOrigin(url, allowedOrigin)
        val isAuthCredentialPath = isAuthCredentialEndpoint(url.encodedPath)

        var attachedToken: String? = null
        val requestToSend = if (sameOrigin && !isAuthCredentialPath && original.header("Authorization") == null) {
            val token = tokenStore.getCurrentToken()
            if (!token.isNullOrBlank()) {
                attachedToken = token
                original.newBuilder()
                    .header("Authorization", "Bearer $token")
                    .build()
            } else {
                original
            }
        } else {
            // Nếu caller đã tự truyền Authorization tới cùng origin (không khuyến khích), vẫn ghi nhận token để kiểm soát 401
            val existingAuth = original.header("Authorization")
            if (sameOrigin && !isAuthCredentialPath && existingAuth?.startsWith("Bearer ", ignoreCase = true) == true) {
                attachedToken = existingAuth.substring(7).trim().ifEmpty { null }
            }
            if (!sameOrigin && original.header("Authorization") != null) {
                // Cấm gửi Authorization sang host khác
                original.newBuilder().removeHeader("Authorization").build()
            } else {
                original
            }
        }

        val response = chain.proceed(requestToSend)

        if (response.code == 401 && sameOrigin && !isAuthCredentialPath && !attachedToken.isNullOrBlank()) {
            val cleared = tokenStore.clearIfTokenMatches(attachedToken)
            if (cleared) {
                onSessionExpired()
            }
        }

        return response
    }

    private fun isSameOrigin(target: HttpUrl, base: HttpUrl?): Boolean {
        if (base == null) return false
        return target.scheme.equals(base.scheme, ignoreCase = true) &&
            target.host.equals(base.host, ignoreCase = true) &&
            target.port == base.port
    }

    private fun isAuthCredentialEndpoint(encodedPath: String): Boolean {
        val normalized = encodedPath.trimEnd('/').lowercase()
        return normalized.endsWith("/api/v1/auth/login") ||
            normalized.endsWith("/api/v1/auth/register")
    }
}
