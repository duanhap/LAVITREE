package com.ptit.lavitree.ui.diagnose

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.provider.OpenableColumns
import androidx.exifinterface.media.ExifInterface
import com.ptit.lavitree.data.model.AppResult
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import kotlin.math.max
import kotlin.math.min

data class PreparedLeafImage(
    val file: File,
    val quality: ImageQualityReport
)

/**
 * Tiền xử lý ảnh lá cây trên thiết bị Android trước khi upload lên Core API (BUG-58 + FEAT-01):
 * 1. Kiểm tra dung lượng nguồn (≤ 10MB) và định dạng ảnh đọc được.
 * 2. Đọc thẻ EXIF Orientation đầy đủ 8 hướng (bao gồm TRANSPOSE / TRANSVERSE) và xoay đúng chiều chụp.
 * 3. Thu nhỏ cạnh dài tối đa 1600px để tiết kiệm băng thông ngoài đồng ruộng.
 * 4. Đánh giá chất lượng sáng/nét (FEAT-01) trên bitmap sau xoay.
 * 5. Nén JPEG chất lượng 90% ra tệp tạm trong cacheDir (xóa sạch GPS/EXIF nhạy cảm).
 */
object ImagePreparation {

    private const val MAX_EDGE_PX = 1600
    private const val JPEG_QUALITY = 90
    private const val MAX_INPUT_BYTES = 10L * 1024L * 1024L // 10MB

    fun prepareImageFromUri(context: Context, imageUri: Uri): AppResult<PreparedLeafImage> {
        val resolver = context.contentResolver
        val sizeBytes = queryUriSizeBytes(context, imageUri)
        if (sizeBytes != null && sizeBytes > MAX_INPUT_BYTES) {
            return AppResult.Error("Ảnh vượt quá 10MB. Vui lòng chọn ảnh nhẹ hơn hoặc chụp lại.")
        }

        val mimeType = resolver.getType(imageUri)
        if (mimeType != null && !mimeType.startsWith("image/", ignoreCase = true)) {
            return AppResult.Error("Tệp chọn không phải hình ảnh hợp lệ (jpg, png, webp).")
        }

        return prepareFromStreamProvider(context) {
            resolver.openInputStream(imageUri)
        }
    }

    fun prepareImageFromFile(context: Context, sourceFile: File): AppResult<PreparedLeafImage> {
        if (!sourceFile.exists() || sourceFile.length() == 0L) {
            return AppResult.Error("Không đọc được ảnh vừa chụp. Vui lòng chụp lại.")
        }
        if (sourceFile.length() > MAX_INPUT_BYTES) {
            return AppResult.Error("Ảnh vượt quá 10MB. Vui lòng chụp lại.")
        }

        return prepareFromStreamProvider(context) {
            FileInputStream(sourceFile)
        }
    }

    private fun prepareFromStreamProvider(
        context: Context,
        openStream: () -> InputStream?
    ): AppResult<PreparedLeafImage> {
        var decodedBitmap: Bitmap? = null
        var processedBitmap: Bitmap? = null
        return try {
            // 1. Đọc hướng xoay EXIF
            val orientation = openStream()?.use { stream ->
                ExifInterface(stream).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL
                )
            } ?: ExifInterface.ORIENTATION_NORMAL

            // 2. Đọc kích thước gốc để tính inSampleSize (lũy thừa của 2 chống OOM)
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            openStream()?.use { stream ->
                BitmapFactory.decodeStream(stream, null, bounds)
            }
            val origW = bounds.outWidth
            val origH = bounds.outHeight
            if (origW <= 0 || origH <= 0) {
                return AppResult.Error("Ảnh bị lỗi hoặc không đúng định dạng (jpg, png, webp).")
            }

            val inSampleSize = computeInSampleSize(origW, origH, MAX_EDGE_PX)
            val decodeOptions = BitmapFactory.Options().apply {
                this.inSampleSize = inSampleSize
            }

            decodedBitmap = openStream()?.use { stream ->
                BitmapFactory.decodeStream(stream, null, decodeOptions)
            } ?: return AppResult.Error("Không thể giải mã tệp ảnh này. Vui lòng chụp lại.")

            // 3. Xoay & thu nhỏ đúng tỷ lệ theo EXIF
            val matrix = buildExifMatrix(orientation)
            val maxDecodedEdge = max(decodedBitmap.width, decodedBitmap.height)
            val scale = min(1f, MAX_EDGE_PX.toFloat() / maxDecodedEdge.toFloat())
            if (scale < 1f) {
                matrix.postScale(scale, scale)
            }

            processedBitmap = Bitmap.createBitmap(
                decodedBitmap,
                0,
                0,
                decodedBitmap.width,
                decodedBitmap.height,
                matrix,
                true
            )

            // 4. Đánh giá chất lượng sáng & độ nét (FEAT-01)
            val quality = ImageQualityChecker.evaluateBitmap(processedBitmap)

            // 5. Ghi ra tệp tạm JPEG không còn thẻ EXIF/GPS
            val outputFile = File.createTempFile("prepared_leaf_", ".jpg", context.cacheDir)
            FileOutputStream(outputFile).use { out ->
                processedBitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)
                out.flush()
            }

            AppResult.Success(PreparedLeafImage(file = outputFile, quality = quality))
        } catch (_: OutOfMemoryError) {
            AppResult.Error("Ảnh có độ phân giải quá lớn so với bộ nhớ thiết bị. Vui lòng chụp lại.")
        } catch (_: Exception) {
            AppResult.Error("Không thể xử lý tệp ảnh này. Vui lòng thử ảnh khác.")
        } finally {
            if (processedBitmap != null && processedBitmap !== decodedBitmap) {
                processedBitmap.recycle()
            }
            decodedBitmap?.recycle()
        }
    }

    internal fun buildExifMatrix(orientation: Int): Matrix {
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.postRotate(90f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.postRotate(270f)
                matrix.postScale(-1f, 1f)
            }
        }
        return matrix
    }

    private fun computeInSampleSize(width: Int, height: Int, maxEdge: Int): Int {
        var sample = 1
        var longest = max(width, height)
        while (longest / 2 >= maxEdge) {
            sample *= 2
            longest /= 2
        }
        return sample
    }

    private fun queryUriSizeBytes(context: Context, uri: Uri): Long? {
        return try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)
                ?.use { cursor ->
                    val idx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (idx >= 0 && cursor.moveToFirst() && !cursor.isNull(idx)) {
                        cursor.getLong(idx)
                    } else {
                        null
                    }
                }
        } catch (_: Exception) {
            null
        }
    }
}
