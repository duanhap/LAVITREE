package com.ptit.lavitree

import com.ptit.lavitree.data.model.ApiErrorParser
import com.ptit.lavitree.ui.components.FormatUtils
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FormatAndValidationTest {

    @Test
    fun `cleanDatasetCodes removes raw machine class codes completely`() {
        val raw = "Bệnh mốc sương (Tomato___Late_blight) trên lá cà chua [Apple___Apple_scab] Potato___healthy"
        val cleaned = FormatUtils.cleanDatasetCodes(raw, "Tomato___Late_blight")
        assertFalse(cleaned.contains("___"))
        assertEquals("Bệnh mốc sương trên lá cà chua", cleaned)
    }

    @Test
    fun `cleanDatasetCodes keeps markdown line breaks and list indentation`() {
        val markdown = "## Triệu chứng\n\n- Đốm  úng nước (Tomato___Late_blight)\n  - Mặt dưới lá\n\n## Xử lý\n\n1. Cắt lá bệnh"
        assertEquals(
            "## Triệu chứng\n\n- Đốm úng nước\n  - Mặt dưới lá\n\n## Xử lý\n\n1. Cắt lá bệnh",
            FormatUtils.cleanDatasetCodes(markdown, "Tomato___Late_blight")
        )
    }

    @Test
    fun `friendlyNameFromClassCode never exposes triple underscores`() {
        val friendly = FormatUtils.friendlyNameFromClassCode("Tomato___Late_blight")
        assertFalse(friendly.contains("___"))
        assertEquals("Late blight", friendly)
    }

    @Test
    fun `formatCurrencyVnd and formatConfidencePercent follow vi-VN conventions`() {
        assertEquals("65.000 ₫", FormatUtils.formatCurrencyVnd(65000.0))
        assertEquals("94,6%", FormatUtils.formatConfidencePercent(0.9462f))
    }

    @Test
    fun `Vietnamese phone and email validation match backend rules`() {
        assertTrue(FormatUtils.isValidVietnamesePhone("0987654321"))
        assertTrue(FormatUtils.isValidVietnamesePhone("0351234567"))
        assertFalse(FormatUtils.isValidVietnamesePhone("0123456789"))
        assertFalse(FormatUtils.isValidVietnamesePhone("098765432"))

        assertTrue(FormatUtils.isValidEmail("nongdan@lavitree.vn"))
        assertFalse(FormatUtils.isValidEmail("khong-hop-le"))
    }

    @Test
    fun `validatePassword enforces min 8 chars and max 72 UTF-8 bytes`() {
        assertNotNull(FormatUtils.validatePassword("1234567"))
        assertNull(FormatUtils.validatePassword("MatKhauAnToan123"))
        // 30 ký tự 'ệ' = 90 bytes UTF-8 > 72 bytes
        assertNotNull(FormatUtils.validatePassword("ệ".repeat(30)))
    }

    @Test
    fun `safeExternalUrl rejects javascript and file schemes`() {
        assertEquals("https://khuyennongvn.gov.vn/bai-viet", FormatUtils.safeExternalUrl("https://khuyennongvn.gov.vn/bai-viet"))
        assertNull(FormatUtils.safeExternalUrl("javascript:alert(1)"))
        assertNull(FormatUtils.safeExternalUrl("file:///etc/passwd"))
    }

    @Test
    fun `ApiErrorParser hides technical stack traces and distinguishes login 401 from expired session`() {
        val login401 = ApiErrorParser.parseHttpError(
            httpCode = 401,
            errorBody = """{"detail":"Email hoặc mật khẩu không chính xác."}""",
            isAuthEndpoint = true
        )
        assertEquals("Email hoặc mật khẩu không chính xác.", login401)

        val session401 = ApiErrorParser.parseHttpError(
            httpCode = 401,
            errorBody = """{"detail":"Token invalid"}""",
            isAuthEndpoint = false
        )
        assertTrue(session401.contains("hết hạn"))

        val server500 = ApiErrorParser.parseHttpError(
            httpCode = 500,
            errorBody = """{"detail":"Npgsql.PostgresException: connection refused"}""",
            isAuthEndpoint = false
        )
        assertFalse(server500.contains("Npgsql"))
        assertFalse(server500.contains("Exception"))
    }
}
