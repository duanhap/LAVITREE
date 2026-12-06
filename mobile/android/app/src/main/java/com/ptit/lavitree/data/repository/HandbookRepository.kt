package com.ptit.lavitree.data.repository

import com.ptit.lavitree.data.api.LavitreeApiService
import com.ptit.lavitree.data.model.ApiErrorParser
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.model.DiseaseDetailDto
import com.ptit.lavitree.data.model.DiseaseSummaryDto
import com.ptit.lavitree.data.model.HandbookArticleResponse
import com.ptit.lavitree.data.model.KnowledgeImageDto
import com.ptit.lavitree.data.model.KnowledgeSourceItemDto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext

data class HandbookDiseaseBundle(
    val disease: DiseaseDetailDto,
    val editorialArticle: HandbookArticleResponse?,
    val knowledgeSources: List<KnowledgeSourceItemDto>,
    val knowledgeImages: List<KnowledgeImageDto>,
    val knowledgeLoadError: String? = null
)

/**
 * Repository cho Sổ tay Bệnh học:
 * - Danh mục 14 loài cây / 40 mục (`GET /api/v1/diseases`)
 * - Trang chi tiết ưu tiên Cẩm nang biên tập (`GET /api/v1/handbook/articles/{classCode}`),
 *   tự động fallback sang đoạn trích đã duyệt (`GET /api/v1/knowledge/sources`) + ảnh thực địa (`GET /api/v1/knowledge/images`).
 */
class HandbookRepository(
    private val apiService: LavitreeApiService
) {
    suspend fun listDiseases(keyword: String? = null): AppResult<List<DiseaseSummaryDto>> =
        withContext(Dispatchers.IO) {
            try {
                val res = apiService.getHandbookDiseases(
                    plantId = null,
                    keyword = keyword?.trim()?.takeIf { it.isNotEmpty() }
                )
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

    suspend fun loadDiseaseDetailBundle(classCode: String): AppResult<HandbookDiseaseBundle> =
        withContext(Dispatchers.IO) {
            try {
                coroutineScope {
                    val diseaseDeferred = async { apiService.getDiseaseByClass(classCode) }
                    val articleDeferred = async { runCatching { apiService.getHandbookArticle(classCode) }.getOrNull() }
                    val sourcesDeferred = async { runCatching { apiService.getKnowledgeSources(modelClass = classCode) }.getOrNull() }
                    val imagesDeferred = async { runCatching { apiService.getKnowledgeImages(modelClass = classCode) }.getOrNull() }

                    val diseaseRes = diseaseDeferred.await()
                    val diseaseBody = diseaseRes.body()
                    if (!diseaseRes.isSuccessful || diseaseBody == null) {
                        return@coroutineScope AppResult.Error(
                            message = ApiErrorParser.parseHttpError(diseaseRes.code(), diseaseRes.errorBody()?.string()),
                            httpCode = diseaseRes.code()
                        )
                    }

                    val articleRes = articleDeferred.await()
                    val article = if (articleRes != null && articleRes.isSuccessful) articleRes.body() else null

                    val sourcesRes = sourcesDeferred.await()
                    val (sources, knowledgeErr) = if (sourcesRes != null && sourcesRes.isSuccessful && sourcesRes.body() != null) {
                        sourcesRes.body()!!.sources.orEmpty() to null
                    } else if (sourcesRes != null) {
                        emptyList<KnowledgeSourceItemDto>() to ApiErrorParser.parseHttpError(
                            sourcesRes.code(),
                            sourcesRes.errorBody()?.string()
                        )
                    } else {
                        emptyList<KnowledgeSourceItemDto>() to "Không tải được đoạn trích tri thức."
                    }

                    val imagesRes = imagesDeferred.await()
                    val images = if (imagesRes != null && imagesRes.isSuccessful) {
                        imagesRes.body().orEmpty()
                    } else {
                        emptyList()
                    }

                    AppResult.Success(
                        HandbookDiseaseBundle(
                            disease = diseaseBody,
                            editorialArticle = article,
                            knowledgeSources = sources,
                            knowledgeImages = images,
                            knowledgeLoadError = knowledgeErr
                        )
                    )
                }
            } catch (t: Throwable) {
                AppResult.Error(ApiErrorParser.parseException(t))
            }
        }
}
