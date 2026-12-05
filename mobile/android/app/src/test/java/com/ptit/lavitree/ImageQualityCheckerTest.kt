package com.ptit.lavitree

import com.ptit.lavitree.ui.diagnose.ImageQualityChecker
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Kiểm thử FEAT-01 (`ImageQualityChecker`):
 * - Ảnh tối bị cảnh báo trước khi gửi.
 * - Ảnh mờ / thiếu chi tiết biên bị cảnh báo trước khi gửi.
 * - Ảnh đủ sáng và sắc nét không bị cảnh báo nhầm.
 */
class ImageQualityCheckerTest {

    @Test
    fun `dark image triggers isTooDark warning`() {
        val w = 32
        val h = 32
        val darkGrid = FloatArray(w * h) { idx ->
            // Rất tối (độ sáng 15..25)
            if ((idx / w + idx % w) % 2 == 0) 15f else 25f
        }
        val report = ImageQualityChecker.evaluateLuminanceGrid(darkGrid, w, h)
        assertTrue("Expected dark image to trigger isTooDark", report.isTooDark)
        assertTrue(report.hasWarning)
        assertTrue(report.warningMessages.any { it.contains("tối") })
    }

    @Test
    fun `blurry low-contrast image triggers isTooBlurry warning`() {
        val w = 32
        val h = 32
        // Đủ sáng (140..142) nhưng chuyển sắc cực mịn như ảnh bị out-of-focus / rung nhòe
        val blurryGrid = FloatArray(w * h) { idx ->
            val x = idx % w
            140f + (x.toFloat() / w.toFloat()) * 2f
        }
        val report = ImageQualityChecker.evaluateLuminanceGrid(blurryGrid, w, h)
        assertFalse("Blurry bright image should not be marked too dark", report.isTooDark)
        assertTrue("Expected blurry image to trigger isTooBlurry", report.isTooBlurry)
        assertTrue(report.hasWarning)
        assertTrue(report.warningMessages.any { it.contains("mờ") || it.contains("rung") })
    }

    @Test
    fun `well-lit sharp leaf pattern passes without warnings`() {
        val w = 32
        val h = 32
        // Nền đủ sáng (110..180) với gân lá / đốm bệnh sắc nét tạo biên độ Laplacian rõ
        val sharpGrid = FloatArray(w * h) { idx ->
            val x = idx % w
            val y = idx / w
            if ((x % 4 == 0) || (y % 4 == 0)) 180f else 115f
        }
        val report = ImageQualityChecker.evaluateLuminanceGrid(sharpGrid, w, h)
        assertFalse("Sharp image should not be marked too dark", report.isTooDark)
        assertFalse("Sharp image should not be marked too blurry", report.isTooBlurry)
        assertFalse(report.hasWarning)
        assertTrue(report.warningMessages.isEmpty())
    }
}
