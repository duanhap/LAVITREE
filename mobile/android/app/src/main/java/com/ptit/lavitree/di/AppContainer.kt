package com.ptit.lavitree.di

import android.content.Context
import coil.ImageLoader
import com.ptit.lavitree.BuildConfig
import com.ptit.lavitree.data.api.AgentSseClient
import com.ptit.lavitree.data.api.ApiClient
import com.ptit.lavitree.data.local.CartStorage
import com.ptit.lavitree.data.local.TokenStorage
import com.ptit.lavitree.data.repository.AuthRepository
import com.ptit.lavitree.data.repository.ChatRepository
import com.ptit.lavitree.data.repository.DiagnosisRepository
import com.ptit.lavitree.data.repository.HandbookRepository
import com.ptit.lavitree.data.repository.StoreRepository

/**
 * Container DI thủ công (nhẹ, không cần KAPT/Hilt, biên dịch nhanh và dễ kiểm thử).
 */
class AppContainer(context: Context) {
    private val appContext = context.applicationContext

    val tokenStorage: TokenStorage = TokenStorage(appContext)
    val cartStorage: CartStorage = CartStorage(appContext)

    // Tham chiếu trễ cho callback sessionExpired -> AuthRepository
    private var onSessionExpiredCallback: (() -> Unit)? = null

    val apiClient: ApiClient = ApiClient(
        baseUrl = BuildConfig.API_BASE_URL,
        tokenStore = tokenStorage,
        onSessionExpired = { onSessionExpiredCallback?.invoke() }
    )

    val authRepository: AuthRepository = AuthRepository(
        apiService = apiClient.service,
        tokenStorage = tokenStorage
    )

    val diagnosisRepository: DiagnosisRepository = DiagnosisRepository(
        apiService = apiClient.service
    )

    val agentSseClient: AgentSseClient = AgentSseClient(
        baseUrl = BuildConfig.API_BASE_URL,
        sseOkHttpClient = apiClient.sseOkHttpClient
    )

    val chatRepository: ChatRepository = ChatRepository(
        agentSseClient = agentSseClient,
        apiService = apiClient.service
    )

    val handbookRepository: HandbookRepository = HandbookRepository(
        apiService = apiClient.service
    )

    val storeRepository: StoreRepository = StoreRepository(
        apiService = apiClient.service
    )

    /**
     * ImageLoader dùng chung cho Coil với OkHttpClient không gắn JWT.
     */
    val imageLoader: ImageLoader = ImageLoader.Builder(appContext)
        .okHttpClient(apiClient.coilOkHttpClient)
        .crossfade(true)
        .build()

    init {
        onSessionExpiredCallback = {
            // Hủy toàn bộ yêu cầu SSE đang mở (nếu có) khi phiên hết hạn
            apiClient.sseOkHttpClient.dispatcher.cancelAll()
            authRepository.notifySessionExpired()
        }
    }

    /**
     * Hủy mọi stream SSE đang chạy khi người dùng đăng xuất hoặc đổi tài khoản.
     */
    fun cancelActiveStreams() {
        apiClient.sseOkHttpClient.dispatcher.cancelAll()
    }
}
