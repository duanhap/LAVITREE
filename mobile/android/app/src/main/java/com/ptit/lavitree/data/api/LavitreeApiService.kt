package com.ptit.lavitree.data.api

import com.ptit.lavitree.data.model.AuthResponse
import com.ptit.lavitree.data.model.ChatRequest
import com.ptit.lavitree.data.model.ChatSessionDetailDto
import com.ptit.lavitree.data.model.ChatSessionsResponse
import com.ptit.lavitree.data.model.DiagnosisHistoryPage
import com.ptit.lavitree.data.model.DiagnosisResponse
import com.ptit.lavitree.data.model.DiseaseSummaryDto
import com.ptit.lavitree.data.model.FarmerProfileDto
import com.ptit.lavitree.data.model.LoginRequest
import com.ptit.lavitree.data.model.RegisterRequest
import com.ptit.lavitree.data.model.RequestExpertRequest
import com.ptit.lavitree.data.model.RequestExpertResponse
import com.ptit.lavitree.data.model.UpsertFarmerProfileRequest
import com.ptit.lavitree.data.model.UserDto
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Multipart
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming

/**
 * Retrofit API Service bám sát hợp đồng thực tế của Core API & Agent Service
 * (Bearer token được gắn tự động bởi `AuthInterceptor` cho cùng origin `API_BASE_URL`).
 */
interface LavitreeApiService {

    // ======================== XÁC THỰC (Mục 3.5) ========================

    @POST("api/v1/auth/login")
    suspend fun login(@Body request: LoginRequest): Response<AuthResponse>

    @POST("api/v1/auth/register")
    suspend fun register(@Body request: RegisterRequest): Response<AuthResponse>

    @GET("api/v1/auth/me")
    suspend fun getMe(): Response<UserDto>

    // ======================== KHÁM LÁ & CHUYÊN GIA (Mục 3.1, 3.2, 3.8) ========================

    @Multipart
    @POST("api/v1/diagnose")
    suspend fun scanLeaf(
        @Part image: MultipartBody.Part,
        @Part("notes") notes: RequestBody? = null
    ): Response<DiagnosisResponse>

    @POST("api/v1/diagnose/{id}/request-expert")
    suspend fun requestExpertReview(
        @Path("id") diagnosisId: String,
        @Body request: RequestExpertRequest
    ): Response<RequestExpertResponse>

    @GET("api/v1/diagnose/history")
    suspend fun getDiagnosisHistory(
        @Query("page") page: Int = 1,
        @Query("pageSize") pageSize: Int = 10
    ): Response<DiagnosisHistoryPage>

    // ======================== SỔ TAY BỆNH HỌC (Mục 3.4.1) ========================

    // Khớp DiseasesController.GetAll([FromQuery] int? plantId, [FromQuery] string? keyword)
    @GET("api/v1/diseases")
    suspend fun getHandbookDiseases(
        @Query("plantId") plantId: Int? = null,
        @Query("keyword") keyword: String? = null
    ): Response<List<DiseaseSummaryDto>>

    // ======================== BỘ NHỚ PHIÊN CHAT & HỒ SƠ VƯỜN (Mục 4.6 — TASK-14) ========================

    @GET("api/v1/chat/sessions")
    suspend fun getChatSessions(
        @Query("limit") limit: Int = 30
    ): Response<ChatSessionsResponse>

    @GET("api/v1/chat/sessions/{conversationId}")
    suspend fun getChatSessionDetail(
        @Path("conversationId") conversationId: String
    ): Response<ChatSessionDetailDto>

    @DELETE("api/v1/chat/sessions/{conversationId}")
    suspend fun deleteChatSession(
        @Path("conversationId") conversationId: String
    ): Response<ResponseBody>

    @GET("api/v1/chat/profile")
    suspend fun getFarmerProfile(): Response<FarmerProfileDto>

    @PUT("api/v1/chat/profile")
    suspend fun updateFarmerProfile(
        @Body request: UpsertFarmerProfileRequest
    ): Response<FarmerProfileDto>

    // ======================== CHAT SSE (Mục 4.1 — chạy qua AgentSseClient) ========================

    @Streaming
    @POST("api/v1/agent/chat")
    suspend fun streamChat(
        @Body request: ChatRequest
    ): Response<ResponseBody>
}
