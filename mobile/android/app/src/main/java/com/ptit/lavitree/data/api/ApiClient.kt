package com.ptit.lavitree.data.api

import com.ptit.lavitree.BuildConfig
import com.ptit.lavitree.data.local.SessionTokenStore
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit

/**
 * Factory dựng bộ HttpClient & Retrofit chuẩn hóa cho Lavitree Android:
 * - Mọi cuộc gọi API đi qua Nginx (`BuildConfig.API_BASE_URL`), không gọi thẳng cổng nội bộ.
 * - `AuthInterceptor` chạy ở mức network interceptor: chỉ gắn JWT khi scheme + host + port khớp
 *   `API_BASE_URL` (kể cả sau redirect).
 * - Tách riêng `sseOkHttpClient` (readTimeout 300s khớp `proxy_read_timeout` nginx) và
 *   `coilOkHttpClient` (tuyệt đối không gắn JWT cho tải ảnh).
 * - Log ở mức BASIC chỉ trong debug và che header `Authorization` (không lộ token/ảnh vào Logcat).
 */
class ApiClient(
    val baseUrl: String = BuildConfig.API_BASE_URL,
    tokenStore: SessionTokenStore,
    onSessionExpired: () -> Unit = {}
) {
    private val normalizedBaseUrl: String =
        if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/"

    private val authInterceptor = AuthInterceptor(
        apiBaseUrl = normalizedBaseUrl,
        tokenStore = tokenStore,
        onSessionExpired = onSessionExpired
    )

    val okHttpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .addNetworkInterceptor(authInterceptor)
        .apply {
            if (BuildConfig.DEBUG) {
                addInterceptor(createBasicLogger())
            }
        }
        .build()

    /**
     * OkHttpClient chuyên dụng cho Chat Streaming SSE (`POST /api/v1/agent/chat`).
     * `readTimeout` = 300 giây khớp `proxy_read_timeout` của nginx; không buffer body.
     */
    val sseOkHttpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(300, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .addNetworkInterceptor(authInterceptor)
        .build()

    /**
     * OkHttpClient riêng cho Coil tải ảnh — KHÔNG gắn AuthInterceptor để JWT không bao giờ rò rỉ
     * sang MinIO hoặc host ảnh bên ngoài.
     */
    val coilOkHttpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    val service: LavitreeApiService = Retrofit.Builder()
        .baseUrl(normalizedBaseUrl)
        .client(okHttpClient)
        .addConverterFactory(GsonConverterFactory.create())
        .build()
        .create(LavitreeApiService::class.java)

    /**
     * Chuẩn hóa đường dẫn ảnh trả về từ Core API:
     * - Hỗ trợ data URI (`data:image/...`) cho ảnh Grad-CAM của khách vãng lai.
     * - Gắn tiền tố `baseUrl` cho đường dẫn tương đối (vd `/lavitree-diagnoses/...`).
     * - Trong bản debug trên Emulator (`10.0.2.2`), chuyển `localhost`/`127.0.0.1` sang `10.0.2.2`
     *   để ảnh cục bộ tải được trong máy ảo.
     * - Từ chối các scheme không an toàn (`javascript:`, `file:`, ...).
     */
    fun resolveMediaUrl(rawUrl: String?): String? {
        val trimmed = rawUrl?.trim() ?: return null
        if (trimmed.isEmpty()) return null
        if (trimmed.startsWith("data:image/", ignoreCase = true)) {
            return trimmed
        }
        if (trimmed.startsWith("/")) {
            return normalizedBaseUrl.trimEnd('/') + trimmed
        }
        val parsed = trimmed.toHttpUrlOrNull() ?: return null
        if (!parsed.scheme.equals("http", ignoreCase = true) &&
            !parsed.scheme.equals("https", ignoreCase = true)
        ) {
            return null
        }

        if (BuildConfig.DEBUG) {
            val baseParsed = normalizedBaseUrl.toHttpUrlOrNull()
            if (baseParsed != null &&
                baseParsed.host == "10.0.2.2" &&
                (parsed.host.equals("localhost", ignoreCase = true) || parsed.host == "127.0.0.1")
            ) {
                return parsed.newBuilder().host("10.0.2.2").build().toString()
            }
        }
        return parsed.toString()
    }

    private fun createBasicLogger(): HttpLoggingInterceptor =
        HttpLoggingInterceptor().apply {
            level = HttpLoggingInterceptor.Level.BASIC
            redactHeader("Authorization")
            redactHeader("Cookie")
        }
}
