package com.ptit.lavitree.ui.components

import android.util.Base64
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CompareArrows
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.ptit.lavitree.data.model.DiagnosisConstants
import kotlin.math.roundToInt

/**
 * Thanh kéo so sánh Ảnh gốc ↔ Bản đồ nhiệt Grad-CAM (`docs/spec/screens.md` Mục 4 & `ui-ux.md` Mục 5).
 * Không đặt nhãn đỏ/xanh dương sát cạnh ảnh heatmap để tránh đọc nhầm màu Jet.
 */
@Composable
fun ImageCompareSlider(
    originalImageModel: Any?,
    gradcamImageModel: Any?,
    modifier: Modifier = Modifier
) {
    val resolvedOrig = remember(originalImageModel) { normalizeCoilModel(originalImageModel) }
    val resolvedCam = remember(gradcamImageModel) { normalizeCoilModel(gradcamImageModel) }

    var splitFraction by remember { mutableFloatStateOf(0.5f) }
    var containerWidthPx by remember { mutableStateOf(1) }
    val density = LocalDensity.current

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        if (resolvedOrig != null && resolvedCam != null) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(260.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .onSizeChanged { size ->
                        if (size.width > 0) containerWidthPx = size.width
                    }
                    .pointerInput(Unit) {
                        detectHorizontalDragGestures { change, dragAmount ->
                            change.consume()
                            val delta = dragAmount / containerWidthPx.toFloat()
                            splitFraction = (splitFraction + delta).coerceIn(0.05f, 0.95f)
                        }
                    }
            ) {
                // Lớp nền: Grad-CAM Heatmap
                AsyncImage(
                    model = resolvedCam,
                    contentDescription = "Bản đồ nhiệt vùng mô hình chú ý",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )

                // Lớp trên bị cắt theo tỷ lệ: Ảnh gốc
                AsyncImage(
                    model = resolvedOrig,
                    contentDescription = "Ảnh lá gốc",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .fillMaxSize()
                        .drawWithContent {
                            clipRect(right = size.width * splitFraction) {
                                this@drawWithContent.drawContent()
                            }
                        }
                )

                // Đường chia dọc trung tính
                val lineOffsetPx = (containerWidthPx * splitFraction).roundToInt()
                Box(
                    modifier = Modifier
                        .offset { IntOffset(lineOffsetPx - 1, 0) }
                        .width(2.dp)
                        .fillMaxHeight()
                        .background(MaterialTheme.colorScheme.surface)
                )

                // Tay cầm tròn trung tính
                val handleSizePx = with(density) { 36.dp.roundToPx() }
                Surface(
                    shape = CircleShape,
                    color = MaterialTheme.colorScheme.surface,
                    shadowElevation = 3.dp,
                    modifier = Modifier
                        .align(Alignment.CenterStart)
                        .offset { IntOffset(lineOffsetPx - handleSizePx / 2, 0) }
                        .size(36.dp)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Default.CompareArrows,
                            contentDescription = "Kéo để so sánh ảnh gốc và vùng chú ý",
                            tint = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = "Ảnh gốc",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Text(
                    text = "Bản đồ nhiệt Grad-CAM",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            Slider(
                value = splitFraction,
                onValueChange = { splitFraction = it.coerceIn(0.05f, 0.95f) },
                valueRange = 0.05f..0.95f,
                modifier = Modifier.fillMaxWidth()
            )
        } else {
            val singleModel = resolvedCam ?: resolvedOrig
            if (singleModel != null) {
                AsyncImage(
                    model = singleModel,
                    contentDescription = "Ảnh lá phân tích",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(240.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                )
            }
        }

        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = DiagnosisConstants.GRADCAM_CAPTION,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

private fun normalizeCoilModel(model: Any?): Any? {
    if (model !is String) return model
    val trimmed = model.trim()
    if (trimmed.isEmpty()) return null
    if (trimmed.startsWith("data:image/", ignoreCase = true)) {
        val commaIndex = trimmed.indexOf(',')
        if (commaIndex <= 0) return null
        return try {
            Base64.decode(trimmed.substring(commaIndex + 1), Base64.DEFAULT)
        } catch (_: Exception) {
            null
        }
    }
    return trimmed
}
