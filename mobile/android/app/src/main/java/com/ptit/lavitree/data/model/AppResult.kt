package com.ptit.lavitree.data.model

/**
 * Kết quả chuẩn hóa cho tầng Repository -> ViewModel.
 */
sealed class AppResult<out T> {
    data class Success<T>(val data: T) : AppResult<T>()
    data class Error(
        val message: String,
        val httpCode: Int? = null
    ) : AppResult<Nothing>()
}
