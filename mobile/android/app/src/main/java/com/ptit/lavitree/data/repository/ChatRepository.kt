package com.ptit.lavitree.data.repository

import com.ptit.lavitree.data.api.AgentSseClient
import com.ptit.lavitree.data.api.LavitreeApiService
import com.ptit.lavitree.data.model.AgentSseEvent
import com.ptit.lavitree.data.model.ApiErrorParser
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.model.ChatRequest
import com.ptit.lavitree.data.model.ChatSessionDetailDto
import com.ptit.lavitree.data.model.ChatSessionSummaryDto
import com.ptit.lavitree.data.model.FarmerProfileDto
import com.ptit.lavitree.data.model.UpsertFarmerProfileRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext

/**
 * Repository cho Trợ lý AI Lavi:
 * - Streaming SSE (`POST /api/v1/agent/chat`)
 * - Quản lý phiên chat bền vững (`/api/v1/chat/sessions`)
 * - Hồ sơ nông dân / Ngữ cảnh vườn (`/api/v1/chat/profile`)
 */
class ChatRepository(
    private val agentSseClient: AgentSseClient,
    private val apiService: LavitreeApiService
) {
    fun streamChat(request: ChatRequest): Flow<AgentSseEvent> =
        agentSseClient.streamChat(request)

    suspend fun listSessions(limit: Int = 30): AppResult<List<ChatSessionSummaryDto>> =
        withContext(Dispatchers.IO) {
            try {
                val res = apiService.getChatSessions(limit = limit)
                val body = res.body()
                if (res.isSuccessful && body != null) {
                    AppResult.Success(body.items.orEmpty())
                } else {
                    AppResult.Error(
                        message = ApiErrorParser.parseHttpError(res.code(), res.errorBody()?.string()),
                        httpCode = res.code()
                    )
                }
            } catch (t: Throwable) {
                AppResult.Error(ApiErrorParser.parseException(t))
            }
        }

    suspend fun getSessionDetail(conversationId: String): AppResult<ChatSessionDetailDto> =
        withContext(Dispatchers.IO) {
            try {
                val res = apiService.getChatSessionDetail(conversationId)
                val body = res.body()
                if (res.isSuccessful && body != null) {
                    AppResult.Success(body)
                } else {
                    AppResult.Error(
                        message = ApiErrorParser.parseHttpError(res.code(), res.errorBody()?.string()),
                        httpCode = res.code()
                    )
                }
            } catch (t: Throwable) {
                AppResult.Error(ApiErrorParser.parseException(t))
            }
        }

    suspend fun deleteSession(conversationId: String): AppResult<Unit> =
        withContext(Dispatchers.IO) {
            try {
                val res = apiService.deleteChatSession(conversationId)
                if (res.isSuccessful) {
                    AppResult.Success(Unit)
                } else {
                    AppResult.Error(
                        message = ApiErrorParser.parseHttpError(res.code(), res.errorBody()?.string()),
                        httpCode = res.code()
                    )
                }
            } catch (t: Throwable) {
                AppResult.Error(ApiErrorParser.parseException(t))
            }
        }

    suspend fun getFarmerProfile(): AppResult<FarmerProfileDto> =
        withContext(Dispatchers.IO) {
            try {
                val res = apiService.getFarmerProfile()
                val body = res.body()
                if (res.isSuccessful && body != null) {
                    AppResult.Success(body)
                } else {
                    AppResult.Error(
                        message = ApiErrorParser.parseHttpError(res.code(), res.errorBody()?.string()),
                        httpCode = res.code()
                    )
                }
            } catch (t: Throwable) {
                AppResult.Error(ApiErrorParser.parseException(t))
            }
        }

    suspend fun updateFarmerProfile(request: UpsertFarmerProfileRequest): AppResult<FarmerProfileDto> =
        withContext(Dispatchers.IO) {
            try {
                val res = apiService.updateFarmerProfile(request)
                val body = res.body()
                if (res.isSuccessful && body != null) {
                    AppResult.Success(body)
                } else {
                    AppResult.Error(
                        message = ApiErrorParser.parseHttpError(res.code(), res.errorBody()?.string()),
                        httpCode = res.code()
                    )
                }
            } catch (t: Throwable) {
                AppResult.Error(ApiErrorParser.parseException(t))
            }
        }
}
