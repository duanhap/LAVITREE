package com.ptit.lavitree.data.repository

import com.ptit.lavitree.data.api.LavitreeApiService
import com.ptit.lavitree.data.model.ApiErrorParser
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.model.CreateOrderRequest
import com.ptit.lavitree.data.model.MedicineDetailDto
import com.ptit.lavitree.data.model.MedicineEvidenceDto
import com.ptit.lavitree.data.model.MedicineItemDto
import com.ptit.lavitree.data.model.OrderResponseDto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext

data class ProductDetailBundle(
    val detail: MedicineDetailDto,
    val evidence: List<MedicineEvidenceDto>
)

/**
 * Repository cho Cửa hàng Vật tư Nông nghiệp & Đơn hàng COD (`api-contracts.md` Mục 3.4 & 3.6).
 */
class StoreRepository(
    private val apiService: LavitreeApiService
) {
    suspend fun searchMedicines(
        diseaseCode: String? = null,
        requireRainResistant: Boolean? = null
    ): AppResult<List<MedicineItemDto>> = withContext(Dispatchers.IO) {
        try {
            val res = apiService.searchMedicines(
                diseaseCode = diseaseCode?.trim()?.takeIf { it.isNotEmpty() },
                requireRainResistant = requireRainResistant,
                allowedOnly = true
            )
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

    suspend fun getProductDetailBundle(productId: Int): AppResult<ProductDetailBundle> =
        withContext(Dispatchers.IO) {
            try {
                coroutineScope {
                    val detailDeferred = async { apiService.getMedicineDetail(productId) }
                    val evidenceDeferred = async { runCatching { apiService.getMedicineEvidence(productId) }.getOrNull() }

                    val detailRes = detailDeferred.await()
                    val detailBody = detailRes.body()
                    if (!detailRes.isSuccessful || detailBody == null) {
                        return@coroutineScope AppResult.Error(
                            message = ApiErrorParser.parseHttpError(detailRes.code(), detailRes.errorBody()?.string()),
                            httpCode = detailRes.code()
                        )
                    }

                    val evidenceRes = evidenceDeferred.await()
                    val evidence = if (evidenceRes != null && evidenceRes.isSuccessful) {
                        evidenceRes.body().orEmpty()
                    } else {
                        emptyList()
                    }

                    AppResult.Success(ProductDetailBundle(detail = detailBody, evidence = evidence))
                }
            } catch (t: Throwable) {
                AppResult.Error(ApiErrorParser.parseException(t))
            }
        }

    suspend fun createOrder(request: CreateOrderRequest): AppResult<OrderResponseDto> =
        withContext(Dispatchers.IO) {
            try {
                val res = apiService.createOrder(request)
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

    suspend fun getMyOrders(): AppResult<List<OrderResponseDto>> = withContext(Dispatchers.IO) {
        try {
            val res = apiService.getMyOrders()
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

    suspend fun cancelOrder(orderId: String): AppResult<OrderResponseDto> = withContext(Dispatchers.IO) {
        try {
            val res = apiService.cancelOrder(orderId)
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
