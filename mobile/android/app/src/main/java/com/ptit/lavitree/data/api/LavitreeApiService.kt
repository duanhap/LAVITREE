package com.ptit.lavitree.data.api

import com.ptit.lavitree.data.model.AuthResponse
import com.ptit.lavitree.data.model.ChatRequest
import com.ptit.lavitree.data.model.DiagnosisHistoryPage
import com.ptit.lavitree.data.model.DiagnosisResponse
import com.ptit.lavitree.data.model.DiseaseSummaryDto
import com.ptit.lavitree.data.model.LoginRequest
import com.ptit.lavitree.data.model.RegisterRequest
import com.ptit.lavitree.data.model.RequestExpertRequest
import com.ptit.lavitree.data.model.RequestExpertResponse
import com.ptit.lavitree.data.model.UserDto
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Multipart
import retrofit2.http.POST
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

    // ======================== CHAT SSE (Mục 4.1 — hoàn thiện SSE ở PR 2) ========================

    @Streaming
    @POST("api/v1/agent/chat")
    suspend fun streamChat(
        @Body request: ChatRequest
    ): Response<ResponseBody>
}
