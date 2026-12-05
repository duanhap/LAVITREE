package com.ptit.lavitree.data.model

import com.google.gson.JsonParser
import java.io.IOException
import java.net.SocketTimeoutException

/**
 * Chuẩn hóa mã lỗi HTTP & lỗi mạng sang câu tiếng Việt thân thiện cho nông dân (SSOT: ui-ux.md Mục 7).
 * Tuyệt đối không hiển thị nguyên văn stack trace hay thông điệp kỹ thuật ra giao diện.
 */
object ApiErrorParser {

    fun parseHttpError(
        httpCode: Int,
        errorBody: String?,
        isAuthEndpoint: Boolean = false
    ): String {
        val serverMessage = extractServerMessage(errorBody)

        return when (httpCode) {
            400 -> serverMessage ?: "Dữ liệu gửi lên chưa hợp lệ. Vui lòng kiểm tra lại."
            401 -> {
                if (isAuthEndpoint) {
                    serverMessage ?: "Email hoặc mật khẩu không chính xác."
                } else {
                    "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
                }
            }
            403 -> serverMessage ?: "Bạn không có quyền thực hiện thao tác này."
            404 -> serverMessage ?: "Không tìm thấy nội dung yêu cầu."
            409 -> serverMessage ?: "Dữ liệu vừa thay đổi, vui lòng tải lại và thử lại."
            410 -> serverMessage ?: "Phiên hội thoại này đã bị xóa hoặc hết hạn. Vui lòng tạo cuộc trò chuyện mới."
            422 -> serverMessage ?: "Ảnh bị lỗi, không đọc được. Vui lòng chụp lại."
            429 -> serverMessage ?: "Bạn thao tác quá nhanh hoặc đã hết lượt hôm nay. Vui lòng thử lại sau ít phút."
            in 500..599 -> "Hệ thống đang bận. Vui lòng thử lại sau ít phút."
            else -> serverMessage ?: "Đã xảy ra lỗi không mong muốn. Vui lòng thử lại."
        }
    }

    fun parseException(throwable: Throwable): String {
        return when (throwable) {
            is SocketTimeoutException -> "Kết nối quá thời gian chờ. Vui lòng kiểm tra sóng mạng và thử lại."
            is IOException -> "Không thể kết nối tới máy chủ Lavitree. Vui lòng kiểm tra kết nối mạng."
            else -> "Hệ thống đang bận hoặc mất kết nối. Vui lòng thử lại."
        }
    }

    internal fun extractServerMessage(rawBody: String?): String? {
        if (rawBody.isNullOrBlank()) return null
        return try {
            val element = JsonParser.parseString(rawBody)
            if (!element.isJsonObject) return null
            val obj = element.asJsonObject

            val directKeys = listOf("detail", "message")
            for (key in directKeys) {
                val value = obj.get(key)
                if (value != null && value.isJsonPrimitive && value.asJsonPrimitive.isString) {
                    val text = value.asString.trim()
                    if (text.isNotEmpty() && !looksTechnical(text)) {
                        return text
                    }
                }
            }

            // ASP.NET Core ModelState validation: { "errors": { "Field": ["msg"] } }
            val errorsObj = obj.getAsJsonObject("errors")
            if (errorsObj != null) {
                for (entry in errorsObj.entrySet()) {
                    val arr = entry.value
                    if (arr.isJsonArray && arr.asJsonArray.size() > 0) {
                        val first = arr.asJsonArray[0]
                        if (first.isJsonPrimitive && first.asJsonPrimitive.isString) {
                            val text = first.asString.trim()
                            if (text.isNotEmpty() && !looksTechnical(text)) {
                                return text
                            }
                        }
                    }
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun looksTechnical(text: String): Boolean {
        val lower = text.lowercase()
        return lower.contains("exception") ||
            lower.contains("stacktrace") ||
            lower.contains("nullreference") ||
            lower.contains("npgsql") ||
            lower.contains("sqlstate") ||
            lower.startsWith("<!doctype") ||
            lower.startsWith("<html")
    }
}
