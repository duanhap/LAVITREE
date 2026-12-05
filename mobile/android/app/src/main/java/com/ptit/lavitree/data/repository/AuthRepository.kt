package com.ptit.lavitree.data.repository

import com.ptit.lavitree.data.api.LavitreeApiService
import com.ptit.lavitree.data.local.TokenStorage
import com.ptit.lavitree.data.model.ApiErrorParser
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.model.AuthSession
import com.ptit.lavitree.data.model.LoginRequest
import com.ptit.lavitree.data.model.RegisterRequest
import com.ptit.lavitree.data.model.UserDto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.withContext

/**
 * Repository quản lý phiên đăng nhập JWT, đồng bộ hồ sơ `/api/v1/auth/me` và sự kiện hết hạn phiên.
 */
class AuthRepository(
    private val apiService: LavitreeApiService,
    private val tokenStorage: TokenStorage
) {
    val session: StateFlow<AuthSession?> = tokenStorage.session

    private val _sessionExpiredEvents = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val sessionExpiredEvents: SharedFlow<Unit> = _sessionExpiredEvents.asSharedFlow()

    fun notifySessionExpired() {
        _sessionExpiredEvents.tryEmit(Unit)
    }

    fun isLoggedIn(): Boolean = tokenStorage.getCurrentToken() != null

    suspend fun login(email: String, password: String): AppResult<UserDto> = withContext(Dispatchers.IO) {
        try {
            val response = apiService.login(
                LoginRequest(email = email.trim(), password = password)
            )
            val body = response.body()
            if (response.isSuccessful && body != null && body.token.isNotBlank() && body.user != null) {
                tokenStorage.saveSession(
                    token = body.token,
                    user = body.user,
                    expiresInSeconds = body.expiresIn
                )
                AppResult.Success(body.user)
            } else {
                val errText = response.errorBody()?.string()
                AppResult.Error(
                    message = ApiErrorParser.parseHttpError(
                        httpCode = response.code(),
                        errorBody = errText,
                        isAuthEndpoint = true
                    ),
                    httpCode = response.code()
                )
            }
        } catch (t: Throwable) {
            AppResult.Error(ApiErrorParser.parseException(t))
        }
    }

    suspend fun register(
        email: String,
        password: String,
        fullName: String,
        phone: String?
    ): AppResult<UserDto> = withContext(Dispatchers.IO) {
        try {
            val cleanPhone = phone?.trim()?.takeIf { it.isNotEmpty() }
            val response = apiService.register(
                RegisterRequest(
                    email = email.trim(),
                    password = password,
                    fullName = fullName.trim(),
                    phone = cleanPhone
                )
            )
            val body = response.body()
            if (response.isSuccessful && body != null && body.token.isNotBlank() && body.user != null) {
                tokenStorage.saveSession(
                    token = body.token,
                    user = body.user,
                    expiresInSeconds = body.expiresIn
                )
                AppResult.Success(body.user)
            } else {
                val errText = response.errorBody()?.string()
                AppResult.Error(
                    message = ApiErrorParser.parseHttpError(
                        httpCode = response.code(),
                        errorBody = errText,
                        isAuthEndpoint = true
                    ),
                    httpCode = response.code()
                )
            }
        } catch (t: Throwable) {
            AppResult.Error(ApiErrorParser.parseException(t))
        }
    }

    suspend fun refreshCurrentUser(): AppResult<UserDto> = withContext(Dispatchers.IO) {
        if (!isLoggedIn()) {
            return@withContext AppResult.Error("Bạn chưa đăng nhập.", httpCode = 401)
        }
        try {
            val response = apiService.getMe()
            val body = response.body()
            if (response.isSuccessful && body != null) {
                tokenStorage.updateUser(body)
                AppResult.Success(body)
            } else {
                val errText = response.errorBody()?.string()
                AppResult.Error(
                    message = ApiErrorParser.parseHttpError(response.code(), errText),
                    httpCode = response.code()
                )
            }
        } catch (t: Throwable) {
            AppResult.Error(ApiErrorParser.parseException(t))
        }
    }

    fun logout() {
        tokenStorage.clearSession()
    }
}
