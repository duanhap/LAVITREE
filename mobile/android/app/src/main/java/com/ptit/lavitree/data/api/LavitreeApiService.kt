package com.ptit.lavitree.data.api

import com.ptit.lavitree.data.model.AuthResponse
import com.ptit.lavitree.data.model.ChatRequest
import com.ptit.lavitree.data.model.ChatSessionDetailDto
import com.ptit.lavitree.data.model.ChatSessionsResponse
import com.ptit.lavitree.data.model.CreateOrderRequest
import com.ptit.lavitree.data.model.DiagnosisHistoryPage
import com.ptit.lavitree.data.model.DiagnosisResponse
import com.ptit.lavitree.data.model.DiseaseDetailDto
import com.ptit.lavitree.data.model.DiseaseSummaryDto
import com.ptit.lavitree.data.model.ExpertThreadRef
import com.ptit.lavitree.data.model.FarmerProfileDto
import com.ptit.lavitree.data.model.HandbookArticleResponse
import com.ptit.lavitree.data.model.KnowledgeImageDto
import com.ptit.lavitree.data.model.KnowledgeSourceItemDto
import com.ptit.lavitree.data.model.LoginRequest
import com.ptit.lavitree.data.model.MedicineDetailDto
import com.ptit.lavitree.data.model.MedicineEvidenceDto
import com.ptit.lavitree.data.model.MedicineSearchResponse
import com.ptit.lavitree.data.model.OrderResponseDto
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

    // ======================== KHÁM LÁ, LỊCH SỬ & CHUYÊN GIA (Mục 3.1, 3.2, 3.8) ========================

    @Multipart
    @POST("api/v1/diagnose")
    suspend fun scanLeaf(
        @Part image: MultipartBody.Part,
        @Part("notes") notes: RequestBody? = null,
        @Part("plant") plant: RequestBody? = null
    ): Response<DiagnosisResponse>

    /** Ca "Hỏi chung" với chuyên gia của chính mình; chưa có thì máy chủ tạo. */
    @POST("api/v1/expert-threads/general")
    suspend fun openGeneralExpertThread(): Response<ExpertThreadRef>

    @Multipart
    @POST("api/v1/expert-threads/{id}/messages/image")
    suspend fun sendExpertImage(
        @Path("id") threadId: String,
        @Part image: MultipartBody.Part,
        @Part("body") body: RequestBody,
        @Part("client_id") clientId: RequestBody
    ): Response<ResponseBody>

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

    @GET("api/v1/diagnose/history/{id}")
    suspend fun getDiagnosisHistoryDetail(
        @Path("id") diagnosisId: String
    ): Response<DiagnosisResponse>

    // ======================== SỔ TAY BỆNH HỌC & CẨM NANG BIÊN TẬP (Mục 3.3, 3.4.1, 3.12) ========================

    @GET("api/v1/diseases")
    suspend fun getHandbookDiseases(
        @Query("plantId") plantId: Int? = null,
        @Query("keyword") keyword: String? = null
    ): Response<List<DiseaseSummaryDto>>

    @GET("api/v1/diseases/by-class/{classCode}")
    suspend fun getDiseaseByClass(
        @Path("classCode") classCode: String
    ): Response<DiseaseDetailDto>

    @GET("api/v1/handbook/articles/{classCode}")
    suspend fun getHandbookArticle(
        @Path("classCode") classCode: String
    ): Response<HandbookArticleResponse>

    @GET("api/v1/knowledge/sources")
    suspend fun getKnowledgeSources(
        @Query("modelClass") modelClass: String? = null,
        @Query("search") search: String? = null,
        @Query("page") page: Int? = null,
        @Query("pageSize") pageSize: Int? = null
    ): Response<List<KnowledgeSourceItemDto>>

    @GET("api/v1/knowledge/images")
    suspend fun getKnowledgeImages(
        @Query("model_class") modelClass: String? = null,
        @Query("plant_part") plantPart: String? = null
    ): Response<List<KnowledgeImageDto>>

    // ======================== CỬA HÀNG VẬT TƯ & ĐƠN HÀNG COD (Mục 3.4, 3.6) ========================

    @GET("api/v1/medicines/search")
    suspend fun searchMedicines(
        @Query("diseaseCode") diseaseCode: String? = null,
        @Query("requireRainResistant") requireRainResistant: Boolean? = null,
        @Query("allowedOnly") allowedOnly: Boolean = true,
        @Query("page") page: Int? = null,
        @Query("pageSize") pageSize: Int? = null
    ): Response<MedicineSearchResponse>

    @GET("api/v1/medicines/{id}")
    suspend fun getMedicineDetail(
        @Path("id") productId: Int
    ): Response<MedicineDetailDto>

    @GET("api/v1/medicines/{id}/evidence")
    suspend fun getMedicineEvidence(
        @Path("id") productId: Int,
        @Query("diseaseCode") diseaseCode: String? = null
    ): Response<List<MedicineEvidenceDto>>

    @POST("api/v1/orders")
    suspend fun createOrder(
        @Body request: CreateOrderRequest
    ): Response<OrderResponseDto>

    @GET("api/v1/orders")
    suspend fun getMyOrders(): Response<List<OrderResponseDto>>

    @GET("api/v1/orders/{id}")
    suspend fun getOrderDetail(
        @Path("id") orderId: String
    ): Response<OrderResponseDto>

    @POST("api/v1/orders/{id}/cancel")
    suspend fun cancelOrder(
        @Path("id") orderId: String
    ): Response<OrderResponseDto>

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
