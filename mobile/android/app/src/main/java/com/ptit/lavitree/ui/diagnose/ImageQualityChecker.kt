package com.ptit.lavitree.ui.diagnose

import android.graphics.Bitmap
import android.graphics.Color
import kotlin.math.max
import kotlin.math.roundToInt

data class ImageQualityReport(
    val isTooDark: Boolean,
    val isTooBlurry: Boolean,
    val meanBrightness: Double,
    val sharpnessScore: Double
) {
    val hasWarning: Boolean get() = isTooDark || isTooBlurry

    val warningMessages: List<String>
        get() = buildList {
            if (isTooDark) {
                add("Ảnh hơi tối. Nên chụp ở nơi đủ sáng tự nhiên để thấy rõ vết bệnh trên lá.")
            }
            if (isTooBlurry) {
                add("Ảnh có dấu hiệu bị rung hoặc mờ nét. Nên giữ chắc tay, cách lá 15–20cm rồi chụp lại.")
            }
        }
}

/**
 * Bộ kiểm tra chất lượng ảnh trước khi gửi lên AI Vision (FEAT-01 — `docs/spec/screens.md` M-02):
 * - Độ sáng trung bình (luminance BT.601 thang 0..255).
 * - Độ sắc nét (phương sai toán tử Laplacian 4-lân-cận trên lưới xám đã thu nhỏ).
 *
 * Cách chọn ngưỡng:
 * - [DARK_BRIGHTNESS_THRESHOLD] = 50.0 (~20% dải sáng 0..255, dưới mức này vết đốm nâu/xám khó tách nền).
 * - [BLUR_LAPLACIAN_VARIANCE_THRESHOLD] = 90.0 (ảnh mịn/mất biên nét có phương sai Laplacian thấp).
 * - Trạng thái hiệu chỉnh: [Chưa hiệu chỉnh] trên tập ảnh lá chụp thực địa; giữ làm cảnh báo mềm
 *   (người dùng luôn có lựa chọn "Chụp lại" hoặc "Vẫn gửi").
 */
object ImageQualityChecker {

    /** [Chưa hiệu chỉnh] Ngưỡng độ sáng trung bình tối thiểu (0..255). */
    const val DARK_BRIGHTNESS_THRESHOLD = 50.0

    /** [Chưa hiệu chỉnh] Ngưỡng phương sai Laplacian tối thiểu để coi là đủ nét. */
    const val BLUR_LAPLACIAN_VARIANCE_THRESHOLD = 90.0

    private const val ANALYSIS_MAX_SIDE = 160

    fun evaluateBitmap(bitmap: Bitmap): ImageQualityReport {
        val width = bitmap.width
        val height = bitmap.height
        if (width < 3 || height < 3) {
            return ImageQualityReport(
                isTooDark = true,
                isTooBlurry = true,
                meanBrightness = 0.0,
                sharpnessScore = 0.0
            )
        }

        val scale = ANALYSIS_MAX_SIDE.toFloat() / max(width, height).toFloat()
        val targetW = if (scale < 1f) max(3, (width * scale).roundToInt()) else width
        val targetH = if (scale < 1f) max(3, (height * scale).roundToInt()) else height

        val sampleBitmap = if (targetW != width || targetH != height) {
            Bitmap.createScaledBitmap(bitmap, targetW, targetH, true)
        } else {
            bitmap
        }

        val pixels = IntArray(targetW * targetH)
        sampleBitmap.getPixels(pixels, 0, targetW, 0, 0, targetW, targetH)
        if (sampleBitmap !== bitmap) {
            sampleBitmap.recycle()
        }

        val luma = FloatArray(pixels.size)
        for (i in pixels.indices) {
            val c = pixels[i]
            val r = Color.red(c)
            val g = Color.green(c)
            val b = Color.blue(c)
            luma[i] = 0.299f * r + 0.587f * g + 0.114f * b
        }

        return evaluateLuminanceGrid(luma, targetW, targetH)
    }

    /**
     * Hàm toán học thuần JVM (không phụ thuộc Android Framework) phục vụ unit test trực tiếp.
     */
    fun evaluateLuminanceGrid(
        luma: FloatArray,
        width: Int,
        height: Int
    ): ImageQualityReport {
        if (width < 3 || height < 3 || luma.size < width * height) {
            return ImageQualityReport(
                isTooDark = true,
                isTooBlurry = true,
                meanBrightness = 0.0,
                sharpnessScore = 0.0
            )
        }

        var lumaSum = 0.0
        val totalPixels = width * height
        for (i in 0 until totalPixels) {
            lumaSum += luma[i].toDouble()
        }
        val meanBrightness = lumaSum / totalPixels

        // Tính phương sai Laplacian trên các điểm bên trong (bỏ viền 1px)
        var lapSum = 0.0
        var lapSqSum = 0.0
        var count = 0
        for (y in 1 until height - 1) {
            val rowOffset = y * width
            for (x in 1 until width - 1) {
                val center = luma[rowOffset + x]
                val lap = (
                    luma[rowOffset + x - 1] +
                        luma[rowOffset + x + 1] +
                        luma[rowOffset - width + x] +
                        luma[rowOffset + width + x] -
                        4f * center
                    ).toDouble()
                lapSum += lap
                lapSqSum += lap * lap
                count++
            }
        }

        val variance = if (count > 0) {
            val meanLap = lapSum / count
            max(0.0, (lapSqSum / count) - (meanLap * meanLap))
        } else {
            0.0
        }

        return ImageQualityReport(
            isTooDark = meanBrightness < DARK_BRIGHTNESS_THRESHOLD,
            isTooBlurry = variance < BLUR_LAPLACIAN_VARIANCE_THRESHOLD,
            meanBrightness = meanBrightness,
            sharpnessScore = variance
        )
    }
}
