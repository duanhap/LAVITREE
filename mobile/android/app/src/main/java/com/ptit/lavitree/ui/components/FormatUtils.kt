package com.ptit.lavitree.ui.components

import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Tiện ích định dạng & xác thực dùng chung cho Lavitree Android (SSOT: ui-ux.md Mục 3 & 8).
 * Thuần Kotlin/JVM để chạy unit test trực tiếp không cần Android Framework.
 */
object FormatUtils {

    private val viLocale = Locale("vi", "VN")
    private val vnZone: ZoneId = ZoneId.of("Asia/Ho_Chi_Minh")
    private val dateTimeFormatter: DateTimeFormatter =
        DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm", viLocale)
    private val dateOnlyFormatter: DateTimeFormatter =
        DateTimeFormatter.ofPattern("dd/MM/yyyy", viLocale)

    private val datasetCodeInParensRegex = Regex("""\s*\([A-Za-z0-9_]+___[A-Za-z0-9_]+\)""")
    private val datasetCodeInBracketsRegex = Regex("""\s*\[[A-Za-z0-9_]+___[A-Za-z0-9_]+\]""")
    private val datasetCodeTokenRegex = Regex("""\b[A-Za-z0-9_]+___[A-Za-z0-9_]+\b""")
    private val emailRegex = Regex("""^[^\s@]+@[^\s@]+\.[^\s@]+$""")
    private val vnPhoneRegex = Regex("""^0[35789]\d{8}$""")

    /** Định dạng tiền Việt Nam: `65.000 ₫` (ui-ux.md Mục 3). */
    fun formatCurrencyVnd(amount: Double): String {
        val symbols = DecimalFormatSymbols(viLocale).apply {
            groupingSeparator = '.'
            decimalSeparator = ','
        }
        val df = DecimalFormat("#,##0", symbols)
        return "${df.format(amount.toLong())} ₫"
    }

    /** Định dạng độ tin cậy mô hình: `94,6%` (ui-ux.md Mục 3). */
    fun formatConfidencePercent(confidence: Float): String {
        val pct = (confidence.coerceIn(0f, 1f) * 100f)
        return String.format(viLocale, "%.1f%%", pct)
    }

    /** Định dạng thời gian ISO-8601 sang `dd/MM/yyyy HH:mm` (hoặc chỉ ngày) theo múi giờ Việt Nam. */
    fun formatDateTimeVi(isoString: String?, includeTime: Boolean = true): String {
        if (isoString.isNullOrBlank()) return ""
        return try {
            val instant = Instant.parse(isoString.trim())
            val zoned = instant.atZone(vnZone)
            if (includeTime) dateTimeFormatter.format(zoned) else dateOnlyFormatter.format(zoned)
        } catch (_: Exception) {
            isoString.take(10)
        }
    }

    /**
     * Loại bỏ triệt để mã lớp máy học (`Tomato___Late_blight`, ...) khỏi mọi chuỗi hiển thị
     * cho nông dân (đồng bộ với `cleanDatasetCodes` trên Web).
     */
    fun cleanDatasetCodes(text: String?, classCode: String? = null): String {
        if (text.isNullOrBlank()) return ""
        var cleaned = text
        if (!classCode.isNullOrBlank()) {
            val escaped = Regex.escape(classCode)
            cleaned = cleaned
                .replace(Regex("""\s*\($escaped\)""", RegexOption.IGNORE_CASE), "")
                .replace(Regex("""\s*\[$escaped\]""", RegexOption.IGNORE_CASE), "")
                .replace(Regex("""\b$escaped\b""", RegexOption.IGNORE_CASE), "")
        }
        cleaned = cleaned
            .replace(datasetCodeInParensRegex, "")
            .replace(datasetCodeInBracketsRegex, "")
            .replace(datasetCodeTokenRegex, "")
            // Chỉ gộp khoảng trắng giữa dòng: nuốt cả xuống dòng sẽ làm hỏng tiêu đề và danh sách Markdown.
            .replace(Regex("""(?<=\S)[ \t]{2,}"""), " ")
            .trim()
        return cleaned
    }

    /** Chuyển mã bệnh (nếu buộc phải dùng dự phòng) thành tên đọc được, không còn `___`. */
    fun friendlyNameFromClassCode(classCode: String?): String {
        if (classCode.isNullOrBlank()) return "Chưa xác định"
        val diseasePart = classCode.substringAfter("___", classCode)
        return diseasePart.replace('_', ' ').replace(Regex("""\s+"""), " ").trim()
            .ifEmpty { "Chưa xác định" }
    }

    fun isValidEmail(email: String): Boolean =
        email.trim().let { it.length <= 255 && emailRegex.matches(it) }

    /** Khớp `RegisterRequestDto` & `CreateOrderDto`: di động VN 10 số đầu 03/05/07/08/09. */
    fun isValidVietnamesePhone(phone: String): Boolean =
        vnPhoneRegex.matches(phone.trim())

    /** Khớp `AuthDtos.cs`: mật khẩu ≥ 8 ký tự và ≤ 72 byte UTF-8 (giới hạn BCrypt). */
    fun validatePassword(password: String): String? {
        if (password.length < 8) {
            return "Mật khẩu cần tối thiểu 8 ký tự."
        }
        if (password.toByteArray(Charsets.UTF_8).size > 72) {
            return "Mật khẩu quá dài (tối đa 72 byte, chữ có dấu tính nhiều byte hơn)."
        }
        return null
    }

    /** Chỉ cho phép mở liên kết ngoài có giao thức http:// hoặc https://. */
    fun safeExternalUrl(rawUrl: String?): String? {
        val trimmed = rawUrl?.trim() ?: return null
        return if (trimmed.startsWith("https://", ignoreCase = true) ||
            trimmed.startsWith("http://", ignoreCase = true)
        ) {
            trimmed
        } else {
            null
        }
    }

    /** Ánh xạ tên công cụ MCP sang tiếng Việt tự nhiên (SSOT: ui-ux.md Mục 6). */
    fun agentToolDisplayName(toolName: String): String = when (toolName.trim().lowercase()) {
        "lookup_disease_knowledge" -> "Tra cứu tri thức"
        "check_weather_risk" -> "Kiểm tra thời tiết"
        "query_pesticide_store" -> "Tra kho vật tư"
        "verify_phi_safety" -> "Kiểm tra thời gian cách ly"
        "lookup_farmer_history" -> "Xem lịch sử & hồ sơ vườn"
        else -> "Xử lý thông tin"
    }
}
