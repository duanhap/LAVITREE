package com.ptit.lavitree.data.repository

import com.ptit.lavitree.data.api.LavitreeApiService
import com.ptit.lavitree.data.model.ApiErrorParser
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.model.DiagnosisHistoryPage
import com.ptit.lavitree.data.model.DiagnosisResponse
import com.ptit.lavitree.data.model.RequestExpertRequest
import com.ptit.lavitree.data.model.RequestExpertResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File

/**
 * Repository cho luồng Khám lá (`POST /api/v1/diagnose`) và gửi chuyên gia thẩm định.
 */
class DiagnosisRepository(
    private val apiService: LavitreeApiService
) {
    suspend fun diagnoseLeaf(
        preparedImageFile: File,
        notes: String? = null,
        plant: String? = null
    ): AppResult<DiagnosisResponse> = withContext(Dispatchers.IO) {
        try {
            val imageBody = preparedImageFile.asRequestBody("image/jpeg".toMediaTypeOrNull())
            val imagePart = MultipartBody.Part.createFormData("image", preparedImageFile.name, imageBody)
            val notesBody = notes?.trim()?.takeIf { it.isNotEmpty() }
                ?.toRequestBody("text/plain; charset=utf-8".toMediaTypeOrNull())

            val plantBody = plant?.toRequestBody("text/plain; charset=utf-8".toMediaTypeOrNull())

            val response = apiService.scanLeaf(image = imagePart, notes = notesBody, plant = plantBody)
            val body = response.body()
            if (response.isSuccessful && body != null) {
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

    /**
     * Gửi ảnh cây Lavi chưa học cho chuyên gia, không qua máy nhận diện.
     * [clientId] giữ nguyên khi bấm gửi lại để máy chủ không tạo hai tin.
     */
    suspend fun askExpertAboutPhoto(
        preparedImageFile: File,
        message: String,
        clientId: String
    ): AppResult<Unit> = withContext(Dispatchers.IO) {
        try {
            val text = "text/plain; charset=utf-8".toMediaTypeOrNull()
            val opened = apiService.openGeneralExpertThread()
            val threadId = opened.body()?.id
            if (!opened.isSuccessful || threadId.isNullOrBlank()) {
                return@withContext AppResult.Error(
                    message = ApiErrorParser.parseHttpError(opened.code(), opened.errorBody()?.string()),
                    httpCode = opened.code()
                )
            }
            val sent = apiService.sendExpertImage(
                threadId = threadId,
                image = MultipartBody.Part.createFormData(
                    "image",
                    preparedImageFile.name,
                    preparedImageFile.asRequestBody("image/jpeg".toMediaTypeOrNull())
                ),
                body = message.toRequestBody(text),
                clientId = clientId.toRequestBody(text)
            )
            if (sent.isSuccessful) {
                AppResult.Success(Unit)
            } else {
                AppResult.Error(
                    message = ApiErrorParser.parseHttpError(sent.code(), sent.errorBody()?.string()),
                    httpCode = sent.code()
                )
            }
        } catch (t: Throwable) {
            AppResult.Error(ApiErrorParser.parseException(t))
        }
    }

    suspend fun requestExpertReview(
        diagnosisId: String,
        farmerNotes: String?
    ): AppResult<RequestExpertResponse> = withContext(Dispatchers.IO) {
        try {
            val cleanNotes = farmerNotes?.trim()?.takeIf { it.isNotEmpty() }
            val response = apiService.requestExpertReview(
                diagnosisId = diagnosisId,
                request = RequestExpertRequest(farmerNotes = cleanNotes)
            )
            val body = response.body()
            if (response.isSuccessful && body != null) {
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

    suspend fun getHistoryPage(page: Int = 1, pageSize: Int = 12): AppResult<DiagnosisHistoryPage> =
        withContext(Dispatchers.IO) {
            try {
                val res = apiService.getDiagnosisHistory(page = page, pageSize = pageSize)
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

    suspend fun getHistoryDetail(diagnosisId: String): AppResult<DiagnosisResponse> =
        withContext(Dispatchers.IO) {
            try {
                val res = apiService.getDiagnosisHistoryDetail(diagnosisId)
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
